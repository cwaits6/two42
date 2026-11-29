import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PrayerWallRow } from "@/lib/types";

vi.mock("@/components/prayer/savePrayerResponse", () => ({ savePrayerResponse: async () => ({ error: null }) }));
const { HomePrayerCard } = await import("@/components/groups/home/HomePrayerCard");

const request: PrayerWallRow = {
  id: "r1",
  group_id: "g1",
  body: "Pray for a steady week.",
  is_anonymous: false,
  is_answered: false,
  created_at: new Date().toISOString(),
  mine: false,
  first_name: "Ada",
  last_name: "Author",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  praying_count: 0,
  i_am_praying: false,
  audience: "group",
  can_moderate: false,
};

const render = (r: PrayerWallRow) =>
  renderToStaticMarkup(createElement(HomePrayerCard, { request: r, userId: "u1", groupId: "g1" }));

describe("HomePrayerCard", () => {
  it("marks a request shared with the prayer team, and only that one", () => {
    expect(render({ ...request, audience: "prayer_team" })).toContain("Prayer team");
    expect(render(request)).not.toContain("Prayer team");
  });
});
