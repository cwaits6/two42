// The simulator job reuses a saved .app by this hash, and the .app carries
// the version, so the version stays in the hash. The rest are Expo's defaults.
/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  sourceSkips: [
    "PackageJsonAndroidAndIosScriptsIfNotContainRun",
    "ExpoConfigRuntimeVersionIfString",
    "EasJson",
    "Easignore",
    "AutolinkingConfigPaths",
  ],
};
