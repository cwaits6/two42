// Copied from lib/events/questions.ts in the web app; keep the two in step.
export type QuestionKind = "short_answer" | "choice";

export interface QuestionChoice {
  id: string;
  label: string;
}

/** What a host asks with an answer, stored on the row answers name: the series for any of its dates. */
export interface EventQuestion {
  id: string;
  kind: QuestionKind;
  prompt: string;
  is_required: boolean;
  /** Empty for a short answer. */
  choices: QuestionChoice[];
}

export const QUESTION_LIMIT = 3;
export const CHOICE_LIMIT = 10;
export const PROMPT_MAX = 100;
export const CHOICE_MAX = 50;

export const QUESTIONS_TITLE = "Questions";
export const QUESTIONS_HELP = "Up to 3 questions.";
export const ADD_QUESTION = "Add question";
export const QUESTION_LABEL = "Question";
export const ADD_CHOICE = "Add choice";
export const REQUIRED_LABEL = "Required";
export const DELETE_QUESTION = "Delete question";
export const DELETE_ANSWERED_TITLE = "Delete this question and its answers?";
export const ANSWERED_HELP = "People have answered. You can fix typos, but not delete choices or make it required.";
export const ASK_FOOD_NEEDS_LABEL = "Ask about food needs";
export const ENTER_QUESTION = "Enter a question.";
export const ENTER_CHOICE = "Enter a choice.";
export const DELETE_QUESTION_FAILED = "Couldn't delete the question. Try again.";
export const KIND_LABELS: Record<QuestionKind, string> = { short_answer: "Short answer", choice: "Choose one" };
export const choiceLabel = (index: number) => `Choice ${index + 1}`;
export const deleteChoiceLabel = (index: number) => `Delete choice ${index + 1}`;

export const QUESTION_COLUMNS = "id, kind, prompt, is_required, position, event_question_choices(id, label, position)";

export interface QuestionRow {
  id: string;
  kind: string;
  prompt: string;
  is_required: boolean;
  position: number;
  event_question_choices: { id: string; label: string; position: number }[];
}

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

export function questionsFrom(rows: readonly QuestionRow[]): EventQuestion[] {
  return [...rows].sort(byPosition).map((row) => ({
    id: row.id,
    kind: row.kind === "choice" ? "choice" : "short_answer",
    prompt: row.prompt,
    is_required: row.is_required,
    choices: [...row.event_question_choices].sort(byPosition).map(({ id, label }) => ({ id, label })),
  }));
}

/** The ids come from the form, so saving it twice stores each question once. */
export const newQuestion = (id: string): EventQuestion => ({
  id,
  kind: "short_answer",
  prompt: "",
  is_required: false,
  choices: [],
});

/** A question to choose from starts with somewhere to type its first two choices. */
export function withKind(question: EventQuestion, kind: QuestionKind, newId: () => string): EventQuestion {
  if (kind === question.kind) return question;
  const choices = kind === "choice" ? [newId(), newId()].map((id) => ({ id, label: "" })) : [];
  return { ...question, kind, choices };
}

/** What stops the questions from saving, by the id of the question or choice left empty. */
export function questionErrors(questions: readonly EventQuestion[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const question of questions) {
    if (!question.prompt.trim()) errors[question.id] = ENTER_QUESTION;
    for (const choice of question.choices) if (!choice.label.trim()) errors[choice.id] = ENTER_CHOICE;
  }
  return errors;
}

/** The errors shown, less those of fields filled in or deleted since. */
export function stillEmpty(shown: Readonly<Record<string, string>>, questions: readonly EventQuestion[]): Record<string, string> {
  const empty = questionErrors(questions);
  return Object.fromEntries(Object.entries(shown).filter(([id]) => empty[id]));
}

const sent = (questions: readonly EventQuestion[]) =>
  questions.map((q) => ({
    id: q.id,
    kind: q.kind,
    prompt: q.prompt.trim(),
    is_required: q.is_required,
    choices: q.choices.map((c) => ({ id: c.id, label: c.label.trim() })),
  }));

/**
 * The questions as `event_questions_save()` takes them. `stored` is what the form started from: one it no
 * longer holds is deleted, and the save is refused when another host has changed any of it since.
 */
export function questionArgs(questions: readonly EventQuestion[], stored: readonly EventQuestion[]) {
  return { _questions: sent(questions), _read: sent(stored) };
}

const STALE_CODES = ["EQ001", "EQ002", "EQ003", "23505"];

/** Whether a refused save means the questions, or whether anyone has answered them, changed since the form read them. */
export const questionsStale = (code: string | undefined) => !!code && STALE_CODES.includes(code);

export function questionsChanged(questions: readonly EventQuestion[], stored: readonly EventQuestion[]): boolean {
  return JSON.stringify(sent(questions)) !== JSON.stringify(sent(stored));
}

const withAnswer = (href: string, answer: string) => `${href}${href.includes("?") ? "&" : "?"}${ANSWER_PARAM}=${answer}`;

/** `answer=yes` on an event's address: Going is picked and its fields are open, and nothing is saved. */
export const ANSWER_PARAM = "answer";
export const withGoingPicked = (href: string) => withAnswer(href, "yes");
/** The same for Going to every date. */
export const EVERY_DATE_ANSWER = "every";
export const withEveryDatePicked = (href: string) => withAnswer(href, EVERY_DATE_ANSWER);

/**
 * Whether a quick Going needs the event's page: a required question, or food
 * needs. `ids` is null when they couldn't be read, and then every one goes
 * there, since a save without a required answer is the worse mistake.
 */
export const opensForm = (ids: readonly string[] | null, eventId: string) => ids === null || ids.includes(eventId);

/** The same rule for a page that has read what the event asks. */
export const goingOpensForm = (asks: { questions: readonly EventQuestion[]; foodNeeds: boolean }) =>
  asks.foodNeeds || asks.questions.some((q) => q.is_required);
