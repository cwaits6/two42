import { API_URL, APP_SCHEME } from "@/config";
import { logWarn } from "@/log";
import { session } from "@/services";
import { isMemberPath, linkTarget } from "@/shared/links";
import { openWeb } from "@/shared/openWeb";
import { pendingLinks } from "@/shared/pendingLinks";

/**
 * Every link the system opens the app with passes through here first: a
 * two42 link opens its screen, and a page the app has no screen for opens on
 * the web instead of a missing screen.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const target = linkTarget(path, API_URL, [APP_SCHEME]);
    if (target.kind === "pass") return path;
    if (target.kind === "web") {
      // The in-app browser can't open before the app has drawn, so a launch link waits for the root layout.
      if (initial) pendingLinks.holdWeb(target.path);
      else void openWeb(target.path);
      return initial ? "/" : null;
    }
    // Signed out or in first-time setup, the member screens give way; the link opens once the member is through.
    if (isMemberPath(target.path) && (session.get().status !== "signedIn" || !pendingLinks.memberReady())) {
      pendingLinks.holdMember(target.path);
    }
    return target.path;
  } catch (error) {
    logWarn("Opened link could not be read", error, { route: "/native-intent" });
    return initial ? "/" : null;
  }
}
