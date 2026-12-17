import { Platform } from "react-native";

import { API_URL, DEMO_MODE } from "@/config";
import { logWarn } from "@/log";

const TIMEOUT_MS = 5000;
const ROUTE = "/update";

// The demo build has no server to ask. Only its test-only screen sets this.
let demoMinimum: string | null = null;

export function setDemoMinimum(version: string | null): void {
  demoMinimum = version;
}

/**
 * The oldest version of this platform's app the server still supports, or
 * null when it can't be read. Sent with no session, so it answers before
 * sign-in and for someone signed out. Never throws: every failure is null,
 * and the caller treats null as "supported".
 */
export async function readMinimum(): Promise<string | null> {
  if (DEMO_MODE) return demoMinimum;
  if (!API_URL) return null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${API_URL}/api/app-version`, {
      signal: abort.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      logWarn("Minimum app version could not be read", { status: response.status }, { route: ROUTE, step: "response" });
      return null;
    }
    const body: unknown = await response.json();
    const minimum = body && typeof body === "object" ? (body as { minimum?: unknown }).minimum : undefined;
    const value = minimum && typeof minimum === "object" ? (minimum as Record<string, unknown>)[Platform.OS] : undefined;
    if (typeof value !== "string") {
      logWarn("Minimum app version could not be read", undefined, { route: ROUTE, step: "shape" });
      return null;
    }
    return value;
  } catch (error) {
    logWarn("Minimum app version could not be read", error, { route: ROUTE, step: "request" });
    return null;
  } finally {
    clearTimeout(timer);
  }
}
