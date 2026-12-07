import type { PrayerWallRow } from "@/data/types";

import { canDeleteRequest, canMarkAnswered, matchesPrayerSearch, prayerPost } from "./prayerRules";

const row = (over: Partial<PrayerWallRow> = {}): PrayerWallRow => ({
  id: "r1",
  group_id: "g1",
  body: "Pray for Ruth's scan on Thursday.",
  is_anonymous: false,
  is_answered: false,
  created_at: "2026-12-01T00:00:00Z",
  mine: false,
  first_name: "Zoe",
  last_name: "Dummyfield",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  praying_count: 0,
  i_am_praying: false,
  audience: "group",
  can_moderate: false,
  ...over,
});

describe("matchesPrayerSearch", () => {
  it("matches the request's words and the name it shows, ignoring case and surrounding spaces", () => {
    expect(matchesPrayerSearch(row(), "  SCAN ")).toBe(true);
    expect(matchesPrayerSearch(row(), "dummy")).toBe(true);
    expect(matchesPrayerSearch(row(), "picnic")).toBe(false);
  });

  it("matches everything when nothing is typed", () => {
    expect(matchesPrayerSearch(row(), "   ")).toBe(true);
  });

  it("finds an anonymous request by Anonymous, never by its author's name", () => {
    const anonymous = row({ is_anonymous: true, first_name: "Zoe", last_name: "Dummyfield" });
    expect(matchesPrayerSearch(anonymous, "zoe")).toBe(false);
    expect(matchesPrayerSearch(anonymous, "anonymous")).toBe(true);
  });
});

describe("prayer actions", () => {
  it.each([
    ["the author", row({ mine: true }), true, true],
    ["the author of an anonymous request", row({ mine: true, is_anonymous: true }), true, true],
    ["the author of a prayer team request", row({ mine: true, audience: "prayer_team" }), true, true],
    ["a moderator, on a whole-group request", row({ can_moderate: true }), false, true],
    ["a moderator, on a prayer team request", row({ can_moderate: true, audience: "prayer_team" }), false, false],
    ["anyone else", row(), false, false],
  ])("%s: mark answered %s, delete %s", (_, request, answered, remove) => {
    expect(canMarkAnswered(request)).toBe(answered);
    expect(canDeleteRequest(request)).toBe(remove);
  });
});

describe("prayerPost", () => {
  const team = { id: "t1", name: "Prayer Team" };

  it("sends no audience when the group has no prayer team", () => {
    expect(prayerPost(true, "prayer_team", null)).toEqual({ anonymous: true });
  });

  it("sends the chosen audience when the group has one", () => {
    expect(prayerPost(true, "group", team)).toEqual({ anonymous: true, shareWith: "group" });
  });

  it("never sends a prayer team request anonymously", () => {
    expect(prayerPost(true, "prayer_team", team)).toEqual({ anonymous: false, shareWith: "prayer_team" });
  });
});
