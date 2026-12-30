import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { isWebsiteFile, scanSource, websiteFiles } from "./check-passkey-secret.mjs";

const lines = (text, file = "lib/x.ts") => scanSource(file, text).map(({ line }) => line);

describe("scanSource", () => {
  it.each([
    ["asking when signing in", "navigator.credentials.get({ publicKey: { challenge,\nextensions: { prf: { eval: { first } } } } });", [2]],
    ["asking when adding a passkey", "navigator.credentials.create({ publicKey: { extensions: { prf: {} } } });", [1]],
    ["a quoted key", 'const extensions = { "prf": {} };', [1]],
    ["a computed key", "const extensions = { [`prf`]: {} };", [1]],
    ["reading the answer", "credential.getClientExtensionResults().prf?.results", [1]],
    ["reading the answer by index", 'results["prf"]', [1]],
    ["taking it apart", "const { prf } = credential.getClientExtensionResults();", [1]],
    ["the older name", 'const extensions = ["hmac-secret"];', [1]],
    ["the older options", "const e = { hmacCreateSecret: true };\nconst f = { hmacGetSecret: { salt1 } };", [1, 2]],
    ["another case", "const e = { PRF: {} };", [1]],
  ])("fails on %s", (_name, text, expected) => {
    expect(lines(text)).toEqual(expected);
  });

  it("reads JSX and plain scripts", () => {
    expect(lines("export const A = () => <B prf={1} />;", "components/a.tsx")).toEqual([1]);
    expect(lines("get({ extensions: { prf: {} } });", "public/a.js")).toEqual([1]);
  });

  it.each([
    ["sign-in with a passkey", "await navigator.credentials.get({ publicKey: { challenge, rpId, userVerification: 'required' } });"],
    ["adding a passkey", "await navigator.credentials.create({ publicKey: { challenge, rp, user, pubKeyCredParams, extensions: { credProps: true } } });"],
    ["Supabase's own calls", "await supabase.auth.signInWithPasskey();\nawait supabase.auth.registerPasskey();"],
    ["a comment", "// Never ask for prf here.\n/* hmac-secret */\nexport const a = 1;"],
    ["a longer word", 'const prfx = "a prf in a sentence"; const hmacSecret = process.env.HMAC;'],
  ])("passes %s", (_name, text) => {
    expect(lines(text)).toEqual([]);
  });
});

describe("isWebsiteFile", () => {
  it.each(["app/login/page.tsx", "components/a.ts", "lib/a.ts", "proxy.ts", "public/sw.js", "lib/a.mjs"])("reads %s", (file) => {
    expect(isWebsiteFile(file)).toBe(true);
  });

  it.each(["mobile/src/a.ts", "scripts/a.mjs", "lib/a.test.ts", "docs-site/lib/a.ts", "app/icon.svg", "supabase/functions/a.ts"])(
    "leaves out %s",
    (file) => {
      expect(isWebsiteFile(file)).toBe(false);
    }
  );
});

describe("websiteFiles", () => {
  it("finds this repository's own pages, components and helpers", () => {
    const files = websiteFiles();
    expect(files).toEqual(
      expect.arrayContaining(["app/layout.tsx", "components/events/EventMap.tsx", "lib/security/pageLimits.ts", "proxy.ts"])
    );
    expect(files).not.toContain("scripts/check-passkey-secret.mjs");
  });
});

describe("the check itself, run as the pull request runs it", () => {
  const script = fileURLToPath(new URL("./check-passkey-secret.mjs", import.meta.url));
  const SIGN_IN = "await navigator.credentials.get({ publicKey: { challenge, rpId, userVerification: 'required' } });\n";
  const ASKS = "await navigator.credentials.get({\n  publicKey: { challenge, extensions: { prf: {} } },\n});\n";
  let root = null;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = null;
  });

  function run(files) {
    root = mkdtempSync(path.join(tmpdir(), "passkey-secret-"));
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "."], { cwd: root });
    return spawnSync(process.execPath, [script, root], { encoding: "utf8" });
  }

  it("fails, naming the file and line, on a page that asks for the secret", () => {
    const { status, stderr } = run({ "app/login/page.tsx": ASKS, "lib/signIn.ts": SIGN_IN });
    expect(status).toBe(1);
    expect(stderr).toContain("app/login/page.tsx:2 prf");
    expect(stderr).not.toContain("lib/signIn.ts");
  });

  it("passes on normal passkey sign-in, and doesn't read the phone app", () => {
    const { status, stdout } = run({ "app/login/page.tsx": SIGN_IN, "mobile/src/backup.ts": ASKS });
    expect(status).toBe(0);
    expect(stdout).toContain("1 website files scanned");
  });
});
