// Copied from supabase/functions/_shared/event-reply-link.ts in the web app; keep the two in step.
// The two things an emailed link can ask the event page for: one answer for
// the person who opens it, or people of their household to answer for. A link
// says nothing about who opens it, so the page saves only for whoever is
// signed in. The web app imports this file and the phone app keeps a checked
// copy, so it must stay free of imports.

export type LinkAnswer = "yes" | "maybe" | "no";

export const REPLY_PARAM = "reply";
export const FOR_PARAM = "for";

const ANSWERS: readonly string[] = ["yes", "maybe", "no"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** More people than a household has, so a made-up link stays small. */
const MOST_PEOPLE = 30;

function withParam(url: string, name: string, value: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}${name}=${value}`;
}

export function answerLink(url: string, answer: LinkAnswer): string {
  return withParam(url, REPLY_PARAM, answer);
}

export function answerForLink(url: string, profileIds: readonly string[]): string {
  return withParam(url, FOR_PARAM, profileIds.join(","));
}

/** The answer a link asks for; null for none, or for anything else in its place. */
export function linkAnswer(value: string | string[] | null | undefined): LinkAnswer | null {
  return typeof value === "string" && ANSWERS.includes(value) ? (value as LinkAnswer) : null;
}

/** The people a link asks to answer for, each once. The page still keeps only those in the reader's household. */
export function linkPeople(value: string | string[] | null | undefined): string[] {
  if (typeof value !== "string") return [];
  const ids = value.split(",").filter((id) => UUID.test(id)).map((id) => id.toLowerCase());
  return [...new Set(ids)].slice(0, MOST_PEOPLE);
}
