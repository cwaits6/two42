export const siteConfig = {
  name: process.env.NEXT_PUBLIC_APP_NAME || "two42",
  description:
    process.env.NEXT_PUBLIC_APP_DESCRIPTION ||
    "Software for a church's groups: one shared calendar, serving schedule, directory, announcements and prayer requests, with one sign-in for every member.",
  url: process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000",
  // A second host that serves only the public pages and sends every other
  // path to `url`. Unset, `url` serves everything.
  landingUrl: process.env.NEXT_PUBLIC_LANDING_URL || "",
  staging: process.env.NEXT_PUBLIC_STAGING === "1",
  // Server components format dates in this zone; the server itself runs in UTC.
  timeZone: process.env.NEXT_PUBLIC_TIME_ZONE || "America/New_York",
  email: {
    from:
      process.env.NEXT_PUBLIC_EMAIL_FROM ||
      "two42 <noreply@two42.io>",
  },
  colors: {
    primary: process.env.NEXT_PUBLIC_COLOR_PRIMARY || "#B85C38",
    primaryLight: process.env.NEXT_PUBLIC_COLOR_PRIMARY_LIGHT || "#C97A54",
    accent: process.env.NEXT_PUBLIC_COLOR_ACCENT || "#E8A33D",
    warm: process.env.NEXT_PUBLIC_COLOR_WARM || "#F3E7D9",
    backgroundLight: process.env.NEXT_PUBLIC_COLOR_BG_LIGHT || "#FAEBC2",
    backgroundMuted: process.env.NEXT_PUBLIC_COLOR_BG_MUTED || "#E8DECF",
  },
};

export const DEFAULT_SUPPORT_EMAIL = "hello@two42.io";

// The address goes into mailto: links, so anything but a bare address (a
// display name, a ?subject=, a second recipient) is refused, not cleaned up.
const PLAIN_ADDRESS = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

/**
 * Where the Help and Contact links send mail: SUPPORT_EMAIL when it is a plain
 * address, else the default. Read per call and on the server only, so a
 * deployment picks up a change without a new build.
 */
export function supportEmail(env: Record<string, string | undefined> = process.env): string {
  const value = env.SUPPORT_EMAIL?.trim();
  return value && value.length <= 254 && PLAIN_ADDRESS.test(value) ? value : DEFAULT_SUPPORT_EMAIL;
}
