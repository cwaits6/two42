// The words of the invitation to a new event: its push, and what its email says
// about people of the reader's household without an account. Plain text:
// email-html.ts escapes it. Free of imports, so it is tested on its own.

/** A person without an account who is in the event's group; no name when none is on record. */
export interface InvitedToo {
  id: string;
  name: string | null;
}

/** Everyone's name, or null when there is nobody or someone has none. */
function names(about: readonly InvitedToo[]): string[] | null {
  const known = about.flatMap((person) => person.name?.trim() || []);
  return known.length > 0 && known.length === about.length ? known : null;
}

/** "Sam is invited too", "Sam, Sue and Al are invited too"; null when it names nobody. */
function invitedToo(about: readonly InvitedToo[]): string | null {
  if (about.length === 0) return null;
  const known = names(about);
  if (!known) return "Someone in your household is invited too";
  if (known.length === 1) return `${known[0]} is invited too`;
  return `${known.slice(0, -1).join(", ")} and ${known[known.length - 1]} are invited too`;
}

/** The line an email adds about the household; null when it names nobody. */
export function invitedTooLine(about: readonly InvitedToo[]): string | null {
  const line = invitedToo(about);
  return line ? `${line}.` : null;
}

/** The label of the link that opens the event with those people chosen. */
export function answerForLabel(about: readonly InvitedToo[]): string {
  const known = names(about);
  return known?.length === 1 ? `Answer for ${known[0]}` : "Answer for your household";
}

export function invitationPushTitle(title: string): string {
  return `New event: ${title}`;
}

/** The text of the push. `when` is the first date of a repeating event. */
export function invitationPushBody(invitation: {
  when: string;
  place: string | null;
  repeats: boolean;
  /** The reply-by date's label, when there is one still to come. */
  replyBy: string | null;
  about: readonly InvitedToo[];
}): string {
  const { when, place, repeats, replyBy, about } = invitation;
  const too = invitedToo(about);
  return [
    `${repeats ? "Starts " : ""}${when}`,
    ...(place ? [place] : []),
    ...(replyBy ? [`Reply by ${replyBy}`] : []),
    ...(too ? [too] : []),
  ].join(" · ");
}

const REPEATS: Record<string, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" };
const UNITS: Record<string, string> = { daily: "days", weekly: "weeks", monthly: "months", yearly: "years" };

/** How the event repeats: the form's word at 1, "Every 2 weeks" above it; null for one that does not, or a number below 1. */
export function repeatsLabel(frequency: string | null, interval: number | null): string | null {
  const every = interval ?? 1;
  if (!frequency || !(frequency in REPEATS) || every < 1) return null;
  return every === 1 ? REPEATS[frequency] : `Every ${every} ${UNITS[frequency]}`;
}
