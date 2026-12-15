import { describe, expect, it } from "vitest";
import { singleEmoji, tallyReactions, toggleReaction } from "./announcementResponses";
import { DEFAULT_REACTIONS } from "./reactions/mostUsed";

describe("singleEmoji", () => {
  it.each(["👍", "❤️", "🙏🏽", "👨‍👩‍👧‍👦", "🇺🇸", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "1️⃣", "☀️", " 🎉 ", ...DEFAULT_REACTIONS])(
    "takes %s",
    (emoji) => {
      expect(singleEmoji(emoji)).toBe(emoji.trim());
    },
  );

  it.each(["", " ", "a", "ok", "👍👍", "👍 yes", "I'll be there", "1", "#", "👍‍", "🇺", "🏽"])("refuses %j", (text) => {
    expect(singleEmoji(text)).toBeNull();
  });

  it("refuses a long run of tag characters followed by text without stalling", () => {
    expect(singleEmoji(`🎉${"\u{E0061}".repeat(60)}x`)).toBeNull();
  });

  it("refuses a joined sequence longer than the database holds", () => {
    expect(singleEmoji(Array(9).fill("👩").join("‍"))).toBeNull();
  });
});

describe("tallyReactions", () => {
  const rows = [
    { announcement_id: "a1", profile_id: "ann", emoji: "👍" },
    { announcement_id: "a1", profile_id: "me", emoji: "🎉" },
    { announcement_id: "a1", profile_id: "me", emoji: "👍" },
    { announcement_id: "a2", profile_id: "ben", emoji: "👍" },
  ];
  const names: Record<string, string> = { ann: "Ann Able" };

  it("counts per emoji in each announcement, in the order first used, naming the viewer You", () => {
    expect(tallyReactions(rows, "me", (id) => names[id] ?? "A member")).toEqual({
      a1: [
        { emoji: "👍", count: 2, mine: true, names: ["Ann Able", "You"] },
        { emoji: "🎉", count: 1, mine: true, names: ["You"] },
      ],
      a2: [{ emoji: "👍", count: 1, mine: false, names: ["A member"] }],
    });
  });
});

describe("toggleReaction", () => {
  const tallies = [
    { emoji: "👍", count: 2, mine: true, names: ["Ann Able", "You"] },
    { emoji: "🎉", count: 1, mine: true, names: ["You"] },
    { emoji: "🙏", count: 1, mine: false, names: ["Ben"] },
  ];

  it("adds the viewer to an emoji others used", () => {
    expect(toggleReaction(tallies, "🙏")[2]).toEqual({ emoji: "🙏", count: 2, mine: true, names: ["Ben", "You"] });
  });

  it("adds an emoji nobody used", () => {
    expect(toggleReaction(tallies, "😂")[3]).toEqual({ emoji: "😂", count: 1, mine: true, names: ["You"] });
  });

  it("removes only the viewer", () => {
    expect(toggleReaction(tallies, "👍")[0]).toEqual({ emoji: "👍", count: 1, mine: false, names: ["Ann Able"] });
  });

  it("keeps a member whose own name is You", () => {
    const shared = [{ emoji: "👍", count: 2, mine: true, names: ["You", "You"] }];
    expect(toggleReaction(shared, "👍")).toEqual([{ emoji: "👍", count: 1, mine: false, names: ["You"] }]);
  });

  it("drops an emoji nobody is left on", () => {
    expect(toggleReaction(tallies, "🎉").map((t) => t.emoji)).toEqual(["👍", "🙏"]);
  });
});
