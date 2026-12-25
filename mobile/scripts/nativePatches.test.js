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
/** A Pods project whose targets compile the files given for each: `{ Pod: [file, ...] }`. */
const project = (targets) =>
  Object.entries(targets)
    .map(([pod, files], at) => {
      const build = (file, n) => `46EB2E0001${at}${n}00 /* ${file} in Sources */`;
      return (
        files.map((file, n) => `\t\t${build(file, n)} = {isa = PBXBuildFile; fileRef = 46EB2E0000${at}${n}00 /* ${file} */; };\n`).join("") +
        `\t\t46EB2E0002${at}000 /* ${pod} */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildPhases = (\n` +
        `\t\t\t\t46EB2E0003${at}000 /* Headers */,\n\t\t\t\t46EB2E0004${at}000 /* Sources */,\n\t\t\t);\n\t\t\tname = ${pod};\n\t\t};\n` +
        `\t\t46EB2E0004${at}000 /* Sources */ = {\n\t\t\tisa = PBXSourcesBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n` +
        files.map((file, n) => `\t\t\t\t${build(file, n)},\n`).join("") +
        "\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};\n"
      );
    })
    .join("");
const fromSource = (file, pod = "ExpoContacts") => project({ [pod]: [file] });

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
    expect(uncompiled(entries, FRAMEWORK + fromSource("CryptoModule.swift", "ExpoCrypto"), pods)).toEqual(entries);
  });

  it("reports a patched file when only another package's pod compiles a file of that name", () => {
    const shared = patchedNativeFiles(patch("expo-document-picker", ["ios/Exceptions.swift"]));
    const names = { "expo-document-picker": ["ExpoDocumentPicker"] };
    const framework = FRAMEWORK.replaceAll("ExpoContacts", "ExpoDocumentPicker");
    expect(uncompiled(shared, framework + project({ ExpoCrypto: ["Exceptions.swift"] }), names)).toEqual(shared);
    expect(
      uncompiled(shared, project({ ExpoCrypto: ["Exceptions.swift"], ExpoDocumentPicker: ["Exceptions.swift"] }), names),
    ).toEqual([]);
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

  it("matches a package with no known pod against every target", () => {
    const unknown = patchedNativeFiles(patch("thing", ["ios/Thing.m"]));
    expect(uncompiled(unknown, fromSource("Thing.m", "Anything"))).toEqual([]);
    expect(uncompiled(unknown, fromSource("Other.m", "Anything"))).toEqual(unknown);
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

describe("where the check runs", () => {
  const read = (file) => fs.readFileSync(path.join(MOBILE, file), "utf8");
  const CHECK = "node scripts/check-native-patches.js";
  const PREBUILD = "npx expo prebuild --platform ios --clean";
  /** Whether the check comes after the last command that generates the iOS project. */
  const afterPrebuild = (text) => text.lastIndexOf(PREBUILD) >= 0 && text.indexOf(CHECK) > text.lastIndexOf(PREBUILD);

  it("on EAS, after the pods are installed, for an iPhone build", () => {
    const hook = JSON.parse(read("package.json")).scripts["eas-build-post-install"];
    expect(hook.split("&&").map((part) => part.trim())).toContain(`${CHECK} --eas`);
  });

  it("in ios:check and ios:device, after they generate the iOS project", () => {
    expect(afterPrebuild(read("scripts/ios-local-check.sh"))).toBe(true);
    expect(afterPrebuild(read("scripts/ios-device.sh"))).toBe(true);
  });

  it("in the workflow's simulator job, as a step that can fail it, after the project is generated", () => {
    const workflow = read("../.github/workflows/mobile.yml");
    expect(afterPrebuild(workflow)).toBe(true);
    const step = workflow.slice(workflow.lastIndexOf("- name:", workflow.indexOf(`run: ${CHECK}`)), workflow.indexOf(`run: ${CHECK}`));
    expect(step).toContain("if: steps.choose.outputs.native == 'build'");
    expect(step).not.toContain("continue-on-error");
  });
});

describe("the contacts patch", () => {
  // The system's new-contact form shows a birthday that has a year only when the date names its
  // calendar; without one the row is empty, though the saved contact still holds the date.
  it("names the calendar on a birthday that has a year, and sets no empty note", () => {
    const file = fs.readdirSync(path.join(MOBILE, "patches")).find((name) => name.startsWith("expo-contacts+"));
    const added = fs
      .readFileSync(path.join(MOBILE, "patches", file), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1).trim())
      .filter((line) => line && !line.startsWith("//"))
      .join("\n");
    expect(added).toContain("contact.birthday = components");
    expect(added).toMatch(
      /if components\.year != nil \{\s*components\.calendar = Calendar\(identifier: \.gregorian\)\s*\}\s*contact\.birthday = components/,
    );
    expect(added).toMatch(/if let note = record\.note \{\s*contact\.note = note\s*\}/);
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
