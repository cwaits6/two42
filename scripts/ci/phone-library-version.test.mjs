import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EDGE_LOCK,
  EDGE_SOURCE,
  WEB_LOCK,
  edgeVersion,
  main,
  problems,
  rewrite,
  webVersion,
} from "./phone-library-version.mjs";

const webLock = (version) =>
  JSON.stringify({ packages: { "node_modules/libphonenumber-js": { version }, "node_modules/other": { version: "9.9.9" } } });

const source = (version) =>
  `// over the same libphonenumber-js release as package-lock.json\nimport { parsePhoneNumberFromString } from "npm:libphonenumber-js@${version}";\n`;

function denoLock(...versions) {
  const lock = {
    version: "5",
    specifiers: { "npm:@supabase/supabase-js@2.110.9": "2.110.9" },
    npm: { "tslib@2.8.1": { integrity: "sha512-tslib" } },
  };
  for (const v of versions) {
    lock.specifiers[`npm:libphonenumber-js@${v}`] = v;
    lock.npm[`libphonenumber-js@${v}`] = { integrity: `sha512-${v}` };
  }
  return `${JSON.stringify(lock, null, 2)}\n`;
}

const files = (web, edge, ...locked) => ({
  webLock: webLock(web),
  edgeSource: source(edge),
  edgeLock: denoLock(...locked),
});

describe("reading the versions", () => {
  it("reads the release the web lock file resolves", () => {
    expect(webVersion(webLock("1.13.19"))).toBe("1.13.19");
  });

  it("reads no web version from a lock file without the package, or one that is not JSON", () => {
    expect(webVersion(JSON.stringify({ packages: {} }))).toBeNull();
    expect(webVersion("not json")).toBeNull();
  });

  it("takes only a plain release number, since the value is written into source", () => {
    expect(webVersion(webLock('1.0.0"; import "npm:evil'))).toBeNull();
    expect(webVersion(webLock("1.0.0\nmatch=true"))).toBeNull();
    expect(webVersion(webLock("^1.13.19"))).toBeNull();
  });

  it("reads the release phone.ts imports", () => {
    expect(edgeVersion(source("1.13.19"))).toBe("1.13.19");
    expect(edgeVersion("export const x = 1;\n")).toBeNull();
    expect(edgeVersion(source("1.13.19") + source("1.13.20"))).toBeNull();
  });
});

describe("comparing the versions", () => {
  it("finds nothing when all three files are on one release", () => {
    expect(problems(files("1.13.19", "1.13.19", "1.13.19"))).toEqual([]);
  });

  it("names both versions when phone.ts is behind the web app", () => {
    const found = problems(files("1.13.20", "1.13.19", "1.13.19"));
    expect(found[0]).toBe(`${EDGE_SOURCE} imports libphonenumber-js 1.13.19, and ${WEB_LOCK} resolves 1.13.20`);
  });

  it("fails when phone.ts is ahead of the web app", () => {
    expect(problems(files("1.13.19", "1.13.20", "1.13.20"))).not.toEqual([]);
  });

  it("fails when deno.lock lacks the web version's entries", () => {
    expect(problems(files("1.13.20", "1.13.20"))).toEqual([
      `${EDGE_LOCK} has no specifier for libphonenumber-js 1.13.20`,
      `${EDGE_LOCK} has no package entry for libphonenumber-js 1.13.20`,
    ]);
  });

  it("fails when an old release is left in deno.lock's specifiers or packages", () => {
    const both = files("1.13.20", "1.13.20", "1.13.19", "1.13.20");
    expect(problems(both)).toEqual([`${EDGE_LOCK} still holds another libphonenumber-js release (2 entries)`]);

    const lock = JSON.parse(both.edgeLock);
    delete lock.specifiers["npm:libphonenumber-js@1.13.19"];
    expect(problems({ ...both, edgeLock: JSON.stringify(lock) })).toEqual([
      `${EDGE_LOCK} still holds another libphonenumber-js release (1 entry)`,
    ]);

    const other = JSON.parse(both.edgeLock);
    delete other.npm["libphonenumber-js@1.13.19"];
    expect(problems({ ...both, edgeLock: JSON.stringify(other) })).toEqual([
      `${EDGE_LOCK} still holds another libphonenumber-js release (1 entry)`,
    ]);
  });

  it("fails when the web lock file resolves no release", () => {
    expect(problems({ ...files("1.13.19", "1.13.19", "1.13.19"), webLock: "{}" })).toEqual([
      `${WEB_LOCK} resolves no libphonenumber-js release`,
    ]);
  });
});

describe("moving the edge functions", () => {
  it("moves the import to the web version and drops the old release from deno.lock", () => {
    const before = files("1.13.20", "1.13.19", "1.13.19");
    const after = rewrite(before);
    expect(after.edgeSource).toBe(source("1.13.20"));
    const lock = JSON.parse(after.edgeLock);
    expect(Object.keys(lock.specifiers)).toEqual(["npm:@supabase/supabase-js@2.110.9"]);
    expect(Object.keys(lock.npm)).toEqual(["tslib@2.8.1"]);
    expect(after.edgeLock.endsWith("}\n")).toBe(true);
  });

  it("leaves a deno.lock that is already current byte for byte", () => {
    const current = files("1.13.19", "1.13.19", "1.13.19");
    expect(rewrite(current)).toEqual({ edgeSource: current.edgeSource, edgeLock: current.edgeLock });
  });

  it("refuses when the web version or the import cannot be read", () => {
    expect(() => rewrite({ ...files("1.13.20", "1.13.19", "1.13.19"), webLock: "{}" })).toThrow();
    expect(() => rewrite({ ...files("1.13.20", "1.13.19", "1.13.19"), edgeSource: "export {};\n" })).toThrow();
  });
});

describe("the command", () => {
  let root;
  const lines = [];
  const out = (line) => lines.push(line);

  function put(given) {
    for (const [path, text] of [
      [WEB_LOCK, given.webLock],
      [EDGE_SOURCE, given.edgeSource],
      [EDGE_LOCK, given.edgeLock],
    ]) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  }
  const text = (path) => readFileSync(join(root, path), "utf8");

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "phone-library-"));
    lines.length = 0;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("reports a difference without failing, and writes it to the run's outputs and summary", () => {
    put(files("1.13.20", "1.13.19", "1.13.19"));
    const env = { GITHUB_OUTPUT: join(root, "output"), GITHUB_STEP_SUMMARY: join(root, "summary") };
    expect(main(undefined, root, env, out)).toBe(0);
    expect(text("output")).toBe("match=false\nweb=1.13.20\nedge=1.13.19\n");
    expect(text("summary")).toContain("The web app resolves libphonenumber-js 1.13.20; the edge functions are not on it");
  });

  it("reports a match", () => {
    put(files("1.13.19", "1.13.19", "1.13.19"));
    const env = { GITHUB_OUTPUT: join(root, "output"), GITHUB_STEP_SUMMARY: join(root, "summary") };
    expect(main(undefined, root, env, out)).toBe(0);
    expect(text("output")).toBe("match=true\nweb=1.13.19\nedge=1.13.19\n");
    expect(text("summary")).toBe("The web app and the edge functions are both on libphonenumber-js 1.13.19.\n");
  });

  it("--check fails on a difference and passes on a match", () => {
    put(files("1.13.20", "1.13.19", "1.13.19"));
    expect(main("--check", root, {}, out)).toBe(1);
    put(files("1.13.19", "1.13.19", "1.13.19"));
    expect(main("--check", root, {}, out)).toBe(0);
  });

  it("--check run as a command exits 1 on a difference and 0 on a match", () => {
    const script = fileURLToPath(new URL("./phone-library-version.mjs", import.meta.url));
    const check = () => spawnSync(process.execPath, [script, "--check"], { cwd: root, encoding: "utf8" });
    put(files("1.13.20", "1.13.19", "1.13.19"));
    expect(check().status).toBe(1);
    put(files("1.13.19", "1.13.19", "1.13.19"));
    expect(check().status).toBe(0);
    rmSync(join(root, WEB_LOCK));
    expect(check().status).toBe(1);
  });

  it("--write moves the edge functions and never writes the web app's lock file", () => {
    const before = files("1.13.20", "1.13.19", "1.13.19");
    put(before);
    expect(main("--write", root, {}, out)).toBe(0);
    expect(text(WEB_LOCK)).toBe(before.webLock);
    expect(text(EDGE_SOURCE)).toBe(source("1.13.20"));

    // Deno adds the new release's entries on its next unfrozen run.
    expect(main("--check", root, {}, out)).toBe(1);
    writeFileSync(join(root, EDGE_LOCK), denoLock("1.13.20"));
    expect(main("--check", root, {}, out)).toBe(0);
  });

  it("holds for the files in this repository", () => {
    const here = join(import.meta.dirname, "..", "..");
    expect(main("--check", here, {}, out)).toBe(0);
  });
});
