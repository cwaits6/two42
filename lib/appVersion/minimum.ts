import minimum from "./minimum.json";

export type AppPlatform = "ios" | "android";

const VERSION = /^\d+\.\d+\.\d+$/;

// What a platform falls back to when its value is malformed: no minimum, so
// a bad edit can never lock every installed app out.
const NO_MINIMUM = "0.0.0";

function read(value: unknown): string {
  return typeof value === "string" && VERSION.test(value) ? value : NO_MINIMUM;
}

/**
 * The oldest phone app version each platform still supports. An app below
 * its platform's value shows only the update screen. Raised only by the
 * release that removes something an older app uses
 * (docs/contributing/database-changes.md).
 */
export function minimumAppVersions(source: unknown = minimum): Record<AppPlatform, string> {
  const values = source && typeof source === "object" ? (source as Record<string, unknown>) : {};
  return { ios: read(values.ios), android: read(values.android) };
}
