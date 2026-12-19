/* global __dirname, describe, it, expect */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { build, copyrightLine, fontName, licenseIds, standardText } = require("./notices");

const MIT_NOTICE = "MIT License\n\nCopyright (c) 2024 Ada Lovelace\n\nPermission is hereby granted, free of charge.";

/** A small installed tree: a lockfile, packages, the Rust notices, two42's license and, optionally, pods. */
function tree({ packages, pods = false }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "two42-notices-"));
  const mobile = path.join(root, "mobile");
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write(path.join(root, "LICENSE"), "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3");
  write(path.join(root, "LICENSE-EXCEPTION.md"), "# Additional permission: app store distribution");
  const lock = { name: "two42", lockfileVersion: 3, packages: { "": { name: "two42" } } };
  for (const p of packages) {
    const key = `node_modules/${p.name}`;
    lock.packages[key] = { version: p.version ?? "1.0.0", license: p.license, dev: p.dev, optional: p.optional };
    if (p.installed === false) continue;
    write(path.join(mobile, key, "package.json"), JSON.stringify({ name: p.name, version: p.version ?? "1.0.0", author: p.author }));
    for (const [file, text] of Object.entries(p.files ?? {})) write(path.join(mobile, key, file), text);
  }
  write(path.join(mobile, "package-lock.json"), JSON.stringify(lock));
  write(
    path.join(mobile, "modules/two42-mls/rust/licenses.json"),
    JSON.stringify({
      packages: [
        { kind: "rust", name: "openmls", version: "0.9.2", license: "MIT", copyright: "Copyright (c) OpenMLS Authors", text: 0 },
        { kind: "c", name: "OpenSSL", version: "3.6.3", license: "Apache-2.0", copyright: "Copyright OpenSSL", text: 1, platform: "android" },
      ],
      texts: ["openmls notice", "openssl notice"],
    }),
  );
  if (pods) {
    write(
      path.join(mobile, "ios/Pods/Target Support Files/Pods-two42/Pods-two42-acknowledgements.plist"),
      `<plist><dict><key>PreferenceSpecifiers</key><array>
<dict><key>FooterText</key><string>This is the header.</string><key>Title</key><string>Acknowledgements</string></dict>
<dict><key>FooterText</key><string>Copyright (c) Meta Platforms &amp; affiliates.

Permission is hereby granted.</string><key>License</key><string>MIT</string><key>Title</key><string>fmt</string></dict>
</array></dict></plist>`,
    );
  }
  return { mobileDir: mobile, repoRoot: root };
}

const byName = (notices, name) => notices.packages.find((p) => p.name === name);
const textOf = (notices, name) => notices.texts[byName(notices, name).text];

describe("the open source notices", () => {
  const packages = [
    { name: "kept", license: "MIT", files: { LICENSE: MIT_NOTICE, "license-check.js": "code" } },
    { name: "a-dev-tool", license: "MIT", dev: true, files: { LICENSE: MIT_NOTICE } },
    { name: "other-platform", license: "MIT", optional: true, installed: false },
    { name: "no-file", license: "ISC", author: "Grace Hopper <grace@example.com>" },
    { name: "same-text", license: "MIT", files: { "LICENSE.md": MIT_NOTICE } },
    {
      name: "@expo-google-fonts/inter",
      license: "MIT AND OFL-1.1",
      files: { LICENSE: MIT_NOTICE, LICENSE_FONT: "Copyright 2020 The Inter Project Authors\n\nSIL OPEN FONT LICENSE Version 1.1" },
    },
  ];

  it("puts two42's license, the permission and the source first", () => {
    const notices = build(tree({ packages }));
    expect(notices.two42.source).toBe("https://github.com/cwaits6/two42");
    expect(notices.two42.license).toMatch(/Affero.*app store permission/);
    expect(notices.two42.texts.map((i) => notices.texts[i])).toEqual([
      "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3",
      "# Additional permission: app store distribution",
    ]);
  });

  it("lists installed production packages with their full notice, and no dev dependency", () => {
    const notices = build(tree({ packages }));
    const names = notices.packages.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["kept", "no-file", "same-text", "@expo-google-fonts/inter", "openmls", "OpenSSL"]));
    expect(names).not.toContain("a-dev-tool");
    expect(names).not.toContain("other-platform");
    expect(byName(notices, "kept")).toMatchObject({ kind: "npm", version: "1.0.0", license: "MIT", copyright: "Copyright (c) 2024 Ada Lovelace" });
    expect(textOf(notices, "kept")).toBe(MIT_NOTICE);
  });

  it("uses the standard text, with the author's name, for a package that ships no license file", () => {
    const notices = build(tree({ packages }));
    expect(byName(notices, "no-file")).toMatchObject({ license: "ISC", copyright: "Copyright (c) Grace Hopper" });
    expect(textOf(notices, "no-file")).toMatch(/^ISC License\n\nCopyright \(c\) Grace Hopper\n\nPermission to use, copy, modify/);
  });

  it.each(["0BSD", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MIT"])("puts the copyright line in the %s standard text", (id) => {
    const text = standardText(id, "Copyright (c) Grace Hopper", "no-file");
    expect(text).toContain("Copyright (c) Grace Hopper\n");
    expect(text).not.toMatch(/<[^>]+>/);
  });

  it("stores a text shared by two packages once", () => {
    const notices = build(tree({ packages }));
    expect(byName(notices, "kept").text).toBe(byName(notices, "same-text").text);
    expect(new Set(notices.texts).size).toBe(notices.texts.length);
  });

  it("lists a package's font license as its own entry", () => {
    const notices = build(tree({ packages }));
    expect(byName(notices, "Inter typeface")).toMatchObject({
      kind: "font",
      license: "OFL-1.1",
      copyright: "Copyright 2020 The Inter Project Authors",
    });
  });

  it("merges the Rust notices, keeping which platform includes each", () => {
    const notices = build(tree({ packages }));
    expect(byName(notices, "openmls")).toMatchObject({ kind: "rust", license: "MIT" });
    expect(textOf(notices, "openmls")).toBe("openmls notice");
    expect(byName(notices, "OpenSSL")).toMatchObject({ kind: "c", platform: "android" });
  });

  it("adds the pods CocoaPods acknowledges, once pod install has run", () => {
    expect(byName(build(tree({ packages })), "fmt")).toBeUndefined();
    const notices = build(tree({ packages, pods: true }));
    expect(byName(notices, "Acknowledgements")).toBeUndefined();
    expect(byName(notices, "fmt")).toMatchObject({ kind: "ios", platform: "ios", license: "MIT", copyright: "Copyright (c) Meta Platforms & affiliates." });
  });

  it("fails on a package with no license and no license file", () => {
    expect(() => build(tree({ packages: [{ name: "mystery" }] }))).toThrow("mystery@1.0.0 declares no license and ships no license file");
  });

  it("fails when two42's own license is missing", () => {
    const paths = tree({ packages });
    fs.rmSync(path.join(paths.repoRoot, "LICENSE-EXCEPTION.md"));
    expect(() => build(paths)).toThrow("LICENSE-EXCEPTION.md is missing");
  });

  it("fails on a license it has no standard text for, naming the file to add", () => {
    expect(() => build(tree({ packages: [{ name: "odd", license: "WTFPL" }] }))).toThrow("texts/WTFPL.txt");
  });
});

describe("copyrightLine", () => {
  it.each([
    ["Copyright (c) 2015 Markus Westerlind", "Copyright (c) 2015 Markus Westerlind"],
    ["  * Copyright 1998-2025 The OpenSSL Project Authors.", "Copyright 1998-2025 The OpenSSL Project Authors."],
    ["© 2020 Someone", "© 2020 Someone"],
    ["Copyright Meta Platforms, Inc.", "Copyright Meta Platforms, Inc."],
  ])("reads %s", (text, line) => expect(copyrightLine(`Title\n\n${text}\n\nMore`)).toBe(line));

  it.each([
    "copyright notice that is included in or attached to the work",
    "Copyright (c) <year> <copyright holders>",
    "the copyright owner or by an individual",
  ])("skips a license's own words: %s", (text) => expect(copyrightLine(text)).toBeNull());
});

it("picks one license of each OR and every license of an AND", () => {
  expect(licenseIds("(MIT OR Apache-2.0)")).toEqual(["MIT"]);
  expect(licenseIds("MIT AND OFL-1.1")).toEqual(["MIT", "OFL-1.1"]);
  expect(licenseIds("Apache-2.0/MIT")).toEqual(["Apache-2.0"]);
});

it("names a font package's typeface", () => {
  expect(fontName("@expo-google-fonts/material-symbols")).toBe("Material Symbols typeface");
});

// The real install: every production package in the lockfile that is installed is on the page.
describe("this app's notices", () => {
  const mobile = path.join(__dirname, "..", "..");
  const notices = build({ mobileDir: mobile, repoRoot: path.join(mobile, "..") });

  it("list every installed production package of the lockfile", () => {
    const lock = JSON.parse(fs.readFileSync(path.join(mobile, "package-lock.json"), "utf8"));
    const listed = new Set(notices.packages.filter((p) => p.kind === "npm").map((p) => `${p.name}@${p.version}`));
    const missing = Object.entries(lock.packages)
      .filter(([key, meta]) => key && !meta.dev && !meta.link && fs.existsSync(path.join(mobile, key, "package.json")))
      .map(([key, meta]) => `${JSON.parse(fs.readFileSync(path.join(mobile, key, "package.json"), "utf8")).name}@${meta.version}`)
      .filter((id) => !listed.has(id));
    expect(missing).toEqual([]);
  });

  it("include the Messages library's crates, the fonts and a full text for each", () => {
    for (const name of ["react-native", "openmls", "SQLCipher", "Inter typeface", "Fraunces typeface"]) {
      expect(byName(notices, name)).toBeDefined();
    }
    for (const entry of notices.packages) {
      expect(notices.texts[entry.text].length).toBeGreaterThan(20);
      expect(entry.copyright).toBeTruthy();
    }
  });
});
