import { describe, expect, it } from "vitest";
import {
  asksSomething,
  choiceTotalsLine,
  detailsArgs,
  detailsErrors,
  draftOf,
  foodNeedsLines,
  hasOwnWords,
  NO_DETAILS,
  NO_HOST_DETAILS,
  othersChoiceLines,
  OTHERS_TOO_FEW,
  OTHERS_TOO_MANY,
  saidEntries,
  savedOnce,
  savedOnceCleared,
  type HostDetails,
} from "./answerDetails";
import { NO_HEAD_COUNT_SETTINGS } from "./headCounts";
import type { EventQuestion } from "./questions";

const MEAL: EventQuestion = {
  id: "meal",
  kind: "choice",
  prompt: "Meal",
  is_required: true,
  choices: [{ id: "chi", label: "Chicken" }, { id: "veg", label: "Vegetarian" }],
};
const SONG: EventQuestion = { id: "song", kind: "short_answer", prompt: "Song", is_required: true, choices: [] };
const asks = { questions: [MEAL, SONG], foodNeeds: true };

const person = (id: string, first_name: string, family_id: string | null = "f") => ({
  id,
  first_name,
  last_name: "Seedly",
  preferred_name: null,
  suffix: null,
  family_id,
});
const RUTH = person("ruth", "Ruth");
const ISAAC = person("isaac", "Isaac");
const LONE = person("lone", "Lone", null);

describe("asksSomething", () => {
  it("counts questions, food needs and counts, never the note", () => {
    const off = NO_HEAD_COUNT_SETTINGS;
    expect(asksSomething(off, { questions: [], foodNeeds: false })).toBe(false);
    expect(asksSomething(off, { questions: [], foodNeeds: true })).toBe(true);
    expect(asksSomething(off, { questions: [MEAL], foodNeeds: false })).toBe(true);
    expect(asksSomething({ ...off, ask_head_counts: true, ask_childcare: true }, { questions: [], foodNeeds: false })).toBe(true);
  });
});

describe("detailsErrors", () => {
  const draft = draftOf(NO_DETAILS, "me", null);

  it("asks the viewer for a short answer always, and for a choice only when they are named", () => {
    expect(detailsErrors(draft, asks.questions, ["me", "kid"], "me", null).missing).toEqual(["meal", "song"]);
    expect(detailsErrors(draft, asks.questions, ["kid"], "me", null).missing).toEqual(["song"]);
  });

  it("holds others to their number: exactly on a required question, at most on an optional one", () => {
    const errors = (is_required: boolean, others: Record<string, number>, coming: number) =>
      detailsErrors({ ...draft, others }, [{ ...MEAL, is_required }], [], "me", coming).others.meal;
    expect(errors(true, { chi: 1 }, 2)).toBe(OTHERS_TOO_FEW);
    expect(errors(true, { chi: 1, veg: 1 }, 2)).toBeUndefined();
    expect(errors(false, { chi: 1 }, 2)).toBeUndefined();
    expect(errors(false, { chi: 3 }, 2)).toBe(OTHERS_TOO_MANY);
    expect(errors(true, {}, 0)).toBeUndefined();
  });
});

describe("detailsArgs", () => {
  it("leaves the others out when the form doesn't ask, and sends none when nobody comes", () => {
    const draft = { ...draftOf(NO_DETAILS, "me", "No nuts"), others: { chi: 1 } };
    expect(detailsArgs(draft, asks, ["me"], null)).not.toHaveProperty("_others_choices");
    expect(detailsArgs(draft, asks, ["me"], 0)._others_choices).toEqual([]);
    expect(detailsArgs(draft, asks, ["me"], 1)._others_choices).toEqual([{ choice_id: "chi", people: 1 }, { choice_id: "veg", people: 0 }]);
    expect(detailsArgs(draft, asks, ["me"], null)._people).toMatchObject([{ profile_id: "me", food_needs: "No nuts" }]);
  });

  it("sends every question it shows, empty ones too, and no other", () => {
    const draft = { ...draftOf(NO_DETAILS, "me", null), shortAnswers: { added: "Elsewhere" } };
    const args = detailsArgs(draft, { questions: [MEAL, SONG], foodNeeds: false }, ["me", "c"], null);
    expect(args._short_answers).toEqual([{ question_id: "song", answer: "" }]);
    const empty = [{ question_id: "meal", choice_id: null }];
    expect(args._people).toEqual([{ profile_id: "me", choices: empty }, { profile_id: "c", choices: empty }]);
  });

  it("sends no food needs at all when the form didn't ask, so none count as saved empty", () => {
    const draft = draftOf(NO_DETAILS, "me", null);
    expect(detailsArgs(draft, { ...asks, foodNeeds: false }, ["me"], null)._people[0]).not.toHaveProperty("food_needs");
  });
});

describe("what is saved after a save", () => {
  const saved = { note: "Old", shortAnswers: { song: "Hymn" }, foodNeeds: "Dairy", choices: { meal: "chi" }, others: { veg: 1 } };

  it("keeps the viewer's own values when they were not named", () => {
    const draft = { ...draftOf(saved, "me", null), note: " New " };
    expect(savedOnce(saved, draft, asks, ["kid"], "me", null)).toEqual({ ...saved, note: "New" });
  });

  it("drops everything of someone cleared, and only the words of someone left with nobody answering", () => {
    expect(savedOnceCleared(saved, ["me"], "me", { anyone: true, going: true })).toEqual({ ...NO_DETAILS, others: { veg: 1 } });
    const alone = savedOnceCleared(saved, ["kid"], "me", { anyone: false, going: false });
    expect(hasOwnWords(alone)).toBe(false);
    expect(savedOnceCleared(saved, ["kid"], "me", { anyone: true, going: false }).note).toBe("Old");
  });
});

describe("the hosts' view", () => {
  const details: HostDetails = {
    ...NO_HOST_DETAILS,
    notes: [{ profile_id: "isaac", note: "Late" }, { profile_id: "ruth", note: "Pie" }],
    shortAnswers: [{ profile_id: "ruth", question_id: "song", answer: "Hymn" }],
    choices: [{ profile_id: "ruth", question_id: "meal", choice_id: "chi" }],
    foodNeeds: [{ profile_id: "isaac", food_needs: "No nuts" }],
    totals: [{ choice_id: "veg", people: 3 }, { choice_id: "chi", people: 8 }],
  };
  const everyone = [RUTH, ISAAC, LONE];

  it("counts each choice in the question's order and leaves out one nobody has", () => {
    expect(choiceTotalsLine(MEAL, details.totals)).toBe("Chicken 8 · Vegetarian 3");
    expect(choiceTotalsLine(MEAL, [{ choice_id: "veg", people: 1 }])).toBe("Vegetarian 1");
    expect(choiceTotalsLine(MEAL, [])).toBe("");
  });

  it("puts a household's words together, each under its writer, and says No answer of who is going", () => {
    const [entry] = saidEntries(asks.questions, details, [ISAAC, RUTH], [], everyone);
    expect(entry.notes.sort()).toEqual(["Isaac Seedly: Late", "Ruth Seedly: Pie"]);
    expect(entry.answers.map((a) => [a.prompt, [...a.lines].sort()])).toEqual([
      ["Meal", ["Isaac Seedly: No answer", "Ruth Seedly: Chicken"]],
      ["Song", ["Ruth Seedly: Hymn"]],
    ]);
  });

  it("shows a writer with no answer beside their household, asking nothing of them", () => {
    const [entry, ...rest] = saidEntries([MEAL], details, [ISAAC], [], everyone);
    expect(rest).toEqual([]);
    expect(entry.notes).toContain("Ruth Seedly: Pie");
    expect(entry.answers[0].lines).toContain("Isaac Seedly: No answer");
    const onlyWords = saidEntries([MEAL], { ...details, choices: [] }, [ISAAC], [], everyone);
    expect(onlyWords[0].answers[0].lines).toEqual(["Isaac Seedly: No answer"]);
  });

  it("says No answer once for a household's short answer, and nothing for Maybe or Can't go", () => {
    const empty = { ...NO_HOST_DETAILS };
    expect(saidEntries([SONG], empty, [RUTH, ISAAC], [], everyone)[0].answers[0].lines).toHaveLength(1);
    expect(saidEntries(asks.questions, empty, [], [LONE], everyone)).toEqual([]);
  });

  it("names a household's others by choice, and only that household's", () => {
    const others = [
      { family_id: "f", profile_id: null, choice_id: "chi", people: 1 },
      { family_id: "f", profile_id: null, choice_id: "veg", people: 2 },
      { family_id: null, profile_id: "lone", choice_id: "veg", people: 4 },
    ];
    expect(othersChoiceLines([MEAL, SONG], others, { family_id: "f", profile_id: null })).toEqual([
      "Others coming: 1 Chicken, 2 Vegetarian",
    ]);
  });

  it("lists food needs by full name", () => {
    expect(foodNeedsLines([RUTH, ISAAC], details)).toEqual(["Isaac Seedly: No nuts"]);
  });
});
