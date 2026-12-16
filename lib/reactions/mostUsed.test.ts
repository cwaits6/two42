import { describe, expect, it } from "vitest";
import {
  DEFAULT_REACTIONS,
  parseUsage,
  reactionRow,
  reactionTotalLabel,
  recordUse,
  rowChoices,
  serializeUsage,
  usageKey,
  type ReactionUsage,
} from "./mostUsed";

const use = (emojis: string[], from: ReactionUsage = []) =>
  emojis.reduce<ReactionUsage>((usage, emoji, i) => recordUse(usage, emoji, 1000 + i), from);

describe("reactionRow", () => {
  it("is the six defaults, in order, for someone who has not reacted yet", () => {
    expect(reactionRow([])).toEqual(["❤️", "👍", "😂", "🙏", "😮", "😢"]);
  });

  it("moves an emoji the person uses to the front and fills the rest from the defaults", () => {
    expect(reactionRow(use(["🎉"]))).toEqual(["🎉", "❤️", "👍", "😂", "🙏", "😮"]);
  });

  it("does not repeat a default the person uses", () => {
    expect(reactionRow(use(["🙏"]))).toEqual(["🙏", "❤️", "👍", "😂", "😮", "😢"]);
  });

  it("puts the most used first", () => {
    expect(reactionRow(use(["🎉", "🔥", "🔥"])).slice(0, 2)).toEqual(["🔥", "🎉"]);
  });

  it("breaks a tie by the most recent use", () => {
    expect(reactionRow(use(["🎉", "🔥"])).slice(0, 2)).toEqual(["🔥", "🎉"]);
    expect(reactionRow(use(["🎉", "🔥", "🔥", "🎉"])).slice(0, 2)).toEqual(["🎉", "🔥"]);
  });

  it("keeps the top six once the person has used more than six", () => {
    const usage = use(["🥳", "🥳", "🔥", "🎉", "👏", "🙌", "💯", "✅"]);
    expect(reactionRow(usage)).toEqual(["🥳", "✅", "💯", "🙌", "👏", "🎉"]);
  });
});

describe("parseUsage", () => {
  it("reads back what was stored", () => {
    const usage = use(["🎉", "🔥", "🔥"]);
    expect(parseUsage(serializeUsage(usage))).toEqual(usage);
  });

  it.each([
    ["nothing stored", null],
    ["an empty value", ""],
    ["text that is not JSON", "{not json"],
    ["a value of another shape", '{"🎉":2}'],
    ["an entry of another shape", '[["🎉",2]]'],
    ["a count that is not a whole number above zero", '[["🎉",0,1000]]'],
    ["a time that is not a number", '[["🎉",2,"yesterday"]]'],
    ["an emoji that is not text", "[[7,2,1000]]"],
    ["the same emoji twice", '[["🎉",2,1000],["🎉",1,900]]'],
    ["text far longer than an emoji", JSON.stringify([["x".repeat(65), 1, 1000]])],
  ])("falls back to the defaults for %s", (_what, raw) => {
    expect(parseUsage(raw)).toEqual([]);
    expect(reactionRow(parseUsage(raw))).toEqual([...DEFAULT_REACTIONS]);
  });

  it("orders stored entries that were written out of order", () => {
    expect(reactionRow(parseUsage('[["🎉",1,1000],["🔥",3,900]]')).slice(0, 2)).toEqual(["🔥", "🎉"]);
  });
});

describe("recordUse", () => {
  it("counts each use and keeps when it last happened", () => {
    expect(use(["🎉", "🔥", "🎉"])).toEqual([
      ["🎉", 2, 1002],
      ["🔥", 1, 1001],
    ]);
  });

  it("keeps a bounded number of emoji, dropping the least used and oldest", () => {
    const many = Array.from({ length: 30 }, (_, i) => String.fromCodePoint(0x1f600 + i));
    const usage = use(many, use(["🎉", "🎉"]));
    expect(usage).toHaveLength(24);
    expect(usage[0][0]).toBe("🎉");
    expect(usage.map((u) => u[0])).toContain(many[29]);
    expect(usage.map((u) => u[0])).not.toContain(many[0]);
  });

  it("keeps a new emoji even when every kept one has been used more", () => {
    const many = Array.from({ length: 24 }, (_, i) => String.fromCodePoint(0x1f600 + i));
    let usage = use([...many, ...many]);
    for (let i = 0; i < 3; i++) usage = recordUse(usage, "🎉", 5000 + i);
    expect(usage).toHaveLength(24);
    expect(usage[0]).toEqual(["🎉", 3, 5002]);
    expect(usage.map((u) => u[0])).not.toContain(many[0]);
  });
});

describe("usageKey", () => {
  it("is different for each person", () => {
    expect(usageKey("ann")).not.toBe(usageKey("ben"));
  });
});

describe("rowChoices and reactionTotalLabel", () => {
  it("lists the row first, then the other emoji in use, each with its tally", () => {
    const inUse = [
      { emoji: "🥳", count: 1, mine: false, names: ["Ben"] },
      { emoji: "👍", count: 2, mine: false, names: ["Ben", "Ann"] },
    ];
    const choices = rowChoices(reactionRow([]), inUse);
    expect(choices.map((c) => c.emoji)).toEqual([...DEFAULT_REACTIONS, "🥳"]);
    expect(choices.map((c) => c.tally?.count ?? 0)).toEqual([0, 2, 0, 0, 0, 0, 1]);
    expect(reactionTotalLabel(inUse)).toBe("3 reactions");
  });

  it("says nothing of none and counts one in the singular", () => {
    expect(reactionTotalLabel([])).toBe("");
    expect(reactionTotalLabel([{ count: 1 }])).toBe("1 reaction");
  });
});
