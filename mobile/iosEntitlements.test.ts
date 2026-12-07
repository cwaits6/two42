import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const SNAPSHOT = path.join(__dirname, "ios-entitlements.json");

const STEPS = [
  "The iPhone app's iOS entitlements changed. A TestFlight build fails to sign until Apple and EAS know about it:",
  "  1. Turn the capability on for app.two42.mobile at https://developer.apple.com (Certificates, Identifiers & Profiles > Identifiers) and save it.",
  "  2. Delete and regenerate the App Store provisioning profile with `npx eas-cli credentials -p ios`. This does not turn the capability on by itself; step 1 must come first.",
  "  3. Then update mobile/ios-entitlements.json to match the resolved entitlements below.",
  "Only a changed Associated Domains entry needs just step 3. A new identifier in any other entitlement, such as an App Group or iCloud container, is registered with Apple and needs all three steps.",
].join("\n");

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** Runs `expo config --type introspect` as the production EAS build would, so config plugins add their entitlements. */
function introspectedEntitlements(): unknown {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ["EXPO_PUBLIC_DEMO_MODE", "EXPO_PUBLIC_APP_VARIANT", "EAS_BUILD", "EAS_BUILD_PROFILE"]) delete env[name];
  // The production value from EAS; associatedDomains() drops the entitlement without it.
  env.EXPO_PUBLIC_API_URL = "https://app.two42.io";
  env.EXPO_NO_DOTENV = "1";
  env.EXPO_OFFLINE = "1";
  const out = execFileSync(
    process.execPath,
    [require.resolve("expo/bin/cli"), "config", "--type", "introspect", "--json"],
    { cwd: __dirname, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const config = JSON.parse(out) as { ios?: { entitlements?: unknown } };
  return sortKeys(config.ios?.entitlements ?? {});
}

describe("iOS entitlements", () => {
  const committed = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as unknown;

  it("match the committed capabilities file", () => {
    const resolved = introspectedEntitlements();
    const expected = JSON.stringify(sortKeys(committed), null, 2);
    const actual = JSON.stringify(resolved, null, 2);
    if (actual !== expected) {
      throw new Error(`${STEPS}\n\nCommitted (mobile/ios-entitlements.json):\n${expected}\n\nResolved by the app config:\n${actual}`);
    }
  }, 60_000);

  it("keep the committed file's keys sorted", () => {
    expect(JSON.stringify(committed)).toBe(JSON.stringify(sortKeys(committed)));
  });
});
