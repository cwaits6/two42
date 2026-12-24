import { displayName, hasName, type NameParts } from "@/lib/names";
import { dayKey, formatInZone } from "@/lib/time/zone";

// The words of a notice that an event changed, was cancelled or is back on, as
// event_notice_outbox() describes it. Plain text: email-html.ts escapes it.

export type NoticeAction = "change" | "cancel" | "restore" | "delete";

/** One reader's date. With no `starts` they have no date to come; `was_starts` is then the one they had. */
export interface ReaderFacts {
  starts?: string;
  ends?: string;
  place?: string;
  was_starts?: string;
  was_ends?: string;
  was_place?: string;
  /** What the notice opens; absent after a delete. */
  event_id?: string;
  occurrence?: string;
  /** Whether answers can still be changed for the date. */
  asks?: boolean;
}

export interface AboutPerson {
  name: string | null;
  is_waiting: boolean;
}

export interface NoticeReader {
  profile_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
  push_on: boolean;
  email_on: boolean;
  /** The reader answered too, not only people of their household without an account. */
  is_own: boolean;
  is_waiting: boolean;
  about: AboutPerson[];
  facts: ReaderFacts;
}

export interface Notice {
  action: NoticeAction;
  /** An event with one date, one date of a repeating event, or every date. */
  scope: "event" | "date" | "series";
  group_id: string;
  note: string | null;
  facts: { title: string; moved: boolean; place?: string; was_place?: string };
  timezone: string;
  author: NameParts | null;
  readers: NoticeReader[];
}

// A phone shows a few lines; the note takes what is left of them.
const PUSH_BODY_MAX = 300;
const PUSH_NOTE_MIN = 24;
const PUSH_PLACE_MAX = 80;

const dateOf = (iso: string, zone: string) => formatInZone(iso, zone, { weekday: "long", month: "long", day: "numeric" });

/** "7 PM", or "6:30 PM" off the hour. */
export const shortTime = (iso: string, zone: string): string =>
  formatInZone(iso, zone, { hour: "numeric", minute: "2-digit" }).replace(":00", "");

const dateAndTime = (iso: string, zone: string) => `${dateOf(iso, zone)} at ${shortTime(iso, zone)}`;

const sameInstant = (a?: string, b?: string) => (a && b ? Date.parse(a) === Date.parse(b) : !a && !b);

/** Up to `max` characters, cut at a word where one ends near enough. */
export function cutAtWord(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

/** Sentences one after another, each ended before the next begins. */
const sentences = (parts: (string | null)[]) =>
  parts.filter((part): part is string => !!part).reduce((said, part) => (said ? `${said}${/[.!?…]$/.test(said) ? "" : "."} ${part}` : part), "");

/** Everyone's first name, or null when there is nobody or someone has none. */
function names(about: readonly AboutPerson[]): string[] | null {
  const known = about.flatMap((person) => person.name?.trim() || []);
  return known.length > 0 && known.length === about.length ? known : null;
}

/** Whom a notice is for, when it is about someone without an account. */
export function forLine(reader: Pick<NoticeReader, "is_own" | "about">): string | null {
  if (reader.about.length === 0) return null;
  const known = names(reader.about);
  if (!known) return `This is for ${reader.is_own ? "you and " : ""}someone in your household.`;
  const all = reader.is_own ? ["you", ...known] : known;
  return `This is for ${all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`}.`;
}

/** What changed for one reader; the parts in order, the date only once. */
function changeText(notice: Notice, { facts }: NoticeReader): string {
  const zone = notice.timezone;
  const short = (place: string) => cutAtWord(place, PUSH_PLACE_MAX);
  const series = notice.scope === "series";
  const place = facts.starts ? facts.place : notice.facts.place;
  const wasPlace = facts.starts ? facts.was_place : notice.facts.was_place;
  const placeText =
    place === wasPlace ? null : !place ? `No longer at ${short(wasPlace!)}` : wasPlace ? `Now at ${short(place)} (was ${short(wasPlace)})` : `Now at ${short(place)}`;

  if (series && (notice.facts.moved || !facts.starts)) {
    const next =
      facts.starts && facts.was_starts
        ? `Your next one is ${dateAndTime(facts.starts, zone)} (was ${dateAndTime(facts.was_starts, zone)})`
        : null;
    return sentences(["Every date moves.", next, placeText]);
  }
  if (!facts.starts) return placeText ?? "";
  const { starts, ends, was_starts: wasStarts, was_ends: wasEnds } = facts;
  const startChanged = !!wasStarts && !sameInstant(starts, wasStarts);
  if (startChanged && dayKey(starts, zone) !== dayKey(wasStarts, zone)) {
    return sentences([`Now ${dateAndTime(starts, zone)} (was ${dateAndTime(wasStarts, zone)})`, placeText]);
  }
  const timeText = startChanged
    ? `Now ${shortTime(starts, zone)} (was ${shortTime(wasStarts, zone)})`
    : sameInstant(ends, wasEnds)
      ? null
      : !ends
        ? `No end time now (was ${shortTime(wasEnds!, zone)})`
        : wasEnds
          ? `Now ends at ${shortTime(ends, zone)} (was ${shortTime(wasEnds, zone)})`
          : `Now ends at ${shortTime(ends, zone)}`;
  return `${series ? "Every date" : dateOf(starts, zone)}: ${sentences([timeText, placeText])}`;
}

function factText(notice: Notice, reader: NoticeReader): string {
  const { starts } = reader.facts;
  if (notice.action === "change") return changeText(notice, reader);
  if (notice.scope === "series") {
    if (notice.action !== "restore") return "Every date still to come is cancelled.";
    return starts ? `Your next one is ${dateAndTime(starts, notice.timezone)}.` : "";
  }
  return starts ? dateAndTime(starts, notice.timezone) : "";
}

const STATE = { change: "has changed", cancel: "is cancelled", delete: "is cancelled", restore: "is back on" } as const;

/** The title and body of one reader's push: what changed first, the start of the note last. */
export function noticePush(notice: Notice, reader: NoticeReader): { title: string; body: string } {
  const facts = sentences([factText(notice, reader), forLine(reader)]);
  const from = hasName(notice.author) ? displayName(notice.author) : "A host";
  const note = notice.note?.replace(/\s+/g, " ").trim();
  const room = PUSH_BODY_MAX - [...facts].length - [...from].length - 4;
  return {
    title: `${notice.facts.title} ${STATE[notice.action]}`,
    body: note && room >= PUSH_NOTE_MIN ? sentences([facts, `${from}: ${cutAtWord(note, room)}`]) : facts,
  };
}

const HEADINGS = {
  event: { change: "This event has changed", cancel: "This event is cancelled", restore: "This event is back on" },
  date: { change: "This date has changed", cancel: "This date is cancelled", restore: "This date is back on" },
  series: { change: "Every date has changed", cancel: "Every date is cancelled", restore: "This event is back on" },
} as const;
const SUBJECTS = { change: "Changed", cancel: "Cancelled", restore: "Back on" } as const;

/** A fact with the value it had, when that changed. */
export interface NoticeFact {
  label: "When" | "Where";
  value: string;
  was: string | null;
}

export interface NoticeEmailText {
  subject: string;
  heading: string;
  forLine: string | null;
  title: string;
  /** Stands above the facts when they are those of the reader's next date. */
  lead: string | null;
  facts: NoticeFact[];
  note: { from: string; text: string } | null;
  waiting: string[];
  closing: string | null;
}

function whenFact({ starts, ends, was_starts: wasStarts, was_ends: wasEnds }: ReaderFacts, action: NoticeAction, zone: string): NoticeFact[] {
  if (!starts) return [];
  const only = { label: "When" as const, value: dateAndTime(starts, zone), was: null };
  if (action !== "change" || !wasStarts) return [only];
  const lasts = (from: string, to?: string) => (to ? Date.parse(to) - Date.parse(from) : null);
  // A new start of the same length says it all; a new length shows both times whole.
  if (lasts(starts, ends) === lasts(wasStarts, wasEnds)) {
    return [{ ...only, was: sameInstant(starts, wasStarts) ? null : dateAndTime(wasStarts, zone) }];
  }
  const range = (from: string, to?: string) => (to ? `${dateAndTime(from, zone)} to ${shortTime(to, zone)}` : `${dateAndTime(from, zone)}, no end time`);
  return [{ label: "When", value: range(starts, ends), was: range(wasStarts, wasEnds) }];
}

function whereFact(notice: Notice, { facts }: NoticeReader): NoticeFact[] {
  const place = facts.starts ? facts.place : notice.facts.place;
  const was = facts.starts ? facts.was_place : notice.facts.was_place;
  const changed = notice.action === "change" && place !== was;
  if (changed) return [{ label: "Where", value: place ?? "No location now", was: was ?? null }];
  return place && facts.starts ? [{ label: "Where", value: place, was: null }] : [];
}

function closing(reader: NoticeReader): string {
  const { about, is_own: isOwn } = reader;
  if (about.length === 0) return "If you can't come, change your answer.";
  const only = !isOwn && about.length === 1 ? about[0].name?.trim() : null;
  return only ? `If ${only} can't come, change their answer.` : "If someone can't come, change their answer.";
}

/** What one reader's email says. */
export function noticeEmailText(notice: Notice, reader: NoticeReader): NoticeEmailText {
  const { facts } = reader;
  const action = notice.action === "delete" ? "cancel" : notice.action;
  const series = notice.scope === "series";
  const { title } = notice.facts;
  const day = facts.was_starts ?? facts.starts;
  const asks = action !== "cancel" && !!facts.starts && !!facts.asks;
  return {
    subject: `${SUBJECTS[action]}: ${title}${series || !day ? "" : ` on ${dateOf(day, notice.timezone)}`}`,
    heading: HEADINGS[notice.scope][action],
    forLine: forLine(reader),
    title,
    lead: !series || !facts.starts ? null : action === "cancel" ? "Your next date was:" : "Your next date:",
    facts: [...whenFact(facts, notice.action, notice.timezone), ...whereFact(notice, reader)],
    note: notice.note ? { from: `Note from ${hasName(notice.author) ? displayName(notice.author) : "a host"}:`, text: notice.note } : null,
    waiting: asks
      ? [
          ...(reader.is_waiting ? ["You're still on the waiting list."] : []),
          ...reader.about
            .filter((person) => person.is_waiting)
            .map((person) => `${person.name?.trim() || "Someone in your household"} is still on the waiting list.`),
        ]
      : [],
    closing: asks ? closing(reader) : null,
  };
}
