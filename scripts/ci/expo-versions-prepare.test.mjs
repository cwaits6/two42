import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  Stop,
  compareLists,
  configPluginsOffered,
  fetchExpoList,
  parseJsonWithComments,
  parsePatchName,
  patchFileName,
  patchOutputProblems,
  renovateExpoRules,
  run,
} from "./expo-versions-prepare.mjs";

const BASE_SHA = "a".repeat(40);
const PATCH = "diff --git a/node_modules/expo-contacts/x b/node_modules/expo-contacts/x\n";
const RENOVATE = `{
  // The phone app rules.
  "packageRules": [
    { "matchFileNames": ["mobile/**"], "automerge": false },
    {
      "matchFileNames": ["mobile/package.json"],
      "matchPackageNames": ["react", "react-native"],
      "enabled": false
    },
    {
      "matchFileNames": ["mobile/package.json"],
      "matchPackageNames": ["expo", "expo-*", "jest-expo"],
      "matchUpdateTypes": ["major", "minor"],
      "enabled": false,
    },
  ],
}
`;
const WARNING = (name, from, to) => `
Warning: patch-package detected a patch file version mismatch

  Patch file created for

    ${name}@${from}

  applied to

    ${name}@${to}
---
patch-package finished with 1 warning(s).
`;
const ERROR = (name) => `
**ERROR** Failed to apply patch for package ${name} at path

    node_modules/${name}
---
patch-package finished with 1 error(s).
`;

const PLUGIN_OFFER = `
Cannot automatically write to dynamic config at: app.config.ts
Add the following to your Expo config

{
  "plugins": [
    "expo-status-bar"
  ]
}
`;

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const git = (root, ...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

/**
 * A repository with a phone app in a temp folder, and an `exec` that stands
 * in for npm, Expo's tool and patch-package. `wants` is what Expo's tool
 * moves each package to; `breaks` is the versions the patch does not apply to.
 * `expoFirst` makes the tool move `expo` in a pass of its own, `neverDone`
 * makes its check never pass, `installPrints(n)` adds output to the nth
 * install, and `installFails` is the install that fails before any patch is
 * applied. `offersPlugin` may be the tool's own message instead of `true`.
 */
function project({
  wants = {},
  breaks = [],
  patchVersion = "58.0.12",
  fix,
  toolFails = false,
  offersPlugin = false,
  offerStatus = 1,
  patchFails = false,
  morePatches = [],
  moreDeps = {},
  related = {},
  renovate = RENOVATE,
  expoFirst = false,
  neverDone = false,
  installPrints = () => "",
  installFails = 0,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "expo-versions-"));
  dirs.push(root);
  const mobile = join(root, "mobile");
  mkdirSync(join(mobile, "patches"), { recursive: true });
  const deps = { expo: "~58.1.0", "expo-contacts": "~58.0.12", "expo-font": "~58.0.12", react: "19.3.1", ...moreDeps };
  const version = (specifier) => specifier.replace(/^[~^]/, "");
  writeJson(join(mobile, "package.json"), { name: "app", dependencies: deps, scripts: {} });
  const packages = { "": { name: "app", dependencies: deps } };
  for (const [name, specifier] of Object.entries(deps)) {
    packages[`node_modules/${name}`] = {
      version: version(specifier),
      resolved: `https://registry.npmjs.org/${name}/-/${name}-${version(specifier)}.tgz`,
      integrity: "sha512-x",
    };
  }
  writeJson(join(mobile, "package-lock.json"), { lockfileVersion: 3, packages });
  writeFileSync(join(mobile, "patches", `expo-contacts+${patchVersion}.patch`), PATCH);
  for (const file of morePatches) writeFileSync(join(mobile, "patches", file), PATCH);
  writeFileSync(join(mobile, "patches", "behaviors.json"), "{}\n");
  writeFileSync(join(root, "renovate.json5"), renovate);
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "base");

  const calls = [];
  let installs = 0;
  const installed = (name) => readJson(join(mobile, "node_modules", name, "package.json")).version;
  const patchRun = () => {
    let out = "patch-package 8.0.1\nApplying patches...\n";
    let status = 0;
    for (const file of readdirSync(join(mobile, "patches")).filter((f) => f.endsWith(".patch"))) {
      const patch = parsePatchName(file);
      const now = installed(patch.name);
      if (breaks.includes(now)) {
        out += ERROR(patch.name);
        status = 1;
      } else if (now !== patch.version) out += WARNING(patch.name, patch.version, now);
      else out += `${patch.name}@${now} ✔\n`;
    }
    return { status, stdout: out, stderr: "" };
  };
  const pending = () => {
    const pkg = readJson(join(mobile, "package.json"));
    const exclude = pkg.expo?.install?.exclude ?? [];
    return Object.entries(wants).filter(
      ([name, to]) => !exclude.includes(name) && pkg.dependencies[name] !== to,
    );
  };
  const exec = (command, args, { cwd } = {}) => {
    const line = `${command} ${args.join(" ")}`;
    calls.push(line);
    if (command === "git") {
      const result = spawnSync(command, args, { cwd, encoding: "utf8" });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    }
    if (line.startsWith("npm ci")) {
      const lock = readJson(join(mobile, "package-lock.json"));
      rmSync(join(mobile, "node_modules"), { recursive: true, force: true });
      for (const [path, entry] of Object.entries(lock.packages)) {
        if (!path) continue;
        mkdirSync(join(mobile, path), { recursive: true });
        writeJson(join(mobile, path, "package.json"), { version: entry.version });
      }
      installs += 1;
      if (installs === installFails) return { status: 1, stdout: "", stderr: "npm error code EINTEGRITY\n" };
      const applied = patchRun();
      return { ...applied, stdout: applied.stdout + installPrints(installs) };
    }
    if (line === "npx expo install --fix -- --ignore-scripts") {
      if (toolFails) return { status: 1, stdout: "", stderr: "boom" };
      const pkg = readJson(join(mobile, "package.json"));
      const lock = readJson(join(mobile, "package-lock.json"));
      const all = pending();
      const expoOnly = expoFirst ? all.filter(([name]) => name === "expo") : [];
      for (const [name, to] of expoOnly.length ? expoOnly : all) {
        pkg.dependencies[name] = to;
        lock.packages[""].dependencies[name] = to;
        lock.packages[`node_modules/${name}`] = {
          version: version(to),
          resolved: `https://registry.npmjs.org/${name}/-/${name}-${version(to)}.tgz`,
          integrity: "sha512-y",
        };
        writeJson(join(mobile, "node_modules", name, "package.json"), { version: version(to) });
      }
      writeJson(join(mobile, "package.json"), pkg);
      writeJson(join(mobile, "package-lock.json"), lock);
      fix?.(root);
      if (offersPlugin && pending().length === 0) {
        return { status: offerStatus, stdout: offersPlugin === true ? PLUGIN_OFFER : offersPlugin, stderr: "Error: npx expo install --fix exited with non-zero code: 1" };
      }
      return { status: 0, stdout: "", stderr: "" };
    }
    if (line === "npx expo install --check --json") {
      const upToDate = !neverDone && pending().length === 0;
      return { status: upToDate ? 0 : 1, stdout: JSON.stringify({ dependencies: [], upToDate }), stderr: "" };
    }
    if (line === "npx patch-package --error-on-fail") {
      return patchFails ? { status: 1, stdout: "", stderr: "Error: ENOSPC\n" } : patchRun();
    }
    throw new Error(`unexpected command: ${line}`);
  };
  const fetchImpl = async (url) => ({
    ok: true,
    json: async () =>
      url.endsWith("/native-modules")
        ? { data: [{ npmPackage: "expo-contacts", versionRange: "~58.0.14" }, { npmPackage: "expo-font", versionRange: "~58.0.12" }, { npmPackage: "jest-expo", versionRange: "~58.0.16" }] }
        : { data: { sdkVersions: { "58.0.0": { expoVersion: "~58.1.5", facebookReactVersion: "19.3.0", relatedPackages: related } } } },
  });
  const outDir = join(root, "..", `${root.split("/").pop()}-out`);
  dirs.push(outDir);
  return { root, mobile, outDir, calls, start: () => run({ root, outDir, baseSha: BASE_SHA, exec, fetch: fetchImpl }) };
}

describe("patch file names", () => {
  it("reads a plain and a scoped package", () => {
    expect(parsePatchName("expo-contacts+58.0.12.patch")).toEqual({ name: "expo-contacts", version: "58.0.12" });
    expect(parsePatchName("@expo+ui+58.1.0.patch")).toEqual({ name: "@expo/ui", version: "58.1.0" });
    expect(patchFileName("@expo/ui", "58.2.1")).toBe("@expo+ui+58.2.1.patch");
  });

  it("does not read a nested package or another file", () => {
    expect(parsePatchName("a++b+1.0.0.patch")).toBeNull();
    expect(parsePatchName("behaviors.json")).toBeNull();
  });
});

describe("patchOutputProblems", () => {
  it("finds nothing in a clean install", () => {
    const output = "npm warn deprecated glob@7.2.3: error-prone\npatch-package 8.0.1\nApplying patches...\nexpo-contacts@58.0.12 ✔\n";
    expect(patchOutputProblems(output)).toEqual([]);
  });

  it("names the package of a warning and of an error", () => {
    expect(patchOutputProblems(WARNING("expo-contacts", "58.0.12", "58.0.14"))).toEqual([
      { kind: "warning", name: "expo-contacts" },
    ]);
    expect(patchOutputProblems(`\u001b[31m${ERROR("expo-contacts")}\u001b[39m`)).toEqual([
      { kind: "error", name: "expo-contacts" },
    ]);
  });

  it("counts a summary it cannot attribute as an error", () => {
    expect(patchOutputProblems("---\npatch-package finished with 1 error(s).\n")).toEqual([
      { kind: "error", name: null },
    ]);
  });
});

describe("Renovate's list", () => {
  it("reads the two phone app rules from the real renovate.json5", () => {
    const config = parseJsonWithComments(readFileSync(new URL("../../renovate.json5", import.meta.url), "utf8"));
    const rules = renovateExpoRules(config);
    expect(rules.count).toBe(2);
    expect(rules.exact).toEqual(expect.arrayContaining(["react-native", "@types/react", "expo", "jest-expo"]));
    expect(rules.prefixes).toEqual(["expo-"]);
  });

  it("keeps // and commas inside strings", () => {
    expect(parseJsonWithComments('{ "a": "x // y, ]", /* b */ "c": [1, 2,], }')).toEqual({ a: "x // y, ]", c: [1, 2] });
  });

  it("skips a block comment after a trailing comma", () => {
    expect(parseJsonWithComments('{ "a": [1, /* b */], /* c */ }')).toEqual({ a: [1] });
  });

  it("does not count a rule that still lets a minor version move", () => {
    const rule = { matchFileNames: ["mobile/package.json"], enabled: false, matchPackageNames: ["expo"] };
    const config = { packageRules: [{ ...rule, matchUpdateTypes: ["major"] }] };
    expect(renovateExpoRules(config)).toEqual({ count: 0, exact: [], prefixes: [] });
  });

  it("stops on a pattern it cannot read", () => {
    const config = { packageRules: [{ matchFileNames: ["mobile/package.json"], enabled: false, matchPackageNames: ["/^expo/"] }] };
    expect(() => renovateExpoRules(config)).toThrow(Stop);
  });
});

describe("compareLists", () => {
  const renovate = { exact: ["react", "expo", "jest-expo"], prefixes: ["expo-"] };
  const expoList = { react: "19.3.0", expo: "~58.1.5", "jest-expo": "~58.0.16", "expo-font": "~58.0.12", typescript: "~6.0.3" };

  it("finds no difference when the lists agree", () => {
    expect(compareLists({ dependencies: ["react", "expo", "expo-font", "luxon"], expoList, renovate })).toEqual([]);
  });

  it("names a package Expo pins that Renovate can still move", () => {
    expect(compareLists({ dependencies: ["react", "typescript"], expoList, renovate })).toEqual([
      { kind: "not-on-renovate-list", name: "typescript" },
    ]);
  });

  it("names a package on Renovate's list that Expo no longer pins", () => {
    const problems = compareLists({
      dependencies: ["react", "expo-old"],
      expoList,
      renovate: { exact: [...renovate.exact, "react-native-gone"], prefixes: ["expo-"] },
    });
    expect(problems).toEqual([
      { kind: "not-pinned-by-expo", name: "expo-old" },
      { kind: "not-pinned-by-expo", name: "react-native-gone" },
    ]);
  });
});

describe("fetchExpoList", () => {
  it("stops when an endpoint cannot be read", async () => {
    await expect(fetchExpoList(58, async () => ({ ok: false }))).rejects.toThrow(Stop);
    await expect(fetchExpoList(58, async () => Promise.reject(new Error("offline")))).rejects.toThrow(Stop);
  });

  it("merges every part of Expo's list for the SDK", async () => {
    const fetchImpl = async (url) => ({
      ok: true,
      json: async () =>
        url.endsWith("/sdks/58.0.0/native-modules")
          ? { data: [{ npmPackage: "expo-font", versionRange: "~58.0.12" }] }
          : {
              data: {
                sdkVersions: {
                  "57.0.0": { relatedPackages: { old: "1.0.0" } },
                  "58.0.0": {
                    expoVersion: "~58.1.5",
                    facebookReactVersion: "19.3.0",
                    facebookReactNativeVersion: "0.88.1",
                    relatedPackages: { typescript: "~6.0.3", jest: "~30.0.0" },
                  },
                },
              },
            },
    });
    expect(await fetchExpoList(58, fetchImpl)).toEqual({
      "expo-font": "~58.0.12",
      typescript: "~6.0.3",
      jest: "~30.0.0",
      react: "19.3.0",
      "react-dom": "19.3.0",
      expo: "~58.1.5",
      "react-native": "0.88.1",
    });
  });

  it("stops when Expo's list has nothing for the SDK", async () => {
    const fetchImpl = async (url) => ({
      ok: true,
      json: async () => (url.endsWith("/native-modules") ? { data: [] } : { data: { sdkVersions: {} } }),
    });
    await expect(fetchExpoList(58, fetchImpl)).rejects.toThrow(/nothing for SDK 58/);
  });
});

describe("the run", () => {
  it("hands over the same files and no change when the tool moves nothing", async () => {
    const p = project();
    const { report, changed } = await p.start();
    expect(changed).toBe(false);
    expect(report).toMatchObject({ baseSha: BASE_SHA, sdk: 58, held: [], carried: [] });
    expect(readdirSync(join(p.outDir, "mobile", "patches"))).toEqual(["expo-contacts+58.0.12.patch"]);
    expect(existsSync(join(p.outDir, "report.json"))).toBe(true);
  });

  it("carries a patch that applies over to the new version's name, with the same content", async () => {
    const p = project({ wants: { "expo-contacts": "~58.0.14", react: "19.3.0" } });
    const { report, changed } = await p.start();
    expect(changed).toBe(true);
    expect(report.carried).toEqual([{ name: "expo-contacts", from: "58.0.12", to: "58.0.14" }]);
    expect(report.held).toEqual([]);
    expect(readdirSync(join(p.outDir, "mobile", "patches"))).toEqual(["expo-contacts+58.0.14.patch"]);
    expect(readFileSync(join(p.outDir, "mobile", "patches", "expo-contacts+58.0.14.patch"), "utf8")).toBe(PATCH);
    expect(readJson(join(p.outDir, "mobile", "package.json")).dependencies).toMatchObject({
      "expo-contacts": "~58.0.14",
      react: "19.3.0",
    });
  });

  it("holds back a package whose patch does not apply, and moves the others", async () => {
    const p = project({ wants: { "expo-contacts": "~58.0.14", react: "19.3.0" }, breaks: ["58.0.14"] });
    const { report, summary } = await p.start();
    expect(report.held).toEqual([
      { name: "expo-contacts", from: "58.0.12", to: "58.0.14", reason: "patch-does-not-apply" },
    ]);
    expect(report.carried).toEqual([]);
    const pkg = readJson(join(p.outDir, "mobile", "package.json"));
    expect(pkg.dependencies["expo-contacts"]).toBe("~58.0.12");
    expect(pkg.dependencies.react).toBe("19.3.0");
    expect(pkg.expo).toBeUndefined();
    const lock = readJson(join(p.outDir, "mobile", "package-lock.json"));
    expect(lock.packages["node_modules/expo-contacts"].version).toBe("58.0.12");
    expect(readFileSync(join(p.outDir, "mobile", "patches", "expo-contacts+58.0.12.patch"), "utf8")).toBe(PATCH);
    expect(summary.join("\n")).toContain("`expo-contacts` is held back at 58.0.12: its patch does not apply to 58.0.14.");
  });

  it("holds back only the package whose patch does not apply when two patched packages move", async () => {
    const p = project({
      wants: { "expo-contacts": "~58.0.14", "expo-font": "~58.0.15" },
      breaks: ["58.0.15"],
      morePatches: ["expo-font+58.0.12.patch"],
    });
    const { report } = await p.start();
    expect(report.held).toEqual([
      { name: "expo-font", from: "58.0.12", to: "58.0.15", reason: "patch-does-not-apply" },
    ]);
    expect(report.carried).toEqual([{ name: "expo-contacts", from: "58.0.12", to: "58.0.14" }]);
    expect(readdirSync(join(p.outDir, "mobile", "patches"))).toEqual([
      "expo-contacts+58.0.14.patch",
      "expo-font+58.0.12.patch",
    ]);
  });

  it("goes on to a second pass when the tool moves expo first", async () => {
    const p = project({ wants: { expo: "~58.1.5", react: "19.3.0" }, expoFirst: true });
    await p.start();
    expect(p.calls.filter((c) => c.includes("--fix"))).toHaveLength(2);
    expect(readJson(join(p.outDir, "mobile", "package.json")).dependencies).toMatchObject({
      expo: "~58.1.5",
      react: "19.3.0",
    });
  });

  it("stops and hands over nothing when the tool still wants to move packages after three passes", async () => {
    const p = project({ wants: { react: "19.3.0" }, neverDone: true });
    await expect(p.start()).rejects.toThrow(/still wants to move/);
    expect(p.calls.filter((c) => c.includes("--fix"))).toHaveLength(3);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("stops and hands over nothing when the final install has a patch warning main did not have", async () => {
    const p = project({
      wants: { react: "19.3.0" },
      installPrints: (n) => (n === 2 ? WARNING("expo-font", "58.0.11", "58.0.12") : ""),
    });
    await expect(p.start()).rejects.toThrow(/patch warning or error: expo-font/);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("stops when renovate.json5 has lost one of its two phone app rules", async () => {
    const p = project({ renovate: RENOVATE.replace('"matchPackageNames": ["react", "react-native"],\n      "enabled": false', '"matchPackageNames": ["react", "react-native"],\n      "enabled": true') });
    await expect(p.start()).rejects.toThrow(/two phone app rules/);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("installs the final files from nothing, with scripts on, as the last install", async () => {
    const p = project({ wants: { react: "19.3.0" } });
    await p.start();
    const installs = p.calls.filter((c) => c.startsWith("npm ci"));
    expect(installs).toHaveLength(2);
    expect(installs.every((c) => !c.includes("--ignore-scripts"))).toBe(true);
    expect(p.calls.indexOf("git status --porcelain --untracked-files=all")).toBeGreaterThan(p.calls.lastIndexOf(installs[1]));
  });

  it("stops and hands over nothing when the run changes another file", async () => {
    const p = project({
      wants: { react: "19.3.0" },
      fix: (root) => writeFileSync(join(root, "mobile", "app.json"), "{}\n"),
    });
    await expect(p.start()).rejects.toThrow(/other than the package list/);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("stops and hands over nothing when the tool fails", async () => {
    const p = project({ toolFails: true });
    await expect(p.start()).rejects.toThrow(Stop);
    expect(existsSync(p.outDir)).toBe(false);
  });

  for (const [which, installFails, options] of [
    ["first install, of main,", 1, { wants: { react: "19.3.0" } }],
    ["install of main after a hold-back", 2, { wants: { "expo-contacts": "~58.0.14" }, breaks: ["58.0.14"] }],
    ["last install, of the updated files,", 2, { wants: { react: "19.3.0" } }],
  ]) {
    it(`stops and hands over nothing when the ${which} fails`, async () => {
      const p = project({ ...options, installFails });
      await expect(p.start()).rejects.toThrow(Stop);
      expect(p.calls.filter((c) => c.startsWith("npm ci"))).toHaveLength(installFails);
      expect(existsSync(p.outDir)).toBe(false);
    });
  }

  it("stops when the patch command fails without naming a package", async () => {
    const p = project({ wants: { "expo-contacts": "~58.0.14" }, patchFails: true });
    await expect(p.start()).rejects.toThrow(/without naming a package/);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("stops when the tool offers a config plugin and exits with another status than 1", async () => {
    const p = project({ wants: { react: "19.3.0" }, offersPlugin: true, offerStatus: 2 });
    await expect(p.start()).rejects.toThrow(/update tool failed/);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("goes on when the tool installs and then cannot add a config plugin to app.config.ts", async () => {
    const p = project({ wants: { react: "19.3.0" }, offersPlugin: true });
    const { changed, summary, report } = await p.start();
    expect(changed).toBe(true);
    expect(readJson(join(p.outDir, "mobile", "package.json")).dependencies.react).toBe("19.3.0");
    expect(summary.join("\n")).toContain("offered to add these config plugins to `mobile/app.config.ts`, which this job never changes: `expo-status-bar`.");
    expect(report.plugins).toEqual(["expo-status-bar"]);
  });

  for (const [what, offer] of [
    ["no name", "Cannot automatically write to dynamic config at: app.config.ts\n"],
    ["a name that is not a package name", PLUGIN_OFFER.replace("expo-status-bar", "expo status bar")],
  ]) {
    it(`hands over no plugin name, and still says a plugin was offered, when the tool's message has ${what}`, async () => {
      const p = project({ wants: { react: "19.3.0" }, offersPlugin: offer });
      const { report, summary } = await p.start();
      expect(report.plugins).toEqual([]);
      expect(readJson(join(p.outDir, "report.json")).plugins).toEqual([]);
      expect(summary.join("\n")).toContain("offered to add these config plugins to `mobile/app.config.ts`");
    });
  }

  it("hands over no plugin name when the tool offered none", async () => {
    const { report } = await project({ wants: { react: "19.3.0" } }).start();
    expect(report.plugins).toEqual([]);
  });

  it("reads the plugins the tool offers only from that message", () => {
    expect(configPluginsOffered(PLUGIN_OFFER)).toEqual(["expo-status-bar"]);
    expect(configPluginsOffered('npm error { "plugins": ["x"] }')).toEqual([]);
  });

  it("stops when the tool leaves the Expo SDK main uses", async () => {
    const p = project({ wants: { expo: "~59.0.0" } });
    await expect(p.start()).rejects.toThrow(/Expo SDK/);
    expect(existsSync(p.outDir)).toBe(false);
  });

  it("does not rename a patch named for an older version when the tool leaves its package alone", async () => {
    const p = project({ wants: { react: "19.3.0" }, patchVersion: "58.0.11" });
    const { report, summary } = await p.start();
    expect(report.carried).toEqual([]);
    expect(readdirSync(join(p.outDir, "mobile", "patches"))).toEqual(["expo-contacts+58.0.11.patch"]);
    expect(summary.join("\n")).toContain("named for an older version");
  });

  it("reports where Renovate's list and Expo's differ without stopping", async () => {
    const p = project();
    const { report } = await p.start();
    expect(report.listProblems).toEqual([{ kind: "not-pinned-by-expo", name: "react-native" }]);
  });

  it("names a package that only the second part of Expo's list pins", async () => {
    const p = project({ moreDeps: { typescript: "~6.0.2" }, related: { typescript: "~6.0.3" } });
    const { report } = await p.start();
    expect(report.listProblems).toContainEqual({ kind: "not-on-renovate-list", name: "typescript" });
  });
});
