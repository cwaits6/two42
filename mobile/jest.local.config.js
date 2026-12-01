// The data check against a local Supabase stack runs in plain Node, whose
// fetch reaches the network; the app's jest-expo preset stubs fetch.
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.local.test.ts"],
  transform: { "^.+\\.[jt]sx?$": ["babel-jest", { presets: ["babel-preset-expo"] }] },
  transformIgnorePatterns: ["node_modules/(?!expo/virtual/)"],
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  setupFiles: ["<rootDir>/jest.setup.ts"],
};
