import type { AnswerForm } from "@/data/eventDetails";
import type { EventQuestionsRead } from "@/data/eventWrites";
import {
  ANSWER_REQUIRED,
  NO_DETAILS,
  OTHERS_TOO_FEW,
  OTHERS_TOO_MANY,
  othersChosen,
  type HostDetails,
  type SavedDetails,
} from "@/shared/answerDetails";
import type { EventQuestion } from "@/shared/questions";

/** What was said for one date. */
export type DateAnswers = {
  notes: Map<string, string>;
  /** By writer, then question. */
  shortAnswers: Map<string, Record<string, string>>;
  /** By named person; null is saved empty. */
  foodNeeds: Map<string, string | null>;
  /** By named person, then question. */
  choices: Map<string, Record<string, string>>;
  /** By household, or by a person with none: how many of its others have each choice. */
  others: Map<string, Record<string, number>>;
};

const noAnswers = (): DateAnswers => ({
  notes: new Map(),
  shortAnswers: new Map(),
  foodNeeds: new Map(),
  choices: new Map(),
  others: new Map(),
});

/** Hosts' questions and what people said, under the rules the database keeps. Dates are the ids replies are saved under. */
export function createDemoEventAnswers(seed: { questions: Record<string, EventQuestion[]>; dates: Record<string, Partial<DateAnswers>> }) {
  const questions = new Map(Object.entries(seed.questions));
  const dates = new Map(Object.entries(seed.dates).map(([date, said]) => [date, { ...noAnswers(), ...said }]));
  const on = (date: string) => {
    const held = dates.get(date) ?? noAnswers();
    dates.set(date, held);
    return held;
  };
  const asked = (eventId: string) => questions.get(eventId) ?? [];
  const isAnswered = (eventId: string, question: EventQuestion) =>
    [...dates].some(
      ([date, said]) =>
        date.startsWith(`${eventId}:`) &&
        ([...said.shortAnswers.values(), ...said.choices.values()].some((answers) => answers[question.id]) ||
          [...said.others.values()].some((others) => othersChosen(question, others) > 0)),
    );

  return {
    asked,
    read: (eventId: string): EventQuestionsRead => ({
      asked: asked(eventId),
      answeredIds: asked(eventId).filter((q) => isAnswered(eventId, q)).map((q) => q.id),
    }),
    /** False when the form no longer matches what people answered, and then nothing is saved. */
    saveQuestions(eventId: string, next: readonly EventQuestion[]): boolean {
      const refused = asked(eventId)
        .filter((q) => isAnswered(eventId, q))
        .some((held) => {
          const now = next.find((q) => q.id === held.id);
          return (
            !now ||
            now.kind !== held.kind ||
            (now.is_required && !held.is_required) ||
            held.choices.some((c) => !now.choices.some((other) => other.id === c.id))
          );
        });
      if (!refused) questions.set(eventId, [...next]);
      return !refused;
    },
    deleteQuestion(eventId: string, questionId: string): boolean {
      const question = asked(eventId).find((q) => q.id === questionId);
      if (!question) return false;
      questions.set(eventId, asked(eventId).filter((q) => q !== question));
      for (const [date, said] of dates) {
        if (!date.startsWith(`${eventId}:`)) continue;
        for (const answers of [...said.shortAnswers.values(), ...said.choices.values()]) delete answers[questionId];
        for (const others of said.others.values()) for (const choice of question.choices) delete others[choice.id];
      }
      return true;
    },
    /** What stops the form from saving, or null. `othersComing` is the household's total once it is saved. */
    refusal(date: string, eventId: string, viewerId: string, { details }: AnswerForm, othersComing: number): string | null {
      const said = on(date);
      for (const question of asked(eventId).filter((q) => q.is_required)) {
        const answered =
          question.kind === "short_answer"
            ? details._short_answers.some((a) => a.question_id === question.id && a.answer)
            : details._people.every(
                (p) =>
                  p.choices.some((c) => c.question_id === question.id && c.choice_id) ||
                  // Only the member's own fields say what is there; anyone else's left empty keep what is saved.
                  (p.profile_id !== viewerId && !!said.choices.get(p.profile_id)?.[question.id]),
              );
        if (!answered) return ANSWER_REQUIRED;
      }
      if (!("_others_choices" in details) || !details._others_choices) return null;
      const others = Object.fromEntries(details._others_choices.map((o) => [o.choice_id, o.people]));
      for (const question of asked(eventId).filter((q) => q.kind === "choice")) {
        const chosen = othersChosen(question, others);
        if (chosen > othersComing) return OTHERS_TOO_MANY;
        if (question.is_required && chosen < othersComing) return OTHERS_TOO_FEW;
      }
      return null;
    },
    save(date: string, viewerId: string, holder: string, asksFoodNeeds: boolean, { details }: AnswerForm) {
      const said = on(date);
      if (details._note) said.notes.set(viewerId, details._note);
      else said.notes.delete(viewerId);
      // A question not sent keeps its answer, and one sent empty loses it.
      const replaced = (held: Record<string, string> = {}, given: [string, string | null][]) =>
        Object.fromEntries(Object.entries({ ...held, ...Object.fromEntries(given) }).flatMap(([id, value]) => (value ? [[id, value]] : [])));
      said.shortAnswers.set(
        viewerId,
        replaced(said.shortAnswers.get(viewerId), details._short_answers.map((a) => [a.question_id, a.answer])),
      );
      for (const { profile_id: id, food_needs, choices } of details._people) {
        const own = id === viewerId;
        // Anyone else's left empty keeps what is saved: the form never shows it.
        const given = choices.filter((c) => own || c.choice_id);
        said.choices.set(id, replaced(said.choices.get(id), given.map((c) => [c.question_id, c.choice_id])));
        if (asksFoodNeeds && (food_needs || (own && food_needs !== undefined))) said.foodNeeds.set(id, food_needs || null);
      }
      if ("_others_choices" in details && details._others_choices) {
        said.others.set(holder, Object.fromEntries(details._others_choices.filter((o) => o.people > 0).map((o) => [o.choice_id, o.people])));
      }
    },
    /** Puts what was said on one date on another: `writer`'s words, and the food needs and choices of `ids`. */
    copy(from: string, to: string, { ids, writer, holder, others }: { ids: readonly string[]; writer: string; holder: string; others: boolean }) {
      const [source, target] = [on(from), on(to)];
      const put = <T>(held: Map<string, T>, into: Map<string, T>, key: string) => {
        if (held.has(key)) into.set(key, held.get(key)!);
        else into.delete(key);
      };
      put(source.notes, target.notes, writer);
      put(source.shortAnswers, target.shortAnswers, writer);
      for (const id of ids) {
        put(source.foodNeeds, target.foodNeeds, id);
        put(source.choices, target.choices, id);
      }
      if (others) put(source.others, target.others, holder);
    },
    /**
     * After answers for a date went: `cleared` people keep nothing, a household with no answer left keeps no
     * words, and one with nobody going no longer has choices for others.
     */
    settle(date: string, cleared: readonly string[], household: { ids: readonly string[]; holder: string; answered: boolean; going: boolean }) {
      const said = on(date);
      for (const id of cleared) for (const held of [said.notes, said.shortAnswers, said.foodNeeds, said.choices]) held.delete(id);
      if (!household.answered) for (const id of household.ids) for (const held of [said.notes, said.shortAnswers]) held.delete(id);
      if (!household.going) said.others.delete(household.holder);
    },
    datesHeld: () => [...dates.keys()],
    ownDetails(date: string, viewerId: string, holder: string): SavedDetails {
      const said = on(date);
      return {
        note: said.notes.get(viewerId) ?? NO_DETAILS.note,
        shortAnswers: said.shortAnswers.get(viewerId) ?? {},
        foodNeeds: said.foodNeeds.has(viewerId) ? (said.foodNeeds.get(viewerId) ?? "") : null,
        choices: said.choices.get(viewerId) ?? {},
        others: said.others.get(holder) ?? {},
      };
    },
    /** `placeOf` is where a host's list shows a household's others, or null when it shows them nowhere. */
    hostDetails(
      date: string,
      going: readonly string[],
      asksOthers: boolean,
      placeOf: (holder: string) => { family_id: string | null; profile_id: string | null } | null,
    ): HostDetails {
      const said = on(date);
      const sets = asksOthers ? [...said.others] : [];
      const totals = new Map<string, number>();
      const add = (choiceId: string, people: number) => totals.set(choiceId, (totals.get(choiceId) ?? 0) + people);
      for (const id of going) for (const choiceId of Object.values(said.choices.get(id) ?? {})) add(choiceId, 1);
      for (const [, others] of sets) for (const [choiceId, people] of Object.entries(others)) add(choiceId, people);
      return {
        notes: [...said.notes].map(([profile_id, note]) => ({ profile_id, note })),
        shortAnswers: [...said.shortAnswers].flatMap(([profile_id, answers]) =>
          Object.entries(answers).map(([question_id, answer]) => ({ profile_id, question_id, answer })),
        ),
        choices: [...said.choices].flatMap(([profile_id, picked]) =>
          Object.entries(picked).map(([question_id, choice_id]) => ({ profile_id, question_id, choice_id })),
        ),
        foodNeeds: [...said.foodNeeds].flatMap(([profile_id, food_needs]) =>
          food_needs && going.includes(profile_id) ? [{ profile_id, food_needs }] : [],
        ),
        totals: [...totals].map(([choice_id, people]) => ({ choice_id, people })),
        others: sets.flatMap(([holder, others]) => {
          const place = placeOf(holder);
          return place ? Object.entries(others).map(([choice_id, people]) => ({ ...place, choice_id, people })) : [];
        }),
      };
    },
  };
}

export type DemoEventAnswers = ReturnType<typeof createDemoEventAnswers>;
