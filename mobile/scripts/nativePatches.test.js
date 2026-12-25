/* global __dirname, describe, it, expect */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { builtFromSource, patchedNativeFiles, podNames, readPatches, uncompiled } = require("./nativePatches");

const MOBILE = path.join(__dirname, "..");
const CLI = path.join(__dirname, "check-native-patches.js");

/** A patch-package patch changing each of the files, given from the package folder down. */
const patch = (name, files) =>
  files
    .map(
      (file) =>
        `diff --git a/node_modules/${name}/${file} b/node_modules/${name}/${file}\n` +
        `index a9b5678..46e286a 100644\n--- a/node_modules/${name}/${file}\n+++ b/node_modules/${name}/${file}\n` +
        "@@ -1,1 +1,1 @@\n-old\n+new\n",
    )
    .join("");

const MAPPER = "ios/next/mappers/contact/CreateContactMapper.swift";
const contactsPatch = patch("expo-contacts", [MAPPER]);

/** The lines of a Pods project that say how a pod reaches the app. */
const FRAMEWORK =
  '\t\t46EB2E00014790 /* ExpoContacts.xcframework */ = {isa = PBXFileReference; includeInIndex = 1; path = ExpoContacts.xcframework; sourceTree = "<group>"; };\n';
const fromSource = (file) =>
  `\t\t46EB2E00017000 /* ${file} in Sources */ = {isa = PBXBuildFile; fileRef = 46EB2E00001100 /* ${file} */; };\n`;

describe("patchedNativeFiles", () => {
  it("finds the iPhone source the repository's own patch changes", () => {
    const entries = readPatches(MOBILE).flatMap((p) => p.entries);
    expect(entries).toContainEqual({ package: "expo-contacts", path: MAPPER, kind: "source" });
  });

  it("names the package and the file, a scoped package included", () => {
    expect(patchedNativeFiles(patch("@scope/thing", ["ios/Thing.mm", "apple/Other.swift", "cpp/Shared.cpp"]))).toEqual([
      { package: "@scope/thing", path: "ios/Thing.mm", kind: "source" },
      { package: "@scope/thing", path: "apple/Other.swift", kind: "source" },
      { package: "@scope/thing", path: "cpp/Shared.cpp", kind: "source" },
    ]);
  });

  it("keeps a header apart from a source file", () => {
    expect(patchedNativeFiles(patch("thing", ["ios/Thing.h"]))).toEqual([{ package: "thing", path: "ios/Thing.h", kind: "header" }]);
  });

  it("ignores JavaScript, Android source and a file the patch removes", () => {
    const removed = contactsPatch.replace("index a9b5678", "deleted file mode 100644\nindex a9b5678");
    expect(
      patchedNativeFiles(patch("thing", ["build/index.js", "src/index.ts", "android/src/main/java/Thing.kt", "android/cpp/Thing.cpp"]) + removed),
    ).toEqual([]);
  });
});

describe("uncompiled", () => {
  const entries = patchedNativeFiles(contactsPatch);
  const pods = { "expo-contacts": ["ExpoContacts"] };

  it("reports a patched file of a package the build links as a framework", () => {
    expect(uncompiled(entries, FRAMEWORK + fromSource("CryptoModule.swift"), pods)).toEqual(entries);
  });

  it("passes a patched file the Pods project compiles", () => {
    expect(uncompiled(entries, fromSource("CreateContactMapper.swift"), pods)).toEqual([]);
  });

  it("does not take a file whose name only ends the same for the patched one", () => {
    expect(uncompiled(entries, fromSource("OtherCreateContactMapper.swift"), pods)).toEqual(entries);
  });

  it("passes a header when the project compiles a source file of the same patch", () => {
    const both = patchedNativeFiles(patch("thing", ["ios/Thing.h", "ios/Thing.m"]));
    expect(uncompiled(both, fromSource("Thing.m"))).toEqual([]);
    expect(uncompiled(both, "")).toEqual(both);
  });

  it("reports a patch of headers alone only when the pod is a framework", () => {
    const header = patchedNativeFiles(patch("expo-contacts", ["ios/Contacts.h"]));
    expect(uncompiled(header, FRAMEWORK, pods)).toEqual(header);
    expect(uncompiled(header, fromSource("ContactsModule.swift"), pods)).toEqual([]);
  });
});

describe("builtFromSource", () => {
  it("matches the whole package name or pod name, as Expo's autolinking does", () => {
    expect(builtFromSource("expo-contacts", ["ExpoContacts"], ["expo-contacts"])).toBe(true);
    expect(builtFromSource("expo-contacts", ["ExpoContacts"], ["ExpoContacts"])).toBe(true);
    expect(builtFromSource("expo-contacts", ["ExpoContacts"], [".*"])).toBe(true);
    expect(builtFromSource("expo-contacts-next", ["ExpoContactsNext"], ["expo-contacts"])).toBe(false);
    expect(builtFromSource("expo-contacts", ["ExpoContacts"], [])).toBe(false);
  });
});

describe("the repository's patches", () => {
  it("each change iPhone source only in a package that package.json builds from source", () => {
    const { expo } = JSON.parse(fs.readFileSync(path.join(MOBILE, "package.json"), "utf8"));
    const patterns = expo?.autolinking?.ios?.buildFromSource ?? [];
    const packages = [...new Set(readPatches(MOBILE).flatMap((p) => p.entries.map((entry) => entry.package)))];
    expect(packages).toContain("expo-contacts");
    const missing = packages.filter(
      (name) => !builtFromSource(name, podNames(path.join(MOBILE, "node_modules", name)), patterns),
    );
    expect(missing).toEqual([]);
  });
});

describe("check-native-patches.js", () => {
  /** A mobile folder holding one patch, the package's podspec and, when given, a Pods project. */
  function folder({ file = "expo-contacts+58.0.12.patch", text = contactsPatch, pbxproj }) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "two42-patches-"));
    const write = (name, body) => {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), body);
    };
    write(`patches/${file}`, text);
    write("node_modules/expo-contacts/ios/ExpoContacts.podspec", "");
    if (pbxproj !== undefined) write("ios/Pods/Pods.xcodeproj/project.pbxproj", pbxproj);
    return root;
  }
  const run = (root, args = [], env = {}) =>
    spawnSync(process.execPath, [CLI, "--root", root, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

  it("fails, naming the package and the file, when the build links the framework", () => {
    const result = run(folder({ pbxproj: FRAMEWORK }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`expo-contacts: ${MAPPER} (patches/expo-contacts+58.0.12.patch)`);
    expect(result.stderr).toContain("expo.autolinking.ios.buildFromSource");
  });

  it("fails the same way after a package bump renames the patch", () => {
    const result = run(folder({ file: "expo-contacts+58.0.13.patch", pbxproj: FRAMEWORK }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`expo-contacts: ${MAPPER} (patches/expo-contacts+58.0.13.patch)`);
  });

  it("passes when the Pods project compiles the patched file", () => {
    const result = run(folder({ pbxproj: fromSource("CreateContactMapper.swift") }));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("compiles every patched iPhone source file (1)");
  });

  it("fails when the Pods project is missing", () => {
    const result = run(folder({}));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is missing");
  });

  it("passes with no Pods project when no patch changes iPhone source", () => {
    expect(run(folder({ text: patch("expo-contacts", ["build/index.js"]) })).status).toBe(0);
  });

  it("with --eas, checks an iPhone build and skips an Android one", () => {
    const root = folder({ pbxproj: FRAMEWORK });
    expect(run(root, ["--eas"], { EAS_BUILD_PLATFORM: "android" }).status).toBe(0);
    expect(run(root, ["--eas"], { EAS_BUILD_PLATFORM: "ios" }).status).toBe(1);
  });
});
