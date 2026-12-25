// Fails when a patch under patches/ changes iPhone source the generated iOS
// project does not compile (see nativePatches.js). Run it after `pod install`:
// on EAS (eas-build-post-install, with --eas, which skips an Android build),
// in the workflow's simulator job, in ios:check and ios:device, and by hand
// with `npm run patches:check`. --root DIR checks another folder than mobile/.
/* global __dirname */
const fs = require("node:fs");
const path = require("node:path");
const { podNames, readPatches, uncompiled } = require("./nativePatches");

const args = process.argv.slice(2);
const rootAt = args.indexOf("--root");
const root = rootAt >= 0 ? path.resolve(args[rootAt + 1]) : path.join(__dirname, "..");

if (args.includes("--eas") && process.env.EAS_BUILD_PLATFORM === "android") {
  process.stdout.write("Native patches: not checked on an Android build\n");
  process.exit(0);
}

const patches = readPatches(root).filter((patch) => patch.entries.length > 0);
if (patches.length === 0) {
  process.stdout.write("Native patches: no patch changes iPhone source\n");
  process.exit(0);
}

const project = path.join(root, "ios", "Pods", "Pods.xcodeproj", "project.pbxproj");
if (!fs.existsSync(project)) {
  process.stderr.write(
    `Native patches: ${path.relative(root, project)} is missing, so the patches to iPhone source can't be checked.\n` +
      "Run this after `npx expo prebuild --platform ios`, which installs the pods.\n",
  );
  process.exit(1);
}

const pbxproj = fs.readFileSync(project, "utf8");
const pods = {};
const missed = [];
for (const patch of patches) {
  for (const entry of patch.entries) pods[entry.package] ??= podNames(path.join(root, "node_modules", entry.package));
  for (const entry of uncompiled(patch.entries, pbxproj, pods)) missed.push({ ...entry, file: patch.file });
}

if (missed.length === 0) {
  const count = patches.reduce((sum, patch) => sum + patch.entries.length, 0);
  process.stdout.write(`Native patches: the build compiles every patched iPhone source file (${count})\n`);
  process.exit(0);
}

const packages = [...new Set(missed.map((entry) => entry.package))];
process.stderr.write(
  "Native patches: this build does not compile iPhone source that a patch changes, so the app would ship without the change:\n" +
    missed.map((entry) => `  ${entry.package}: ${entry.path} (patches/${entry.file})\n`).join("") +
    "The build links a ready-made framework for the package instead. Add it to expo.autolinking.ios.buildFromSource in package.json:\n" +
    packages.map((name) => `  "${name}"\n`).join("") +
    "Then generate the iOS project again: npx expo prebuild --platform ios --clean\n",
);
process.exit(1);
