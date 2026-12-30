import type { SessionState } from "@/auth/session";
import type { Store } from "@/shared/store";

/** Whether the app is in front, and a word when that changes. */
type Foreground = { listen(onChange: (active: boolean) => void): () => void };

/**
 * Runs `sweep` on launch, on each change of session and each time the app comes to the front. It locks or
 * deletes the messages of anyone whose sign-in ended, however it ended, and works out who that is itself:
 * the store also says signed out for someone offline whose session the phone still holds. Returns the stop.
 */
export function sweepMessages(
  session: Pick<Store<SessionState>, "get" | "subscribe">,
  foreground: Foreground,
  sweep: () => Promise<void>,
): () => void {
  const run = () => {
    // `sweep` logs its own failures, and the next one tries again.
    if (session.get().status !== "loading") void sweep().catch(() => undefined);
  };
  const stops = [session.subscribe(run), foreground.listen((active) => active && run())];
  run();
  return () => stops.forEach((stop) => stop());
}
