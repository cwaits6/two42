import { notifies, type Body } from "./content";

const TARGET = "a0000000-0000-4000-8000-000000000001";

describe("which rows ask for a push", () => {
  it("a new message does, a mention in it included", () => {
    expect(notifies({ k: "text", text: "Dinner at six", mentions: [] })).toBe(true);
    expect(notifies({ k: "text", text: "@Ann see you", mentions: [TARGET] })).toBe(true);
  });

  it.each<Body>([
    { k: "edit", target: TARGET, text: "Dinner at seven", mentions: [TARGET] },
    { k: "delete", target: TARGET },
    { k: "reaction", target: TARGET, emoji: "👍", on: true },
    { k: "seen", target: TARGET },
    { k: "typing" },
    { k: "name", name: "Meal train" },
  ])("$k never does", (body) => {
    expect(notifies(body)).toBe(false);
  });
});
