// Copied from lib/auth/signOutOtherSessions.ts in the web app; keep the two in step.
/**
 * How long a password change waits for the other devices to be signed out.
 * The auth client puts no deadline on that request, and the password is
 * already changed, so a stalled request must not hold the form.
 */
export const SIGN_OUT_OTHERS_WAIT_MS = 8_000;

type SessionAuth = { signOut(options: { scope: "others" }): Promise<{ error: unknown }> };

/** Signs out every other session; answers an error on failure, a throw or the deadline. */
export async function signOutOtherSessions(
  auth: SessionAuth,
  waitMs: number = SIGN_OUT_OTHERS_WAIT_MS,
): Promise<{ error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<{ error: unknown }>((resolve) => {
    timer = setTimeout(() => resolve({ error: new Error("Signing out other sessions timed out") }), waitMs);
  });
  // Caught here so a rejection after the deadline is not left unhandled.
  const attempt = auth.signOut({ scope: "others" }).catch((thrown: unknown) => ({ error: thrown }));
  try {
    return await Promise.race([attempt, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
