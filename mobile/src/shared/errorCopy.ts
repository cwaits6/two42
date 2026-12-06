// Copied from lib/errorCopy.ts in the web app; keep the two in step.
export const NETWORK_ERROR = "Couldn't reach the server. Check your connection and try again.";

const NEXT_STEP: Partial<Record<number, string>> = {
  401: "Sign in again, then try again.",
  403: "You don't have permission to do that.",
  429: "Wait a minute, then try again.",
};

/**
 * `action` is the verb and thing, e.g. "save the fund". `failure` is the
 * response status, or "network" when the request never got an answer.
 * `known` gives a whole sentence for a status the caller's route uses with a
 * meaning of its own (a 409 that means someone else got there first).
 */
export function failureMessage(
  action: string,
  failure?: number | "network",
  known?: Partial<Record<number, string>>
): string {
  if (failure === "network") return `Couldn't ${action}. Check your connection and try again.`;
  const exact = failure === undefined ? undefined : known?.[failure];
  if (exact) return exact;
  const next = (failure !== undefined && NEXT_STEP[failure]) || "Try again.";
  return `Couldn't ${action}. ${next}`;
}
