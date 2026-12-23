// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NO_HOST_DETAILS, type HostDetails } from "@/lib/events/answerDetails";
import type { AttendeePerson } from "@/lib/events/attendees";
import type { EventQuestion } from "@/lib/events/questions";
import { NotesAndAnswers } from "./NotesAndAnswers";

const person = (first_name: string, family_id: string | null): AttendeePerson => ({
  id: first_name,
  first_name,
  last_name: "Stone",
  avatar_url: null,
  family_id,
});
const ADA = person("Ada", "f1");
const BEN = person("Ben", "f1");
const list = (...people: AttendeePerson[]) => ({ count: people.length, people });
const MEAL: EventQuestion = {
  id: "meal",
  kind: "choice",
  prompt: "Meal",
  is_required: true,
  choices: [{ id: "chi", label: "Chicken" }, { id: "veg", label: "Vegetarian" }],
};

function render(questions: EventQuestion[], foodNeeds: boolean, details: Partial<HostDetails>, going = [ADA]) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    createElement(NotesAndAnswers, {
      asks: { questions, foodNeeds },
      details: { ...NO_HOST_DETAILS, ...details },
      lists: { going: list(...going), maybe: list(), no: list(), noReply: list(BEN) },
      everyone: [ADA, BEN],
    }),
  );
  return root;
}

describe("NotesAndAnswers", () => {
  it("shows the counts, then a household's words with its writer who isn't going", () => {
    const root = render([MEAL], false, {
      notes: [{ profile_id: "Ben", note: "We're late" }],
      choices: [{ profile_id: "Ada", question_id: "meal", choice_id: "chi" }],
      totals: [{ choice_id: "chi", people: 8 }, { choice_id: "veg", people: 3 }],
    });
    expect(root.querySelector("h3")!.textContent).toBe("Notes and answers");
    expect(root.querySelector('[data-testid="choice-totals"]')!.textContent).toBe("MealChicken 8 · Vegetarian 3");
    const entries = [...root.querySelectorAll('[data-testid="said-entry"]')];
    expect(entries).toHaveLength(1);
    expect([...entries[0].querySelectorAll("p")].map((p) => p.textContent)).toEqual([
      "Ben Stone: We're late",
      "Meal",
      "Ada Stone: Chicken",
    ]);
  });

  it("says No answer for someone who is going and gave none", () => {
    expect(render([MEAL], false, {}).textContent).toContain("Ada Stone: No answer");
  });

  it("lists food needs only on an event that asks, and says when there are none", () => {
    expect(render([], true, {}).textContent).toBe("Food needsNo food needs yet.");
    const details = { foodNeeds: [{ profile_id: "Ada", food_needs: "No nuts" }] };
    expect(render([], true, details).textContent).toBe("Food needsAda Stone: No nuts");
    expect(render([], false, details).innerHTML).toBe("");
  });
});

describe("NotesAndAnswers and the waiting list", () => {
  it("shows a waiting person's choice, and never No answer for one who gave none", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(
      createElement(NotesAndAnswers, {
        asks: { questions: [MEAL], foodNeeds: false },
        details: { ...NO_HOST_DETAILS, choices: [{ profile_id: "Ada", question_id: "meal", choice_id: "chi" }] },
        lists: { going: list(), maybe: list(), no: list(), noReply: list() },
        waiting: { size: 1, entries: [{ key: "a", number: 1, people: [ADA, BEN], counts: null }] },
        everyone: [ADA, BEN],
      }),
    );
    expect(root.textContent).toContain("Ada Stone: Chicken");
    expect(root.textContent).not.toContain("No answer");
  });
});
