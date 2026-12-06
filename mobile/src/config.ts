// Expo inlines EXPO_PUBLIC_ variables at bundle time, and only when they are
// read as literal property accesses, so each one is spelled out here.
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
/** The web app's origin, for API calls and for the pages that stay on the web. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
export const DEMO_MODE = process.env.EXPO_PUBLIC_DEMO_MODE === "1";

/** Matches the scheme app.config.ts gives each variant. */
export const APP_SCHEME = process.env.EXPO_PUBLIC_APP_VARIANT === "development" ? "two42-dev" : "two42";
/** Where the password reset and email change emails send the member back to. Each scheme must be on Supabase's redirect allow list. */
export const RESET_REDIRECT = `${APP_SCHEME}://auth/callback`;

export function webUrl(path: string): string {
  return `${API_URL}${path}`;
}
