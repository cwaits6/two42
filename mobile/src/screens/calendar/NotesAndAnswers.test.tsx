import { render, screen } from "@testing-library/react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import { NO_DETAILS, NO_HOST_DETAILS, type HostDetails } from "@/shared/answerDetails";
import type { EventQuestion } from "@/shared/questions";

import { NotesAndAnswers } from "./NotesAndAnswers";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));

const viewer = { userId: "u1", firstName: "Maya", preferredName: null, lastName: "Lopez", suffix: null, avatarUrl: null } as Viewer;
const person = (id: string, first_name: string, family_id: string | null = null) => ({
  id,
  first_name,
  last_name: "Stone",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  family_id,
});
const meal: EventQuestion = {
  id: "q1",
  kind: "choice",
  prompt: "Meal",
  is_required: true,
  choices: [
    { id: "c1", label: "Chicken" },
    { id: "c2", label: "Vegetarian" },
  ],
};
const ada = person("u2", "Ada", "f1");
const cy = person("u3", "Cy", "f1");

const summary = (host: Partial<HostDetails> | null, { foodNeeds = false, writers = [] as (typeof ada)[] } = {}): ReplySummary => ({
  going: 1,
  maybe: 0,
  goingNames: [ada],
  mine: null,
  household: [],
  host: { no: 0, noReply: 0, noNames: [], noReplyNames: [] },
  details: {
    asks: { questions: [meal], foodNeeds },
    own: NO_DETAILS,
    prefill: null,
    host: host && { ...NO_HOST_DETAILS, ...host },
    writers,
  },
});

describe("Notes and answers", () => {
  it("shows nothing to someone who isn't a host", async () => {
    await render(<NotesAndAnswers viewer={viewer} replies={summary(null)} />);
    expect(screen.toJSON()).toBeNull();
  });

  it("totals the choices, and puts a writer with no answer in their household's entry", async () => {
    const host = {
      notes: [{ profile_id: "u3", note: "We'll be late." }],
      choices: [{ profile_id: "u2", question_id: "q1", choice_id: "c1" }],
      totals: [{ choice_id: "c1", people: 8 }, { choice_id: "c2", people: 3 }],
    };
    await render(<NotesAndAnswers viewer={viewer} replies={summary(host, { writers: [cy] })} />);
    expect(screen.getByTestId("choice-totals")).toHaveTextContent("MealChicken 8 · Vegetarian 3");
    expect(screen.getByTestId("said-entry")).toHaveTextContent("Cy Stone: We'll be late.MealAda Stone: Chicken");
  });

  it("says No answer for someone going who chose nothing", async () => {
    await render(<NotesAndAnswers viewer={viewer} replies={summary({})} />);
    expect(screen.getByText("Ada Stone: No answer")).toBeTruthy();
  });

  it("lists food needs apart, only when the event asks for them", async () => {
    const host = { foodNeeds: [{ profile_id: "u2", food_needs: "No nuts" }] };
    const { rerender } = await render(<NotesAndAnswers viewer={viewer} replies={summary(host, { foodNeeds: true })} />);
    expect(screen.getByTestId("food-needs")).toHaveTextContent("Food needsAda Stone: No nuts");
    await rerender(<NotesAndAnswers viewer={viewer} replies={summary({}, { foodNeeds: true })} />);
    expect(screen.getByText("No food needs yet.")).toBeTruthy();
    await rerender(<NotesAndAnswers viewer={viewer} replies={summary(host)} />);
    expect(screen.queryByTestId("food-needs")).toBeNull();
  });
});
