import { describe, expect, it } from "vitest";
import { isWebsiteFile, scanSource } from "./check-passkey-secret.mjs";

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
