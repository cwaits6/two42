// The words of the request to answer, and of what a household is told about
// someone without an account who has not answered. Plain text: email-html.ts
// escapes it.

import { answerForLink } from "./event-reply-link.ts";

/** A person without an account who has not answered; no name when none is on record. */
export interface SilentPerson {
  id: string;
  name: string | null;
}

/** Everyone's name, or null when there is nobody or someone has none. */
function names(about: readonly SilentPerson[]): string[] | null {
  const known = about.flatMap((person) => person.name?.trim() || []);
  return known.length > 0 && known.length === about.length ? known : null;
}

/** "Sam hasn't answered", "Sam, Sue and Al haven't answered". */
function haveNotAnswered(about: readonly SilentPerson[], unnamed: string): string {
  const known = names(about);
  if (!known) return `${unnamed} hasn't answered`;
  if (known.length === 1) return `${known[0]} hasn't answered`;
  return `${known.slice(0, -1).join(", ")} and ${known[known.length - 1]} haven't answered`;
}

/** The line added to a message the reader gets anyway. */
export function householdLine(about: readonly SilentPerson[]): string {
  return `${haveNotAnswered(about, "Someone in your household")} yet.`;
}

/** The same people inside a sentence that goes on to name the event. */
export function householdClause(about: readonly SilentPerson[]): string {
  return haveNotAnswered(about, "someone in your household");
}

function onlyName(about: readonly SilentPerson[]): string | null {
  const known = names(about);
  return known?.length === 1 ? known[0] : null;
}

export function householdHeading(about: readonly SilentPerson[]): string {
  const name = onlyName(about);
  return name ? `Is ${name} going?` : "Who's going?";
}

export interface HouseholdNote {
  line: string;
  linkLabel: string;
  url: string;
}

/** The line and link an email carries about the household; null when it names nobody. */
export function householdNote(about: readonly SilentPerson[], eventUrl: string): HouseholdNote | null {
  if (about.length === 0) return null;
  const name = onlyName(about);
  return {
    line: householdLine(about),
    linkLabel: name ? `Answer for ${name}` : "Answer for your household",
    url: answerForLink(eventUrl, about.map((person) => person.id)),
  };
}

/** The text of one push. `replyBy` is the reply-by date's label, when there is one. */
export function noticePushBody(notice: {
  message: "reminder" | "request" | "household";
  when: string;
  place: string | null;
  replyBy: string | null;
  about: readonly SilentPerson[];
}): string {
  const { message, when, place, replyBy, about } = notice;
  if (message === "household") return `${householdLine(about)} ${when}`;
  const facts = place ? `${when} · ${place}` : when;
  const own = message === "reminder"
    ? facts
    : `Are you going? ${replyBy ? `Reply by ${replyBy}` : facts}`;
  return about.length > 0 ? `${own} · ${householdLine(about).slice(0, -1)}` : own;
}
