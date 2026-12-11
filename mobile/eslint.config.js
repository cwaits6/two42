const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/**", ".expo/**", "ios/**", "android/**", "expo-env.d.ts"],
  },
  {
    // Every log line goes through src/log.ts, which keeps tokens, addresses
    // and anything a person typed out of the device log.
    rules: { "no-console": "error" },
  },
  {
    // SF Symbols exist only on Apple devices: src/ui/Icon.tsx pairs each with the symbol Android draws.
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["expo-symbols", "sf-symbols-typescript"].map((name) => ({
            name,
            message: "Draw icons with Icon, toolbarIcon or tabIcon from @/ui/Icon, and add a new icon to its table.",
          })),
        },
      ],
    },
  },
  {
    files: ["src/ui/Icon.tsx"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    // A copy of a web-app module keeps its owner's text, written to the web app's lint rules.
    files: ["src/shared/storagePaths.ts"],
    rules: { "@typescript-eslint/array-type": "off" },
  },
]);
