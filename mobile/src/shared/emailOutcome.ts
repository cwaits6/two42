// Copied from lib/supperClub/emailOutcome.ts in the web app; keep the two in step.
// Holds only the members the app uses.

export interface EmailOutcome {
  sent: number;
  /** Kept to send once the daily email limit resets; absent when none were. */
  queued?: number;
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

function people(n: number): string {
  return `${n} ${n === 1 ? "person was" : "people were"}`;
}

/** The sentence for emails kept until the limit resets, or "" when there are none. */
function queuedText(outcome: EmailOutcome | null): string {
  const n = outcome?.queued ?? 0;
  if (n === 0) return "";
  return ` ${n} ${n === 1 ? "email goes" : "emails go"} out when the daily email limit resets.`;
}

function unsentCount(outcome: EmailOutcome): string {
  return outcome.sent === 0 ? "No emails went out." : "Some emails didn't go out.";
}

/** After a supper or a rotation date moved. */
export function movedNotice(saved: string, outcome: EmailOutcome | null): Notice {
  if (outcome?.unchanged) return { kind: "success", text: "It already starts then. Nothing changed and no emails went out." };
  if (!outcome || !outcome.unsent) return { kind: "success", text: `${saved}${queuedText(outcome)}` };
  if (outcome.capped) {
    return { kind: "warning", text: `${saved} Today's email limit was reached, so no emails went out. Let the table know the new date.` };
  }
  return { kind: "warning", text: `${saved} ${unsentCount(outcome)} Let the table know the new date.${queuedText(outcome)}` };
}

/** After tables were published. */
export function publishedNotice(outcome: EmailOutcome & { changed: number }): Notice {
  if (outcome.capped) {
    return { kind: "warning", text: "Tables published. Today's email limit was reached, so no emails went out." };
  }
  if (outcome.unsent) {
    return { kind: "warning", text: `Tables published. ${unsentCount(outcome)} Let the people at the tables know.` };
  }
  if (outcome.changed === 0) return { kind: "success", text: "Tables published. No one's table changed." };
  if (outcome.sent === 0) return { kind: "success", text: "Tables published." };
  return { kind: "success", text: `Tables published. ${people(outcome.sent)} emailed.` };
}

/** After a rotation date and its suppers were deleted. */
export function deletedNotice(outcome: EmailOutcome | null): Notice {
  const saved = "Date deleted.";
  if (!outcome || !outcome.unsent) return { kind: "success", text: saved };
  if (outcome.capped) {
    return { kind: "warning", text: `${saved} Today's email limit was reached, so no emails went out. Let the tables know their supper is off.` };
  }
  return { kind: "warning", text: `${saved} ${unsentCount(outcome)} Let the tables know their supper is off.` };
}
