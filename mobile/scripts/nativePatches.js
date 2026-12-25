// Finds patches under patches/ whose change to a package's iPhone source the
// build would leave out. Expo links a ready-made framework for each of its
// modules unless the package is named in expo.autolinking.ios.buildFromSource
// (package.json), and a framework was compiled without the patch.
// Everything is read from what a patch changes and from the Pods project
// CocoaPods generates, never from a patch's file name or a version, so a
// package bump needs no change here.
const fs = require("node:fs");
const path = require("node:path");

const SOURCE = /\.(swift|m|mm|c|cc|cpp)$/;
const HEADER = /\.(h|hpp)$/;
const OTHER_PLATFORMS = new Set(["android", "windows", "web"]);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The Apple source files a patch-package patch changes: `{ package, path, kind }`, where kind is
 * "source" for a file the compiler takes by itself and "header" for one it reads through others.
 */
function patchedNativeFiles(patchText) {
  const entries = [];
  const blocks = patchText.split(/^diff --git /m).slice(1);
  for (const block of blocks) {
    const header = block.match(/^a\/node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\/(\S+) b\//);
    if (!header) continue;
    // The lines before the first hunk say whether the patch removes the file.
    if (/^deleted file mode/m.test(block.split(/^@@/m)[0])) continue;
    const [, name, file] = header;
    if (file.split("/").some((part) => OTHER_PLATFORMS.has(part))) continue;
    const kind = SOURCE.test(file) ? "source" : HEADER.test(file) ? "header" : null;
    if (kind) entries.push({ package: name, path: file, kind });
  }
  return entries;
}

/**
 * The entries the Pods project does not compile. `pods` gives each package's pod names, which
 * settle a patch that changes only headers: those reach the app unless the pod is a framework.
 */
function uncompiled(entries, pbxprojText, pods = {}) {
  const compiles = (entry) =>
    new RegExp(`/\\* ${escape(path.basename(entry.path))} in Sources \\*/`).test(pbxprojText);
  const framework = (name) =>
    (pods[name] ?? []).some((pod) => pbxprojText.includes(`/* ${pod}.xcframework */`));
  const sources = entries.filter((entry) => entry.kind === "source");
  return entries.filter((entry) => {
    if (entry.kind === "source") return !compiles(entry);
    const own = sources.filter((source) => source.package === entry.package);
    return own.length > 0 ? !own.some(compiles) : framework(entry.package);
  });
}

/** The pods an installed package defines, by its podspec files. */
function podNames(packageDir) {
  const names = [];
  for (const folder of ["", "ios", "apple"]) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(packageDir, folder));
    } catch {
      continue;
    }
    for (const file of files) if (file.endsWith(".podspec")) names.push(path.basename(file, ".podspec"));
  }
  return names;
}

/** Whether buildFromSource names the package, read the way Expo's autolinking reads it. */
function builtFromSource(name, pods, patterns) {
  return patterns.some((pattern) => {
    const whole = new RegExp(`^${pattern}$`);
    return whole.test(name) || pods.some((pod) => whole.test(pod));
  });
}

/** Every patch under `root`/patches: `{ file, entries }`, in name order. */
function readPatches(root) {
  const folder = path.join(root, "patches");
  let files = [];
  try {
    files = fs.readdirSync(folder);
  } catch {
    return [];
  }
  return files
    .filter((file) => file.endsWith(".patch"))
    .sort()
    .map((file) => ({ file, entries: patchedNativeFiles(fs.readFileSync(path.join(folder, file), "utf8")) }));
}

module.exports = { builtFromSource, patchedNativeFiles, podNames, readPatches, uncompiled };
