// Copied from lib/events/answerDetails.ts in the web app; keep the two in step.
import { asksForOthers, asksWithGoing, householdEntries, type HeadCountSettings } from "./headCounts";
import type { EventQuestion } from "./questions";
import { displayName, type NameParts } from "./names";

export const NOTE_LABEL = "Note to the hosts";
export const NOTE_HELP = "Only you and the hosts see this.";
export const FOOD_LABEL = "Food needs or allergies";
export const FOOD_PREFILLED = "Filled in from Supper club. Changes here stay with this event.";
export const KEEPS_SAVED = "Leave empty to keep what is saved.";
export const OTHERS_COMING = "Others coming";
export const ANSWER_REQUIRED = "Answer every required question.";
export const OTHERS_TOO_FEW = "Choose for each of your others coming.";
export const OTHERS_TOO_MANY = "Choose for no more people than are coming.";
export const NOTES_TITLE = "Notes and answers";
export const FOOD_TITLE = "Food needs";
export const NO_FOOD_NEEDS = "No food needs yet.";
export const NO_ANSWER = "No answer";

export const NOTE_MAX = 500;
export const FOOD_MAX = 500;
export const SHORT_ANSWER_MAX = 200;

/** What an event asks each person with an answer, beside its head counts. */
export interface AnswerAsks {
  questions: readonly EventQuestion[];
  foodNeeds: boolean;
}

export const NO_ASKS: AnswerAsks = { questions: [], foodNeeds: false };

/** Whether an answer waits for Save. The note never counts: every answer can carry one. */
export const asksSomething = (settings: HeadCountSettings, asks: AnswerAsks) =>
  asks.questions.length > 0 || asks.foodNeeds || asksWithGoing(settings);

/** What the viewer has saved for the date, and the choices of their household's others coming. */
export interface SavedDetails {
  note: string;
  /** By question. */
  shortAnswers: Readonly<Record<string, string>>;
  /** Null when never saved, which is not the same as saved empty. */
  foodNeeds: string | null;
  /** The choice picked, by question. */
  choices: Readonly<Record<string, string>>;
  /** How many of the others coming have each choice. */
  others: Readonly<Record<string, number>>;
}

export const NO_DETAILS: SavedDetails = { note: "", shortAnswers: {}, foodNeeds: null, choices: {}, others: {} };

export interface PersonDetails {
  foodNeeds: string;
  choices: Readonly<Record<string, string>>;
}

export const NO_PERSON_DETAILS: PersonDetails = { foodNeeds: "", choices: {} };

/** The fields as they stand. `people` holds the viewer and anyone else filled in. */
export interface DetailsDraft {
  note: string;
  shortAnswers: Readonly<Record<string, string>>;
  people: Readonly<Record<string, PersonDetails>>;
  others: Readonly<Record<string, number>>;
}

/** The viewer's own fields as saved; food needs never saved start from `prefill`. Nobody else's are ever shown. */
export function draftOf(saved: SavedDetails, viewerId: string, prefill: string | null): DetailsDraft {
  return {
    note: saved.note,
    shortAnswers: saved.shortAnswers,
    people: { [viewerId]: { foodNeeds: saved.foodNeeds ?? prefill ?? "", choices: saved.choices } },
    others: saved.others,
  };
}

/** Whether the viewer has words saved that no answer of their own need stand beside. */
export const hasOwnWords = (saved: SavedDetails) => !!saved.note || Object.values(saved.shortAnswers).some(Boolean);

export const othersChosen = (question: EventQuestion, others: Readonly<Record<string, number>>) =>
  question.choices.reduce((sum, c) => sum + (others[c.id] ?? 0), 0);

export interface DetailsErrors {
  /** Required questions of the viewer's with no answer. */
  missing: string[];
  /** The line for each choice question whose others don't add up. */
  others: Record<string, string>;
}

export const NO_ERRORS: DetailsErrors = { missing: [], others: {} };

/**
 * What stops a Going answer from saving, as far as this form can tell: another
 * named person may already have a choice, which it never shows, so only the
 * database can refuse for them. `othersComing` is null when the form doesn't
 * ask for others.
 */
export function detailsErrors(
  draft: DetailsDraft,
  questions: readonly EventQuestion[],
  chosenIds: readonly string[],
  viewerId: string,
  othersComing: number | null,
): DetailsErrors {
  const missing = questions
    .filter((q) => q.is_required)
    .filter((q) =>
      q.kind === "short_answer"
        ? !draft.shortAnswers[q.id]?.trim()
        : chosenIds.includes(viewerId) && !draft.people[viewerId]?.choices[q.id],
    )
    .map((q) => q.id);
  const others: Record<string, string> = {};
  if (othersComing) {
    for (const q of questions.filter((q) => q.kind === "choice")) {
      const chosen = othersChosen(q, draft.others);
      if (chosen > othersComing) others[q.id] = OTHERS_TOO_MANY;
      else if (q.is_required && chosen < othersComing) others[q.id] = OTHERS_TOO_FEW;
    }
  }
  return { missing, others };
}

export const hasErrors = (errors: DetailsErrors) => errors.missing.length > 0 || Object.keys(errors.others).length > 0;

/**
 * The fields as `rsvp_answer_set()` takes them, beside the people, the answer
 * and the counts. Every question shown is sent, empty ones too: one left out
 * keeps what is stored, as for a question added since this form was read.
 */
export function detailsArgs(
  draft: DetailsDraft,
  asks: AnswerAsks,
  chosenIds: readonly string[],
  othersComing: number | null,
) {
  const choiceQuestions = asks.questions.filter((q) => q.kind === "choice");
  return {
    _note: draft.note.trim(),
    _short_answers: asks.questions
      .filter((q) => q.kind === "short_answer")
      .map((q) => ({ question_id: q.id, answer: (draft.shortAnswers[q.id] ?? "").trim() })),
    _people: chosenIds.map((id) => {
      const { foodNeeds, choices } = draft.people[id] ?? NO_PERSON_DETAILS;
      return {
        profile_id: id,
        // Left out when not asked: sent empty, it would count as saved empty.
        ...(asks.foodNeeds ? { food_needs: foodNeeds.trim() } : {}),
        choices: choiceQuestions.map((q) => ({ question_id: q.id, choice_id: choices[q.id] || null })),
      };
    }),
    ...(othersComing === null
      ? {}
      : {
          _others_choices:
            othersComing === 0
              ? []
              : choiceQuestions.flatMap((q) => q.choices.map((c) => ({ choice_id: c.id, people: draft.others[c.id] ?? 0 }))),
        }),
  };
}

export type DetailsArgs = ReturnType<typeof detailsArgs>;

/** What the viewer has saved once `draft` is stored for `chosenIds`. */
export function savedOnce(
  saved: SavedDetails,
  draft: DetailsDraft,
  asks: AnswerAsks,
  chosenIds: readonly string[],
  viewerId: string,
  othersComing: number | null,
): SavedDetails {
  const own = chosenIds.includes(viewerId) ? (draft.people[viewerId] ?? NO_PERSON_DETAILS) : null;
  return {
    note: draft.note.trim(),
    shortAnswers: Object.fromEntries(Object.entries(draft.shortAnswers).map(([id, answer]) => [id, answer.trim()])),
    foodNeeds: own && asks.foodNeeds ? own.foodNeeds.trim() : saved.foodNeeds,
    choices: own ? own.choices : saved.choices,
    others: othersComing === null ? saved.others : othersComing === 0 ? {} : draft.others,
  };
}

/** What is left once `clearedIds` have no answer, as the database clears it. */
export function savedOnceCleared(
  saved: SavedDetails,
  clearedIds: readonly string[],
  viewerId: string,
  left: { anyone: boolean; going: boolean },
): SavedDetails {
  const others = left.going ? saved.others : {};
  if (clearedIds.includes(viewerId)) return { ...NO_DETAILS, others };
  return left.anyone ? { ...saved, others } : { ...saved, note: "", shortAnswers: {}, others };
}

/** The line for a save the database refused, or null for any other failure. */
export function detailsRefusal(code: string | undefined): string | null {
  if (code === "EA001") return ANSWER_REQUIRED;
  if (code === "EA002") return OTHERS_TOO_FEW;
  if (code === "EA003") return OTHERS_TOO_MANY;
  return null;
}

/** How many others an answer brings, when the event asks for them; null when this form doesn't. */
export const othersAsked = (
  settings: HeadCountSettings,
  counts: { others_adults: number; others_kids: number },
): number | null => (asksForOthers(settings) ? counts.others_adults + counts.others_kids : null);

/** What hosts read for one date. */
export interface HostDetails {
  notes: readonly { profile_id: string; note: string }[];
  shortAnswers: readonly { profile_id: string; question_id: string; answer: string }[];
  choices: readonly { profile_id: string; question_id: string; choice_id: string }[];
  foodNeeds: readonly { profile_id: string; food_needs: string }[];
  totals: readonly { choice_id: string; people: number }[];
  /** The choices of each household's others coming, placed like its counts. */
  others: readonly { family_id: string | null; profile_id: string | null; choice_id: string; people: number }[];
}

export const NO_HOST_DETAILS: HostDetails = { notes: [], shortAnswers: [], choices: [], foodNeeds: [], totals: [], others: [] };

/** "Chicken 8 · Vegetarian 3", in the question's own order; a choice nobody has is left out. */
export function choiceTotalsLine(question: EventQuestion, totals: HostDetails["totals"]): string {
  return question.choices
    .flatMap((c) => {
      const people = totals.find((t) => t.choice_id === c.id)?.people ?? 0;
      return people > 0 ? [`${c.label} ${people}`] : [];
    })
    .join(" · ");
}

/** "Others coming: 1 Chicken, 2 Vegetarian", one for each question their others have a choice on. */
export function othersChoiceLines(
  questions: readonly EventQuestion[],
  others: HostDetails["others"],
  entry: { family_id: string | null; profile_id: string | null },
): string[] {
  const rows = others.filter((o) => o.family_id === entry.family_id && o.profile_id === entry.profile_id);
  return questions.flatMap((q) => {
    const parts = q.choices.flatMap((c) => {
      const people = rows.find((o) => o.choice_id === c.id)?.people ?? 0;
      return people > 0 ? [`${people} ${c.label}`] : [];
    });
    return parts.length > 0 ? [`${OTHERS_COMING}: ${parts.join(", ")}`] : [];
  });
}

type HostPersonRow = NameParts & { id: string; family_id: string | null };

/** What one household said, or one person with none: its notes, then its lines under each question. */
export interface SaidEntry {
  key: string;
  notes: string[];
  answers: { questionId: string; prompt: string; lines: string[] }[];
}

/**
 * The hosts' "Notes and answers": each household with an answer, then writers
 * with none. A writer joins the entry of the household they share, under their
 * own name, and is never one of its people. `going` and `answered` are the
 * people as the attendee list names them, so a hidden person stays apart from
 * their household here too. "No answer" is said only of people who are going.
 */
export function saidEntries<P extends HostPersonRow>(
  questions: readonly EventQuestion[],
  details: HostDetails,
  going: readonly P[],
  answered: readonly P[],
  everyone: readonly P[],
): SaidEntry[] {
  const goingIds = new Set(going.map((p) => p.id));
  const hasAnswer = new Set([...going, ...answered].map((p) => p.id));
  const wrote = new Set([...details.notes, ...details.shortAnswers].map((row) => row.profile_id));
  const writers = everyone.filter((p) => wrote.has(p.id) && !hasAnswer.has(p.id));
  return householdEntries([...going, ...answered, ...writers], []).flatMap(({ key, people }) => {
    const anyGoing = people.some((p) => goingIds.has(p.id));
    const notes = people.flatMap((p) => details.notes.filter((n) => n.profile_id === p.id).map((n) => `${displayName(p)}: ${n.note}`));
    const answers = questions.flatMap((q) => {
      const lines =
        q.kind === "short_answer"
          ? people.flatMap((p) =>
              details.shortAnswers
                .filter((a) => a.profile_id === p.id && a.question_id === q.id)
                .map((a) => `${displayName(p)}: ${a.answer}`),
            )
          : people.flatMap((p) => {
              const picked = details.choices.find((c) => c.profile_id === p.id && c.question_id === q.id);
              const label = q.choices.find((c) => c.id === picked?.choice_id)?.label;
              if (label) return [`${displayName(p)}: ${label}`];
              return goingIds.has(p.id) ? [`${displayName(p)}: ${NO_ANSWER}`] : [];
            });
      if (lines.length === 0 && q.kind === "short_answer" && anyGoing) {
        const [first] = people.filter((p) => goingIds.has(p.id));
        return [{ questionId: q.id, prompt: q.prompt, lines: [`${displayName(first)}: ${NO_ANSWER}`] }];
      }
      return lines.length > 0 ? [{ questionId: q.id, prompt: q.prompt, lines }] : [];
    });
    return notes.length + answers.length > 0 ? [{ key, notes, answers }] : [];
  });
}

/** "{full name}: {food needs}", in the order the attendee list has them. */
export const foodNeedsLines = <P extends HostPersonRow>(going: readonly P[], details: HostDetails): string[] =>
  going.flatMap((p) => {
    const held = details.foodNeeds.find((f) => f.profile_id === p.id);
    return held ? [`${displayName(p)}: ${held.food_needs}`] : [];
  });
