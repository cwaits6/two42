// The words of the notices that tell a host about answers to their event: the
// push and email for each answer, and the push and email for a day of them.
// Plain text: email-html.ts escapes it.

/** An answer as the notices say it. none is no answer, or one that was cleared. */
export type AnswerState = "none" | "yes" | "maybe" | "no" | "waiting";

export interface AnswerPerson {
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
}

/** As displayName() in lib/names.ts, with this notice's own words for someone with no name saved. */
export function answerName(person: AnswerPerson | undefined): string {
  const first = person?.preferred_name?.trim() || person?.first_name?.trim() || "";
  const name = [first, person?.last_name?.trim()].filter(Boolean).join(" ");
  if (!name) return "Someone";
  const suffix = person?.suffix?.trim();
  return suffix ? `${name} ${suffix}` : name;
}

function whoLine(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "Someone";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} others`;
}

/** The one line of a notice for each answer. `when` is the date's label, null for every date. */
export function answerLine(names: readonly string[], state: AnswerState, when: string | null): string {
  const who = whoLine(names);
  const many = names.length > 1;
  const are = many ? "are" : "is";
  const answers = many ? "answers" : "answer";
  if (when === null) {
    if (state === "no") return `${who} can't go to any date.`;
    if (state === "none") return `${who} cleared their ${answers} for every date.`;
    return `${who} ${are} going to every date.`;
  }
  switch (state) {
    case "yes":
      return `${who} ${are} going on ${when}.`;
    case "maybe":
      return `${who} might go on ${when}.`;
    case "no":
      return `${who} can't go on ${when}.`;
    case "waiting":
      return `${who} joined the waiting list for ${when}.`;
    case "none":
      return `${who} cleared their ${answers} for ${when}.`;
  }
}

export function answerSubject(title: string, people: number): string {
  return people === 1 ? `New answer to ${title}` : `New answers to ${title}`;
}

const COUNTED: readonly [AnswerState, string][] = [
  ["yes", "going"],
  ["maybe", "maybe"],
  ["no", "can't go"],
  ["waiting", "on the waiting list"],
  ["none", "cleared"],
];

/** "3 new answers: 2 going, 1 can't go". */
export function summaryCounts(states: readonly AnswerState[]): string {
  const parts = COUNTED.flatMap(([state, words]) => {
    const n = states.filter((s) => s === state).length;
    return n > 0 ? [`${n} ${words}`] : [];
  });
  return `${states.length} new ${states.length === 1 ? "answer" : "answers"}: ${parts.join(", ")}`;
}

export const SUMMARY_TITLE = "New answers to your events";

/** The text of a push about more than one event, which names one of them. */
export function summaryOthers(title: string, others: number): string {
  return `${title} and ${others} other ${others === 1 ? "event" : "events"}`;
}

const ROW_ANSWER: Record<AnswerState, string> = {
  yes: "Going",
  maybe: "Maybe",
  no: "Can't go",
  waiting: "Waiting list",
  none: "No reply",
};

/** "Ava Stone: Can't go (was Going)"; `was` is null for a new answer. */
export function summaryRow(name: string, state: AnswerState, was: AnswerState | null): string {
  return `${name}: ${ROW_ANSWER[state]}${was ? ` (was ${ROW_ANSWER[was]})` : ""}`;
}

/** One row of event_answer_totals(). */
export interface AnswerTotals {
  going: number;
  maybe: number;
  cant_go: number;
  no_reply: number;
  /** Null when the event asks for no head counts. */
  adults: number | null;
  kids: number | null;
}

const some = (n: number | null, words: string) => (n ? [`${n} ${words}`] : []);

/** "2 going · 1 maybe"; null when every part is zero. `on` is the date's label under answers for every date. */
export function totalsLine(totals: AnswerTotals, on: string | null): string | null {
  const parts = [
    ...some(totals.going, "going"),
    ...some(totals.maybe, "maybe"),
    ...some(totals.cant_go, "can't go"),
    ...some(totals.no_reply, "no reply yet"),
  ];
  return parts.length > 0 ? `${on ? `On ${on}: ` : ""}${parts.join(" · ")}` : null;
}

/** "5 adults · 1 kid"; null when the event asks for none, or there are none. */
export function headCountLine(totals: AnswerTotals): string | null {
  const parts = [
    ...some(totals.adults, totals.adults === 1 ? "adult" : "adults"),
    ...some(totals.kids, totals.kids === 1 ? "kid" : "kids"),
  ];
  return parts.length > 0 ? parts.join(" · ") : null;
}
