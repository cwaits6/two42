import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReactionRow } from "./ReactionRow";
import { storedRow, storeUse } from "./useReactionUsage";

const render = (tallies: Parameters<typeof ReactionRow>[0]["tallies"] = [], busy = false) =>
  renderToStaticMarkup(
    createElement(ReactionRow, { tallies, personId: "me", busy, onToggle: async () => true }),
  );

const labels = (html: string) => [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);

function memoryStorage(seed: Record<string, string> = {}) {
  const held = new Map(Object.entries(seed));
  return {
    held,
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
  };
}

describe("ReactionRow", () => {
  it("offers the six defaults in order, then the picker, before the person's own are read", () => {
    expect(labels(render())).toEqual([
      "Reactions",
      "React with ❤️",
      "React with 👍",
      "React with 😂",
      "React with 🙏",
      "React with 😮",
      "React with 😢",
      "React with another emoji",
    ]);
  });

  it("shows counts on the row and adds the other emoji in use after it", () => {
    const html = render([
      { emoji: "🥳", count: 1, mine: false, names: ["Ben Baker"] },
      { emoji: "👍", count: 2, mine: true, names: ["Ann Able", "You"] },
    ]);
    expect(labels(html).slice(1, 9)).toEqual([
      "React with ❤️",
      "👍 2, remove your reaction",
      "React with 😂",
      "React with 🙏",
      "React with 😮",
      "React with 😢",
      "🥳 1, add your reaction",
      "React with another emoji",
    ]);
    expect(html).toContain('aria-pressed="true" aria-label="👍 2, remove your reaction"');
    expect(html).toContain("3 reactions");
  });

  it("holds every button still while a reaction is being saved", () => {
    const html = render([], true);
    expect(html.split('disabled=""').length - 1).toBe(7);
  });
});

describe("most-used emoji kept in the browser", () => {
  it("moves an emoji the person reacted with into their row", () => {
    const storage = memoryStorage();
    storeUse(() => storage, "me", "🎉", 1000);
    storeUse(() => storage, "me", "🔥", 2000);
    storeUse(() => storage, "me", "🎉", 3000);
    expect(storedRow(() => storage, "me")).toEqual(["🎉", "🔥", "❤️", "👍", "😂", "🙏"]);
  });

  it("keeps each person's own, so two people on one device don't mix", () => {
    const storage = memoryStorage();
    storeUse(() => storage, "ann", "🎉", 1000);
    expect(storedRow(() => storage, "ann")[0]).toBe("🎉");
    expect(storedRow(() => storage, "ben")).toEqual(["❤️", "👍", "😂", "🙏", "😮", "😢"]);
    expect([...storage.held.keys()]).toEqual(["two42.reactions.ann"]);
  });

  it("falls back to the defaults when what is stored can't be read", () => {
    const storage = memoryStorage({ "two42.reactions.me": "{not json" });
    expect(storedRow(() => storage, "me")).toEqual(["❤️", "👍", "😂", "🙏", "😮", "😢"]);
    storeUse(() => storage, "me", "🎉", 1000);
    expect(storedRow(() => storage, "me")[0]).toBe("🎉");
  });

  it("falls back to the defaults, and does not throw, where storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    expect(storedRow(blocked, "me")).toEqual(["❤️", "👍", "😂", "🙏", "😮", "😢"]);
    expect(() => storeUse(blocked, "me", "🎉", 1000)).not.toThrow();
  });
});
