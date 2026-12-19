// The open source notices the app shows under Profile > Open source licenses.
// Everything here is read from what is installed: the npm packages the app is
// built from (mobile/package-lock.json, dev dependencies left out), the font
// licenses those packages ship, the Rust crates compiled into the Messages
// library (modules/two42-mls/rust/licenses.json, written by rust.js), and, on
// a build that has run `pod install`, the iOS pods. Nothing is a hand-kept list.
//
//   node scripts/licenses/generate.js     writes src/licenses/notices.generated.json
/* global __dirname */
const fs = require("node:fs");
const path = require("node:path");

const TEXTS = path.join(__dirname, "texts");
const SOURCE_URL = "https://github.com/cwaits6/two42";
const TWO42_LICENSE = "GNU Affero General Public License v3.0, with the app store permission";

const NOTICE_FILE = /^(licen[cs]e|copying|notice|copyright)(?!_font)([-._].*)?$/i;
const FONT_NOTICE_FILE = /^licen[cs]e_font/i;
// A package's license-checking code, not its license.
const CODE_FILE = /\.(c?js|mjs|ts|tsx|json|map|html)$/i;

/** The files in `dir` that hold a license or notice, in a fixed order. */
function noticeFiles(dir, pattern = NOTICE_FILE) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => pattern.test(name) && !CODE_FILE.test(name) && fs.statSync(path.join(dir, name)).isFile())
    .sort()
    .map((name) => path.join(dir, name));
}

function readText(file) {
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
}

/** The first copyright line of a notice, if it has one that names someone. */
function copyrightLine(text) {
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^[#*/\s]+/, "");
    if (/<[^>]+>/.test(line)) continue;
    const after = line.match(/^copyright\b[:\s]*(.*)$/i)?.[1];
    // "Copyright notice", "copyright owner" and the like are a license's
    // own words, not a copyright line.
    if (after !== undefined) {
      if (/^(\(c\)|©|\d|[A-Z])/.test(after) && !/^(notice|owner|holder|license|statement|and|or|the)\b/i.test(after)) {
        return line;
      }
    } else if (/^(\(c\)|©)\s*\d/i.test(line)) {
      return line;
    }
  }
  return null;
}

function authorName(author) {
  if (!author) return null;
  if (typeof author === "string") return author.replace(/\s*[<(].*$/, "").trim() || null;
  return author.name || null;
}

/** The SPDX ids a license expression needs notices for: one of each OR, all of each AND. */
function licenseIds(expression) {
  const ids = [];
  const cleaned = String(expression).replace(/[()]/g, " ");
  for (const part of cleaned.split(/\s+AND\s+/i)) {
    const choices = part.split(/\s+OR\s+|\//i).map((id) => id.trim()).filter(Boolean);
    const known = choices.find((id) => fs.existsSync(path.join(TEXTS, `${id}.txt`)));
    ids.push(known ?? choices[0]);
  }
  return ids;
}

/**
 * The standard text of a license, for a package that ships no notice file,
 * with its copyright line in place of the template's.
 */
function standardText(expression, copyright, label) {
  const parts = licenseIds(expression).map((id) => {
    const file = path.join(TEXTS, `${id}.txt`);
    if (!fs.existsSync(file)) {
      throw new Error(
        `${label} ships no license file and declares ${expression}; add the SPDX text of ${id} as scripts/licenses/texts/${id}.txt`,
      );
    }
    return readText(file).replace(/^.*Copyright.*<[^>]+>.*$/m, copyright);
  });
  return parts.join("\n\n");
}

/**
 * One notice: the package's own files when it has them, else the standard
 * text of what it declares. Throws when it has neither: a package with no
 * license cannot be shipped.
 */
function notice({ label, name = label, dir, license, author, files }) {
  const found = files ?? noticeFiles(dir);
  const own = found.map(readText).filter(Boolean).join("\n\n");
  const declared = typeof license === "string" ? license.trim() : license?.type;
  if (!own && !declared) {
    throw new Error(`${label} declares no license and ships no license file`);
  }
  const copyright =
    copyrightLine(own) ?? (authorName(author) ? `Copyright (c) ${authorName(author)}` : `Copyright (c) the ${name} authors`);
  return {
    license: declared || "See notice",
    copyright,
    text: own || standardText(declared, copyright, label),
  };
}

/** The npm packages the app is built from: every non-dev entry of the lockfile that is installed. */
function npmPackages(mobileDir) {
  const lock = JSON.parse(fs.readFileSync(path.join(mobileDir, "package-lock.json"), "utf8"));
  const entries = [];
  for (const [key, meta] of Object.entries(lock.packages ?? {})) {
    if (!key || meta.dev || meta.link) continue;
    const dir = path.join(mobileDir, key);
    // An optional package for another platform is in the lockfile but not installed.
    if (!fs.existsSync(path.join(dir, "package.json"))) {
      if (meta.optional) continue;
      throw new Error(`${key} is in package-lock.json but not installed; run npm ci`);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const name = manifest.name ?? key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const label = `${name}@${meta.version ?? manifest.version}`;
    entries.push({
      kind: "npm",
      name,
      version: meta.version ?? manifest.version,
      ...notice({ label, name, dir, license: meta.license ?? manifest.license, author: manifest.author }),
    });
    for (const file of noticeFiles(dir, FONT_NOTICE_FILE)) {
      entries.push({ kind: "font", name: fontName(name), version: meta.version ?? manifest.version, ...fontNotice(file, name) });
    }
  }
  return entries;
}

/** "@expo-google-fonts/inter" → "Inter typeface". */
function fontName(packageName) {
  const base = packageName.split("/").pop().replace(/[-_]+/g, " ");
  return `${base.replace(/\b\w/g, (c) => c.toUpperCase())} typeface`;
}

function fontNotice(file, name) {
  const text = readText(file);
  return {
    license: /SIL OPEN FONT LICENSE/i.test(text) ? "OFL-1.1" : /Apache License/i.test(text) ? "Apache-2.0" : "See notice",
    copyright: copyrightLine(text) ?? `Copyright (c) the ${fontName(name)} authors`,
    text,
  };
}

/** The pods CocoaPods lists in its acknowledgements, when `pod install` has run. */
function podPackages(mobileDir) {
  const support = path.join(mobileDir, "ios", "Pods", "Target Support Files");
  if (!fs.existsSync(support)) return [];
  const entries = [];
  for (const target of fs.readdirSync(support)) {
    const plist = path.join(support, target, `${target}-acknowledgements.plist`);
    if (!fs.existsSync(plist)) continue;
    // Index 1 is the root dictionary and index 2 the header CocoaPods writes first.
    for (const dict of fs.readFileSync(plist, "utf8").split("<dict>").slice(3)) {
      const value = (pattern) => {
        const match = dict.match(pattern);
        return match ? unescapeXml(match[1]).trim() : null;
      };
      const name = value(/<key>Title<\/key>\s*<string>([\s\S]*?)<\/string>/);
      const text = value(/<key>FooterText<\/key>\s*<string>([\s\S]*?)<\/string>/);
      if (!name || !text) continue;
      entries.push({
        kind: "ios",
        platform: "ios",
        name,
        version: "",
        license: value(/<key>License<\/key>\s*<string>([\s\S]*?)<\/string>/) ?? "See notice",
        copyright: copyrightLine(text) ?? `Copyright (c) the ${name} authors`,
        text,
      });
    }
  }
  return entries;
}

function unescapeXml(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** The committed Rust notices, each text put back in place of its index. */
function rustPackages(mobileDir) {
  const file = path.join(mobileDir, "modules", "two42-mls", "rust", "licenses.json");
  const { packages, texts } = JSON.parse(fs.readFileSync(file, "utf8"));
  return packages.map((entry) => ({ ...entry, text: texts[entry.text] }));
}

/** Each distinct text once, and every entry pointing at its text by index. */
function shareTexts(entries) {
  const texts = [];
  const index = new Map();
  const id = (text) => {
    if (!index.has(text)) {
      index.set(text, texts.length);
      texts.push(text);
    }
    return index.get(text);
  };
  return { id, texts, packages: entries.map((entry) => ({ ...entry, text: id(entry.text) })) };
}

/** two42's own license: the AGPL and the app store permission, read from the repository root. */
function two42(repoRoot) {
  const read = (name) => {
    const file = path.join(repoRoot, name);
    if (!fs.existsSync(file)) throw new Error(`${file} is missing; the app must ship two42's own license`);
    return readText(file);
  };
  return { name: "two42", license: TWO42_LICENSE, source: SOURCE_URL, texts: [read("LICENSE"), read("LICENSE-EXCEPTION.md")] };
}

/**
 * The page's data: two42 first, then every package once, by name, with each
 * distinct notice text stored once and referred to by its index.
 */
function build({ mobileDir, repoRoot }) {
  const own = two42(repoRoot);
  const all = [...npmPackages(mobileDir), ...rustPackages(mobileDir), ...podPackages(mobileDir)];
  const seen = new Set();
  const unique = all.filter((entry) => {
    const key = `${entry.kind}:${entry.name}@${entry.version}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.version.localeCompare(b.version));
  const shared = shareTexts([{ text: own.texts[0] }, { text: own.texts[1] }, ...unique]);
  return { two42: { ...own, texts: [0, 1] }, packages: shared.packages.slice(2), texts: shared.texts };
}

module.exports = { build, shareTexts, notice, npmPackages, podPackages, copyrightLine, licenseIds, noticeFiles, standardText, fontName };
