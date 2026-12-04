import type { SessionState } from "@/auth/session";
import type { ActiveGroupStore } from "@/groups/activeGroup";
import type { Store } from "@/shared/store";

/**
 * Forgets the chosen group and the All groups choice when the phone stops being
 * signed in as the member who made them: on sign-out, when a session ends on its
 * own, and when an auth link signs in another account. Returns the unsubscribe.
 */
export function forgetOnSignOut(
  session: Pick<Store<SessionState>, "get" | "subscribe">,
  activeGroup: Pick<ActiveGroupStore, "clear">,
): () => void {
  // Undefined until the saved session is read; null while signed out.
  let memberId: string | null | undefined;
  return session.subscribe(() => {
    const state = session.get();
    if (state.status === "loading") return;
    const nextId = state.status === "signedIn" ? state.userId : null;
    // The store reports every token refresh and repeats signed out; only a change of member counts.
    if (nextId === memberId) return;
    const forget = nextId === null || typeof memberId === "string";
    memberId = nextId;
    if (forget) void activeGroup.clear();
  });
}
