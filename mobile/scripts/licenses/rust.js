// Writes the Rust half of the app's open source notices,
// modules/two42-mls/rust/licenses.json: one entry for each crate compiled
// into the Messages library for a phone target, and for the C code the
// library bundles (SQLCipher and SQLite, and OpenSSL on Android). It is
// committed beside the library, which is committed too: an app build has no
// Rust compiler. CI runs it with --check and fails when the file is stale.
//
//   node scripts/licenses/rust.js           rewrite the file
//   node scripts/licenses/rust.js --check   fail if it differs
/* global __dirname */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { copyrightLine, notice, shareTexts } = require("./notices");

const CRATE = path.join(__dirname, "..", "..", "modules", "two42-mls", "rust");
const OUTPUT = path.join(CRATE, "licenses.json");
const TARGETS = {
  ios: ["aarch64-apple-ios", "aarch64-apple-ios-sim", "x86_64-apple-ios"],
  android: ["aarch64-linux-android", "x86_64-linux-android"],
};

function cargo(args) {
  return execFileSync("cargo", args, { cwd: CRATE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/**
 * The crates built into the library for one target: normal dependencies
 * only, without proc macros, which run in the compiler and are not shipped.
 */
function shipped(target) {
  const lines = cargo(["tree", "--locked", "-e", "normal,no-proc-macro", "--target", target, "--prefix", "none", "-f", "{p}"]);
  return new Set(
    lines
      .split("\n")
      .map((line) => line.replace(/ \(\*\)$/, "").trim())
      .filter(Boolean)
      .map((line) => line.split(" ").slice(0, 2).join(" ")),
  );
}

function platformsOf() {
  const crates = new Map();
  for (const [platform, targets] of Object.entries(TARGETS)) {
    for (const target of targets) {
      for (const crate of shipped(target)) {
        if (!crates.has(crate)) crates.set(crate, new Set());
        crates.get(crate).add(platform);
      }
    }
  }
  return crates;
}

/** The C code a crate compiles in, with the license file it ships it under. */
function bundled(name, dir) {
  if (name === "libsqlite3-sys") {
    const source = fs.readFileSync(path.join(dir, "sqlcipher", "sqlite3.c"), "utf8");
    const version = source.match(/#define SQLITE_VERSION\s+"([^"]+)"/)[1];
    const blessing = source.match(/The author disclaims copyright[\s\S]*?(?=\n\*{10,}|\n\*\/)/)[0].replace(/^\*\* ?/gm, "");
    return [
      {
        name: "SQLCipher",
        version: "",
        license: "BSD-3-Clause",
        ...pick(notice({ label: "SQLCipher", files: [path.join(dir, "sqlcipher", "LICENSE")] })),
      },
      {
        name: "SQLite",
        version,
        license: "Public domain",
        copyright: "Public domain",
        text: blessing.trim(),
      },
    ];
  }
  if (name === "openssl-src") {
    const version = fs.readFileSync(path.join(dir, "openssl", "VERSION.dat"), "utf8");
    const part = (pattern) => version.match(pattern)[1];
    return [
      {
        name: "OpenSSL",
        version: `${part(/^MAJOR=(\d+)/m)}.${part(/^MINOR=(\d+)/m)}.${part(/^PATCH=(\d+)/m)}`,
        license: "Apache-2.0",
        ...pick(notice({ label: "OpenSSL", files: [path.join(dir, "openssl", "LICENSE.txt")] })),
        // The license file has no copyright line; the project's own is atop every source file.
        copyright: copyrightLine(fs.readFileSync(path.join(dir, "openssl", "crypto", "cryptlib.c"), "utf8")),
      },
    ];
  }
  return [];
}

/**
 * The Rust standard library, which the compiler links into the library for
 * every target. cargo tree does not list it, so its notices come from the
 * pinned toolchain's own COPYRIGHT-library.html, which also covers the crates
 * the standard library is built from.
 */
function standardLibrary() {
  const rustc = (args) => execFileSync("rustc", args, { cwd: CRATE, encoding: "utf8" }).trim();
  const version = rustc(["--version"]).split(" ")[1];
  const file = path.join(rustc(["--print", "sysroot"]), "share", "doc", "rust", "COPYRIGHT-library.html");
  const text = fs
    .readFileSync(file, "utf8")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name])
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    kind: "rust",
    name: "Rust standard library",
    version,
    license: "Apache-2.0 OR MIT",
    copyright: "The Rust Project Developers",
    text,
  };
}

function pick({ copyright, text }) {
  return { copyright, text };
}

function generate() {
  const metadata = JSON.parse(cargo(["metadata", "--locked", "--format-version", "1"]));
  const byId = new Map(metadata.packages.map((p) => [`${p.name} v${p.version}`, p]));
  const crates = platformsOf();
  // The build scripts' own C: openssl-src is a build dependency of
  // openssl-sys, so it is not in the normal tree, yet its library is linked.
  if ([...crates.keys()].some((crate) => crate.startsWith("openssl-sys "))) {
    const src = metadata.packages.find((p) => p.name === "openssl-src");
    crates.set(`openssl-src v${src.version}`, new Set(["android"]));
  }
  const packages = [];
  for (const [crate, platforms] of crates) {
    const meta = byId.get(crate);
    if (!meta) throw new Error(`${crate} is not in cargo metadata`);
    // The library is two42's own code, under two42's license at the top of the page.
    if (meta.name === "two42-mls-core") continue;
    const dir = path.dirname(meta.manifest_path);
    const platform = platforms.size === 1 ? [...platforms][0] : undefined;
    const label = `${meta.name}@${meta.version}`;
    if (meta.name !== "openssl-src") {
      packages.push({
        kind: "rust",
        name: meta.name,
        version: meta.version,
        ...(platform ? { platform } : {}),
        ...notice({ label, name: meta.name, dir, license: meta.license, author: meta.authors?.[0] }),
      });
    }
    for (const c of bundled(meta.name, dir)) {
      packages.push({ kind: "c", ...c, ...(platform ? { platform } : {}) });
    }
  }
  packages.push(standardLibrary());
  packages.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const shared = shareTexts(packages);
  return `${JSON.stringify({ packages: shared.packages, texts: shared.texts }, null, 2)}\n`;
}

function main() {
  const fresh = generate();
  if (process.argv.includes("--check")) {
    const committed = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : "";
    if (committed !== fresh) {
      process.stderr.write(
        `${path.relative(process.cwd(), OUTPUT)} does not match the crate's dependencies; run node mobile/scripts/licenses/rust.js and commit it\n`,
      );
      process.exit(1);
    }
    process.stdout.write("Rust notices are current\n");
    return;
  }
  fs.writeFileSync(OUTPUT, fresh);
  process.stdout.write(`Wrote ${path.relative(process.cwd(), OUTPUT)}\n`);
}

if (require.main === module) main();

module.exports = { generate };
