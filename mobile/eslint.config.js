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
]);
