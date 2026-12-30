#!/usr/bin/env node
/**
 * Static guard: the website never asks a passkey for a secret.
 *
 * A passkey can hand a page a secret through the WebAuthn PRF extension, and
 * the Messages backup is opened by one. Nothing on the website needs it, so
 * this script walks the syntax tree of every tracked website file and fails on
 * the names that ask for it or read it, whatever they are used for.
 *
 * Comments don't count and test files are skipped. There is no marker and no
 * allowlist.
 *
 * What it can't see is in scripts/README.md.
 *
 * Run: npm run guard:passkeys
 * Another checkout: node scripts/check-passkey-secret.mjs <directory>
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The extension, its names in the browser API, and its older name on security keys. Lower case. */
const SECRET_NAMES = new Set(["prf", "hmac-secret", "hmaccreatesecret", "hmacgetsecret"]);

/** Everything the website runs: its three source folders, the files at the root, and scripts it serves as they are. */
export function isWebsiteFile(file) {
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) || /\.test\.[^/]+$/.test(file)) return false;
  return /^(?:app|components|lib|public)\//.test(file) || /^[^/]+\.ts$/.test(file);
}

/** The places in one file that name the secret, as `{ file, line, name }`. */
export function scanSource(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const findings = [];
  const visit = (node) => {
    if (
      (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isStringLiteralLike(node)) &&
      SECRET_NAMES.has(node.text.replace(/^#/, "").toLowerCase())
    ) {
      findings.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, name: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

export function websiteFiles(root = repoRoot) {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter((file) => isWebsiteFile(file) && fs.existsSync(path.join(root, file)));
}

function main(root) {
  const files = websiteFiles(root);
  const findings = files.flatMap((file) => scanSource(file, fs.readFileSync(path.join(root, file), "utf8")));
  if (findings.length > 0) {
    console.error(`passkey secret guard FAILED: ${findings.length} place(s) name a passkey's secret\n`);
    for (const { file, line, name } of findings) console.error(`${file}:${line} ${name}`);
    console.error(
      "\nThe website may sign people in with a passkey, and never asks one for a secret: " +
        "that secret opens a person's Messages backup. See docs/security/page-limits.md."
    );
    process.exit(1);
  }
  console.log(`passkey secret guard OK: ${files.length} website files scanned`);
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main(process.argv[2] === undefined ? repoRoot : path.resolve(process.argv[2]));
