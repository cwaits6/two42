import { describe, expect, it } from "vitest";
import {
  ENTER_CHOICE,
  ENTER_QUESTION,
  newQuestion,
  opensForm,
  questionArgs,
  questionErrors,
  questionsChanged,
  questionsFrom,
  stillEmpty,
  withGoingPicked,
  withKind,
  type EventQuestion,
} from "./questions";

const MEAL: EventQuestion = {
  id: "q1",
  kind: "choice",
  prompt: "Meal",
  is_required: true,
  choices: [{ id: "a", label: "Chicken" }, { id: "b", label: "Vegetarian" }],
};

describe("questionsFrom", () => {
  it("puts questions and their choices in the host's order", () => {
    const row = { kind: "choice", is_required: false };
    const rows = [
      { ...row, id: "q2", prompt: "Second", position: 2, event_question_choices: [] },
      {
        ...row,
        id: "q1",
        prompt: "First",
        position: 1,
        event_question_choices: [{ id: "b", label: "B", position: 2 }, { id: "a", label: "A", position: 1 }],
      },
    ];
    expect(questionsFrom(rows).map((q) => [q.id, q.choices.map((c) => c.id)])).toEqual([["q1", ["a", "b"]], ["q2", []]]);
  });
});

describe("withKind", () => {
  it("starts a choice question with two choices, and drops them when it stops being one", () => {
    let n = 0;
    const asked = withKind(newQuestion("q"), "choice", () => `c${++n}`);
    expect(asked.choices).toEqual([{ id: "c1", label: "" }, { id: "c2", label: "" }]);
    expect(withKind(asked, "choice", () => "x")).toBe(asked);
    expect(withKind(asked, "short_answer", () => "x").choices).toEqual([]);
  });
});

describe("questionErrors", () => {
  it("names each empty question and choice, spaces included, and forgets one filled in since", () => {
    const empty = { ...MEAL, prompt: "  ", choices: [{ id: "a", label: "" }, MEAL.choices[1]] };
    const shown = questionErrors([empty]);
    expect(shown).toEqual({ q1: ENTER_QUESTION, a: ENTER_CHOICE });
    expect(stillEmpty(shown, [{ ...empty, prompt: "Meal" }])).toEqual({ a: ENTER_CHOICE });
    expect(stillEmpty({}, [empty])).toEqual({});
  });
});

describe("questionArgs", () => {
  it("trims, and names every question and choice the form started from", () => {
    const args = questionArgs([{ ...MEAL, prompt: " Meal ", choices: [] }], [MEAL, { ...MEAL, id: "gone", choices: [{ id: "old", label: "Old" }] }]);
    expect(args._questions[0].prompt).toBe("Meal");
    expect(args._read.map((q) => q.id)).toEqual(["q1", "gone"]);
    expect(args._read.flatMap((q) => q.choices.map((c) => c.id))).toEqual([...MEAL.choices.map((c) => c.id), "old"]);
  });

  it("counts a change of order, and not spaces around a word", () => {
    const song = newQuestion("q2");
    expect(questionsChanged([{ ...MEAL, prompt: "Meal " }], [MEAL])).toBe(false);
    expect(questionsChanged([song, MEAL], [MEAL, song])).toBe(true);
    expect(questionsChanged([], [MEAL])).toBe(true);
  });
});

describe("a quick Going", () => {
  it("adds Going to an address with or without a date", () => {
    expect(withGoingPicked("/calendar/e")).toBe("/calendar/e?answer=yes");
    expect(withGoingPicked("/calendar/e?occurrence=x")).toBe("/calendar/e?occurrence=x&answer=yes");
  });

  it("opens the form when which events need it is unknown", () => {
    expect(opensForm(null, "e")).toBe(true);
    expect(opensForm(["e"], "e")).toBe(true);
    expect(opensForm([], "e")).toBe(false);
  });
});
