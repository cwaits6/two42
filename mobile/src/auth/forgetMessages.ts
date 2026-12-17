import type { SessionState } from "@/auth/session";
import type { Store } from "@/shared/store";

/**
 * Deletes the messages and keys this phone holds for a member when it stops
 * being signed in as them: on sign-out, when a session ends on its own, when
 * the account is deleted, and when an auth link signs in another account.
 * A deletion that fails is tried again on the next change of session, until
 * it succeeds. Returns the unsubscribe.
 */
export function forgetMessagesOnSignOut(
  session: Pick<Store<SessionState>, "get" | "subscribe">,
  forget: (profileId: string) => Promise<void>,
): () => void {
  let memberId: string | null = null;
  const pending = new Set<string>();
  const running = new Set<string>();

  function attempt(profileId: string): void {
    if (running.has(profileId)) return;
    running.add(profileId);
    void forget(profileId).then(
      () => pending.delete(profileId),
      // `forget` logs its own failure; the member stays pending for the next try.
      () => undefined,
    ).finally(() => running.delete(profileId));
  }

  return session.subscribe(() => {
    const state = session.get();
    if (state.status === "loading") return;
    const nextId = state.status === "signedIn" ? state.userId : null;
    if (nextId !== memberId) {
      if (memberId) pending.add(memberId);
      memberId = nextId;
    }
    // Someone signing back in keeps what is theirs.
    if (nextId) pending.delete(nextId);
    for (const profileId of pending) attempt(profileId);
  });
}
