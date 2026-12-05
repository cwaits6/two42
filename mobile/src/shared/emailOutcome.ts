// Copied from lib/supperClub/emailOutcome.ts in the web app; keep the two in step.
// Holds only the members the app uses.

export interface EmailOutcome {
  sent: number;
  capped: boolean;
  /** True when someone who should have had an email did not. */
  unsent: boolean;
  /** True when the save changed nothing, so no one was emailed or asked again. */
  unchanged?: boolean;
}

export interface Notice {
  kind: "success" | "warning";
  text: string;
}

function unsentCount(outcome: EmailOutcome): string {
  return outcome.sent === 0 ? "No emails went out." : "Some emails didn't go out.";
}

/** After a supper or a rotation date moved. */
export function movedNotice(saved: string, outcome: EmailOutcome | null): Notice {
  if (outcome?.unchanged) return { kind: "success", text: "It already starts then. Nothing changed and no emails went out." };
  if (!outcome || !outcome.unsent) return { kind: "success", text: saved };
  if (outcome.capped) {
    return { kind: "warning", text: `${saved} Today's email limit was reached, so no emails went out. Let the table know the new date.` };
  }
  return { kind: "warning", text: `${saved} ${unsentCount(outcome)} Let the table know the new date.` };
}
