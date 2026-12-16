import data from "emojibase-data/en/data.json";
import messages from "emojibase-data/en/messages.json";

import { singleEmoji } from "@/shared/announcementResponses";
import { DEFAULT_REACTIONS } from "@/shared/reactionUsage";

import {
  buildEmojiCategories,
  inTone,
  newestEmojiVersion,
  parseSkinTone,
  searchEmoji,
  type EmojiEntry,
} from "./emojiList";

const entries = data as readonly EmojiEntry[];
const all = buildEmojiCategories(entries, messages.groups, 17);
const emoji = (categories = all) => categories.flatMap((c) => c.emoji);

describe("the picker's emoji list", () => {
  it("groups every emoji under the nine standard categories, in order, each with a name", () => {
    expect(all.map((c) => c.name)).toEqual([
      "Smileys & emotion",
      "People & body",
      "Animals & nature",
      "Food & drink",
      "Travel & places",
      "Activities",
      "Objects",
      "Symbols",
      "Flags",
    ]);
    expect(emoji().length).toBeGreaterThan(1800);
    expect(new Set(emoji().map((e) => e.emoji)).size).toBe(emoji().length);
  });

  it("names each emoji, for VoiceOver and for search", () => {
    expect(emoji().find((e) => e.emoji === "🎉")).toMatchObject({ name: "party popper" });
    expect(emoji().every((e) => e.name.length > 0)).toBe(true);
  });

  it("offers only emoji a reaction can store, and every default of the row", () => {
    expect(emoji().filter((e) => singleEmoji(e.emoji) !== e.emoji)).toEqual([]);
    const offered = new Set(emoji().map((e) => e.emoji));
    expect(DEFAULT_REACTIONS.filter((e) => !offered.has(e))).toEqual([]);
  });

  it("leaves out skin tones and letters, which are parts of an emoji", () => {
    const offered = new Set(emoji().map((e) => e.emoji));
    expect(offered.has("🏽")).toBe(false);
    expect(offered.has("🇦")).toBe(false);
  });

  it("leaves out emoji newer than the phone can draw", () => {
    const older = buildEmojiCategories(entries, messages.groups, 14);
    expect(emoji(older).length).toBeLessThan(emoji().length);
    // Shaking face arrived in Emoji 15.
    expect(emoji().some((e) => e.emoji === "🫨")).toBe(true);
    expect(emoji(older).some((e) => e.emoji === "🫨")).toBe(false);
    expect(emoji(older).some((e) => e.emoji === "👍")).toBe(true);
  });
});

describe("skin tones", () => {
  const thumbsUp = () => emoji().find((e) => e.emoji === "👍")!;

  it("keeps each emoji's variant in every tone, named for the tone", () => {
    expect(thumbsUp().skins?.[3]).toEqual({ emoji: "👍🏽", name: "thumbs up: medium skin tone" });
    expect(Object.keys(thumbsUp().skins ?? {})).toEqual(["1", "2", "3", "4", "5"]);
    expect(emoji().find((e) => e.emoji === "🎉")?.skins).toBeUndefined();
  });

  it("offers each variant as the chosen tone, in its category and in search", () => {
    expect(inTone(thumbsUp(), 3)).toMatchObject({ emoji: "👍🏽", name: "thumbs up: medium skin tone" });
    expect(inTone(thumbsUp(), 0).emoji).toBe("👍");
    expect(searchEmoji(all, "thumbs up").map((e) => inTone(e, 3).emoji)).toContain("👍🏽");
    const party = emoji().find((e) => e.emoji === "🎉")!;
    expect(inTone(party, 3)).toBe(party);
  });

  it("checks each variant as it checks the emoji: one storable emoji the phone can draw", () => {
    const variants = emoji().flatMap((e) => Object.values(e.skins ?? {}).map((skin) => skin.emoji));
    expect(variants.length).toBeGreaterThan(1000);
    expect(variants.filter((v) => singleEmoji(v) !== v)).toEqual([]);
    // Handshake in one tone arrived in Emoji 14; the plain handshake is older.
    const handshake = (categories: typeof all) => emoji(categories).find((e) => e.emoji === "🤝");
    expect(handshake(all)?.skins?.[3]?.emoji).toBe("🤝🏽");
    expect(handshake(buildEmojiCategories(entries, messages.groups, 13.1))?.skins).toBeUndefined();
  });

  it("leaves out variants that mix two tones", () => {
    const handshake = emoji().find((e) => e.emoji === "🤝")!;
    expect(Object.values(handshake.skins ?? {}).map((skin) => skin.emoji)).toEqual(["🤝🏻", "🤝🏼", "🤝🏽", "🤝🏾", "🤝🏿"]);
  });

  it("reads a stored tone, and falls back to the default for anything else", () => {
    expect(parseSkinTone("3")).toBe(3);
    for (const raw of [null, undefined, "", "0", "6", "-1", "3.0", " 3", "medium"]) expect(parseSkinTone(raw)).toBe(0);
  });
});

describe("searchEmoji", () => {
  it("finds by name, whatever the case", () => {
    expect(searchEmoji(all, "Party Popper").map((e) => e.emoji)).toEqual(["🎉"]);
  });

  it("finds by keyword, and lists the emoji named for the word first", () => {
    const found = searchEmoji(all, "heart");
    expect(found.length).toBeGreaterThan(10);
    const firstByKeyword = found.findIndex((e) => !e.name.includes("heart"));
    expect(found.slice(firstByKeyword).every((e) => !e.name.includes("heart"))).toBe(true);
    expect(searchEmoji(all, "celebrate").map((e) => e.emoji)).toContain("🎉");
  });

  it("finds nothing for no words, or for words no emoji has", () => {
    expect(searchEmoji(all, "  ")).toEqual([]);
    expect(searchEmoji(all, "zzzzqq")).toEqual([]);
  });
});

describe("newestEmojiVersion", () => {
  it.each([
    ["ios", "26.4", 17],
    ["ios", "26.0", 16],
    ["ios", "18.4.1", 16],
    ["ios", "18.3", 15.1],
    ["ios", "17.10", 15.1],
    ["ios", "16.4", 15],
    ["ios", "15.1", 13.1],
    ["ios", "13.0", 13],
    ["android", 36, 16],
    ["android", 34, 15],
    ["android", 31, 13.1],
    ["android", 30, 13],
    ["android", 29, 12],
    ["android", 27, 5],
    ["android", 24, 3],
    ["web", "1", 13],
    ["ios", "unknown", 13],
  ] as const)("on %s %s is Emoji %s", (os, version, expected) => {
    expect(newestEmojiVersion(os, version)).toBe(expected);
  });
});
