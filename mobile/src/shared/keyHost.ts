import { API_URL } from "@/config";

/** The web app's host: passkeys belong to it, and AutoFill offers a key saved by an earlier version there. */
export function keyHost(url: string = API_URL): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.hostname : null;
  } catch {
    return null;
  }
}
