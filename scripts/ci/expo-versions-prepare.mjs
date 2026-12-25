#!/usr/bin/env node
// Runs Expo's update tool on the phone app and hands the result to the job
// that holds the release bot's token (.github/workflows/mobile-expo-versions.yml).
// This half runs package code, so it runs with no secret and no write access;
// expo-versions-pr.mjs checks every file it produces before committing one.
//
// Usage: OUT_DIR=<folder> node scripts/ci/expo-versions-prepare.mjs

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const EXPO_API = "https://api.expo.dev/v2";
// Expo's tool installs `expo` first and the rest in a second pass.
const FIX_PASSES = 3;

/** A failure that stops the run before anything is handed over. */
export class Stop extends Error {}

/** `name+version.patch` → { name, version }, or null for a name patch-package nests. */
export function parsePatchName(file) {
  const m = /^((?:@[^+@/]+\+)?[^+@/]+)\+([0-9][0-9A-Za-z.-]*)\.patch$/.exec(file);
  if (!m) return null;
  return { name: m[1].replace("+", "/"), version: m[2] };
}

export function patchFileName(name, version) {
  return `${name.replace("/", "+")}+${version}.patch`;
}

/** Each warning or error patch-package printed, with the package it names. */
export function patchOutputProblems(output) {
  const text = output.replace(/\u001b\[[0-9;]*m/g, "");
  const problems = [];
  for (const m of text.matchAll(
    /Warning:\s+patch-package detected a patch file version mismatch[\s\S]*?Patch file created for\s+(\S+)@/g,
  )) {
    problems.push({ kind: "warning", name: m[1] });
  }
  for (const m of text.matchAll(/\*\*ERROR\*\*\s+Failed to apply patch for package (\S+)/g)) {
    problems.push({ kind: "error", name: m[1] });
  }
  const named = problems.length;
  if (/patch-package finished with/.test(text) && named === 0) {
    problems.push({ kind: "error", name: null });
  }
  return problems;
}

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/** The config plugins Expo's tool says it could not add to a dynamic app config. */
export function configPluginsOffered(output) {
  if (!output.includes("Cannot automatically write to dynamic config")) return [];
  const names = [];
  for (const block of output.matchAll(/"plugins":\s*\[([^\]]*)\]/g)) {
    for (const m of block[1].matchAll(/"([^"]+)"/g)) names.push(m[1]);
  }
  return names.length ? [...new Set(names)] : ["a plugin"];
}

/** renovate.json5 as an object: JSON with comments and trailing commas. */
export function parseJsonWithComments(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (c === ",") {
      let j = i + 1;
      for (;;) {
        while (j < text.length && /\s/.test(text[j])) j += 1;
        if (text[j] === "/" && text[j + 1] === "/") {
          while (j < text.length && text[j] !== "\n") j += 1;
        } else if (text[j] === "/" && text[j + 1] === "*") {
          const end = text.indexOf("*/", j + 2);
          j = end === -1 ? text.length : end + 2;
        } else break;
      }
      if (text[j] !== "}" && text[j] !== "]") out += c;
      i += 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return JSON.parse(out);
}

/**
 * The phone app packages Renovate leaves to Expo: the rules for
 * mobile/package.json that turn off every update, or both major and minor ones.
 */
export function renovateExpoRules(config) {
  const rules = (config.packageRules ?? []).filter(
    (rule) =>
      rule.enabled === false &&
      (!rule.matchUpdateTypes || ["major", "minor"].every((t) => rule.matchUpdateTypes.includes(t))) &&
      Array.isArray(rule.matchFileNames) &&
      rule.matchFileNames.length === 1 &&
      rule.matchFileNames[0] === "mobile/package.json",
  );
  const exact = new Set();
  const prefixes = [];
  for (const rule of rules) {
    for (const pattern of rule.matchPackageNames ?? []) {
      if (/^[a-z0-9@][a-z0-9@/._-]*$/.test(pattern)) exact.add(pattern);
      else if (/^[a-z0-9@][a-z0-9@/._-]*\*$/.test(pattern)) prefixes.push(pattern.slice(0, -1));
      else throw new Stop(`renovate.json5 has a package pattern this job cannot read: ${pattern}`);
    }
  }
  return { count: rules.length, exact: [...exact], prefixes };
}

/**
 * Where Renovate's list and Expo's differ. `expoList` maps each package Expo
 * pins for this SDK to its version; `dependencies` are the phone app's own.
 */
export function compareLists({ dependencies, expoList, renovate }) {
  const pinned = (name) => Object.hasOwn(expoList, name);
  const byPrefix = (name) => renovate.prefixes.some((p) => name.startsWith(p));
  const problems = [];
  for (const name of dependencies) {
    const listed = renovate.exact.includes(name) || byPrefix(name);
    if (pinned(name) && !listed) problems.push({ kind: "not-on-renovate-list", name });
    if (!pinned(name) && !renovate.exact.includes(name) && byPrefix(name)) {
      problems.push({ kind: "not-pinned-by-expo", name });
    }
  }
  for (const name of renovate.exact) {
    if (!pinned(name)) problems.push({ kind: "not-pinned-by-expo", name });
  }
  return problems.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
}

/** Expo's list for an SDK, from the two endpoints its tool combines. */
export async function fetchExpoList(sdk, fetchImpl) {
  const sdkVersion = `${sdk}.0.0`;
  const read = async (path) => {
    let response;
    try {
      response = await fetchImpl(`${EXPO_API}/${path}`);
    } catch {
      throw new Stop(`Expo's version list could not be read (${path}).`);
    }
    if (!response.ok) throw new Stop(`Expo's version list could not be read (${path}).`);
    return (await response.json()).data;
  };
  const modules = await read(`sdks/${sdkVersion}/native-modules`);
  const versions = (await read("versions/latest"))?.sdkVersions?.[sdkVersion];
  if (!Array.isArray(modules) || modules.length === 0 || !versions) {
    throw new Stop(`Expo's version list has nothing for SDK ${sdk}.`);
  }
  const list = {};
  for (const { npmPackage, versionRange } of modules) list[npmPackage] = versionRange;
  Object.assign(list, versions.relatedPackages ?? {});
  if (versions.facebookReactVersion) {
    list.react = versions.facebookReactVersion;
    list["react-dom"] = versions.facebookReactVersion;
  }
  if (versions.expoVersion) list.expo = versions.expoVersion;
  if (versions.facebookReactNativeVersion) {
    list["react-native"] = versions.facebookReactNativeVersion;
  }
  return list;
}

function realExec(command, args, { cwd, env } = {}) {
  console.log(`$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  return { status: result.status ?? 1, stdout, stderr };
}

function majorOf(version) {
  const m = /(\d+)\./.exec(version);
  if (!m) throw new Stop(`Not a version: ${version}`);
  return Number(m[1]);
}

/**
 * The whole run. `exec(command, args, { cwd, env })` returns
 * `{ status, stdout, stderr }`. Returns the report and the summary lines;
 * throws `Stop` when nothing may be handed over.
 */
export async function run({ root, outDir, baseSha, exec = realExec, fetch: fetchImpl = fetch }) {
  const mobile = join(root, "mobile");
  const patchesDir = join(mobile, "patches");
  const pkgPath = join(mobile, "package.json");
  const lockPath = join(mobile, "package-lock.json");
  const must = (what, result) => {
    if (result.status !== 0) throw new Stop(`${what} failed.`);
    return result;
  };
  const installed = (name) => {
    const file = join(mobile, "node_modules", name, "package.json");
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).version : null;
  };
  const patchFiles = () =>
    existsSync(patchesDir) ? readdirSync(patchesDir).filter((f) => f.endsWith(".patch")).sort() : [];

  const baseline = {
    pkg: readFileSync(pkgPath, "utf8"),
    lock: readFileSync(lockPath, "utf8"),
    patches: new Map(patchFiles().map((f) => [f, readFileSync(join(patchesDir, f))])),
  };
  const basePkg = JSON.parse(baseline.pkg);
  const baseLock = JSON.parse(baseline.lock);
  const patches = [...baseline.patches.keys()].map((file) => {
    const parsed = parsePatchName(file);
    if (!parsed) throw new Stop(`This job cannot read the patch file name ${file}.`);
    return { file, ...parsed };
  });
  const restore = () => {
    writeFileSync(pkgPath, baseline.pkg);
    writeFileSync(lockPath, baseline.lock);
    for (const file of patchFiles()) rmSync(join(patchesDir, file));
    for (const [file, bytes] of baseline.patches) writeFileSync(join(patchesDir, file), bytes);
  };
  const npmCi = () => exec("npm", ["ci", "--no-audit", "--no-fund"], { cwd: mobile });

  const firstInstall = must("The install of the phone app on main", npmCi());
  // A patch named for an older version on main already warns there; only
  // this run's own moves are held to a clean install.
  const staleOnMain = new Set(
    patchOutputProblems(firstInstall.stdout + firstInstall.stderr)
      .filter((p) => p.kind === "warning")
      .map((p) => p.name),
  );
  const sdk = majorOf(installed("expo") ?? "");
  const before = new Map(patches.map((p) => [p.name, installed(p.name)]));

  const held = [];
  let plugins = new Set();
  let carried = [];
  for (;;) {
    // A pass that is started again after a hold-back offers its plugins again.
    plugins = new Set();
    if (held.length) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      const exclude = [...(basePkg.expo?.install?.exclude ?? []), ...held.map((h) => h.name)];
      pkg.expo = { ...pkg.expo, install: { ...pkg.expo?.install, exclude } };
      writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    }
    let upToDate = false;
    for (let pass = 0; pass < FIX_PASSES && !upToDate; pass += 1) {
      const fixed = exec("npx", ["expo", "install", "--fix", "--", "--ignore-scripts"], {
        cwd: mobile,
        env: { CI: "1" },
      });
      // After it installs, the tool offers each moved package's config plugin
      // to the app config. It cannot write app.config.ts, so it exits non-zero
      // with the versions installed; the check below is what proves them.
      const offered = configPluginsOffered(fixed.stdout + fixed.stderr);
      for (const name of offered) plugins.add(name);
      if (fixed.status !== 0 && (fixed.status !== 1 || offered.length === 0)) throw new Stop("Expo's update tool failed.");
      const check = exec("npx", ["expo", "install", "--check", "--json"], {
        cwd: mobile,
        env: { CI: "1" },
      });
      try {
        upToDate = JSON.parse(check.stdout.slice(check.stdout.indexOf("{"))).upToDate === true;
      } catch {
        throw new Stop("Expo's check after the update could not be read.");
      }
    }
    if (!upToDate) throw new Stop("Expo's update tool left packages it still wants to move.");

    // Every moved patch gets its new name before the one test, so an error
    // names the package whose patch does not apply and no other.
    carried = [];
    for (const patch of patches) {
      const now = installed(patch.name);
      if (now === before.get(patch.name)) continue;
      if (!now) throw new Stop(`${patch.name} has a patch and is no longer installed.`);
      const next = patchFileName(patch.name, now);
      renameSync(join(patchesDir, patch.file), join(patchesDir, next));
      carried.push({ name: patch.name, from: before.get(patch.name), to: now, file: next });
    }
    let failed = null;
    if (carried.length) {
      const applied = exec("npx", ["patch-package", "--error-on-fail"], { cwd: mobile });
      const problems = patchOutputProblems(applied.stdout + applied.stderr);
      failed = carried.find((c) => problems.some((p) => p.name === c.name)) ?? null;
      if (!failed && (applied.status !== 0 || problems.some((p) => p.name === null))) {
        const other = problems.find((p) => p.kind === "error" && p.name !== null);
        if (other) throw new Stop(`The patch for ${other.name} does not apply, and this run did not move it.`);
        throw new Stop("patch-package failed without naming a package.");
      }
    }
    if (!failed) break;
    if (held.some((h) => h.name === failed.name)) {
      throw new Stop(`Expo's update tool moved ${failed.name} although it was held back.`);
    }
    held.push({ name: failed.name, from: failed.from, to: failed.to, reason: "patch-does-not-apply" });
    restore();
    must("The install of the phone app on main", npmCi());
  }

  if (held.length) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (basePkg.expo === undefined) delete pkg.expo;
    else pkg.expo = basePkg.expo;
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  const finalPkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const finalLock = JSON.parse(readFileSync(lockPath, "utf8"));
  const specifier = (pkg, name) => pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
  for (const { name } of held) {
    const key = `node_modules/${name}`;
    const patch = patches.find((p) => p.name === name);
    const same =
      specifier(finalPkg, name) === specifier(basePkg, name) &&
      JSON.stringify(finalLock.packages?.[key]) === JSON.stringify(baseLock.packages?.[key]) &&
      existsSync(join(patchesDir, patch.file)) &&
      readFileSync(join(patchesDir, patch.file)).equals(baseline.patches.get(patch.file));
    if (!same) throw new Stop(`${name} was held back but did not keep its version and its patch.`);
  }
  if (majorOf(specifier(finalPkg, "expo") ?? "") !== majorOf(specifier(basePkg, "expo") ?? "")) {
    throw new Stop("Expo's update tool left the Expo SDK that main uses.");
  }

  rmSync(join(mobile, "node_modules"), { recursive: true, force: true });
  const proof = must("The install of the updated phone app", npmCi());
  if (majorOf(installed("expo") ?? "") !== sdk) {
    throw new Stop("Expo's update tool left the Expo SDK that main uses.");
  }
  const carriedNames = new Set(carried.map((c) => c.name));
  const patchProblems = patchOutputProblems(proof.stdout + proof.stderr).filter(
    (p) => p.kind === "error" || carriedNames.has(p.name) || !staleOnMain.has(p.name),
  );
  if (patchProblems.length) {
    const names = patchProblems.map((p) => p.name ?? "a patch").join(", ");
    throw new Stop(`The install of the updated phone app has a patch warning or error: ${names}.`);
  }

  const status = must(
    "git status",
    exec("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root }),
  );
  const expected = new Map([
    ["mobile/package.json", " M"],
    ["mobile/package-lock.json", " M"],
  ]);
  for (const c of carried) {
    const old = patches.find((p) => p.name === c.name).file;
    if (!readFileSync(join(patchesDir, c.file)).equals(baseline.patches.get(old))) {
      throw new Stop(`The content of the patch for ${c.name} changed.`);
    }
    expected.set(`mobile/patches/${old}`, " D");
    expected.set(`mobile/patches/${c.file}`, "??");
  }
  const changes = status.stdout.split("\n").filter(Boolean);
  const unexpected = changes.filter((line) => expected.get(line.slice(3)) !== line.slice(0, 2));
  if (unexpected.length) {
    throw new Stop(
      `The run changed files other than the package list, the lock file and a carried-over patch:\n${unexpected.join("\n")}`,
    );
  }

  const renovate = renovateExpoRules(
    parseJsonWithComments(readFileSync(join(root, "renovate.json5"), "utf8")),
  );
  if (renovate.count !== 2) {
    throw new Stop("renovate.json5 no longer has the two phone app rules for the packages Expo pins.");
  }
  const listProblems = compareLists({
    dependencies: Object.keys({ ...finalPkg.dependencies, ...finalPkg.devDependencies }),
    expoList: await fetchExpoList(sdk, fetchImpl),
    renovate,
  });

  const report = {
    baseSha,
    sdk,
    held,
    carried: carried.map(({ name, from, to }) => ({ name, from, to })),
    listProblems,
    plugins: [...plugins].filter((name) => PACKAGE_NAME.test(name)).sort(),
  };
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "mobile", "patches"), { recursive: true });
  writeFileSync(join(outDir, "mobile", "package.json"), readFileSync(pkgPath));
  writeFileSync(join(outDir, "mobile", "package-lock.json"), readFileSync(lockPath));
  for (const file of patchFiles()) {
    writeFileSync(join(outDir, "mobile", "patches", file), readFileSync(join(patchesDir, file)));
  }
  writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);

  const moved = [];
  for (const group of ["dependencies", "devDependencies"]) {
    for (const [name, value] of Object.entries(finalPkg[group] ?? {})) {
      const old = basePkg[group]?.[name];
      if (old !== value) moved.push(`- \`${name}\`: \`${old}\` to \`${value}\``);
    }
  }
  const summary = [`Expo SDK ${sdk}, \`main\` at \`${baseSha}\`.`, ""];
  summary.push(moved.length ? "Expo's update tool moved:" : "Expo's update tool moved nothing.");
  summary.push(...moved);
  for (const c of carried) {
    summary.push(`- The patch for \`${c.name}\` applies to ${c.to} without change and is now \`${c.file}\`.`);
  }
  for (const h of held) {
    summary.push(`- \`${h.name}\` is held back at ${h.from}: its patch does not apply to ${h.to}.`);
  }
  for (const name of staleOnMain) {
    if (!carriedNames.has(name)) {
      summary.push(`- The patch for \`${name}\` is named for an older version on \`main\`. This job did not rename it.`);
    }
  }
  for (const p of listProblems) summary.push(`- ${describeListProblem(p)}`);
  if (plugins.size) {
    summary.push(
      "",
      `Expo's update tool offered to add these config plugins to \`mobile/app.config.ts\`, which this job never changes: ${[...plugins].sort().map((n) => `\`${n}\``).join(", ")}.`,
    );
  }
  const changed = changes.length > 0;
  return { report, summary, changed };
}

export function describeListProblem({ kind, name }) {
  return kind === "not-on-renovate-list"
    ? `\`${name}\`: Expo pins it, and Renovate can still move it by a major or minor version.`
    : `\`${name}\`: it is on Renovate's list, and Expo does not pin it.`;
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const outDir = process.env.OUT_DIR;
  const say = (lines) => {
    const text = `${lines.join("\n")}\n`;
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  };
  if (!outDir) {
    console.error("OUT_DIR is not set.");
    return 1;
  }
  try {
    const baseSha =
      process.env.GITHUB_SHA ??
      spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
    const { summary, changed } = await run({ root, outDir, baseSha });
    say(["## Versions Expo supports", "", ...summary]);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    rmSync(outDir, { recursive: true, force: true });
    say(["## Versions Expo supports", "", `The run stopped and nothing was committed: ${error.message}`]);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main());
}
