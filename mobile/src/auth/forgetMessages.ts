import type { SessionState } from "@/auth/session";
import type { Store } from "@/shared/store";

/**
 * Deletes the messages and keys this phone holds for a member when it stops
 * being signed in as them: on sign-out, when a session ends on its own, when
 * the account is deleted, and when an auth link signs in another account.
 * Returns the unsubscribe.
 */
export function forgetMessagesOnSignOut(
  session: Pick<Store<SessionState>, "get" | "subscribe">,
  forget: (profileId: string) => Promise<void>,
): () => void {
  let memberId: string | null = null;
  return session.subscribe(() => {
    const state = session.get();
    if (state.status === "loading") return;
    const nextId = state.status === "signedIn" ? state.userId : null;
    if (nextId === memberId) return;
    const left = memberId;
    memberId = nextId;
    if (left) void forget(left).catch(() => undefined);
  });
}
