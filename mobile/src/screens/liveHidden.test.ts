import type { LiveDirectoryOn } from "@/shared/livePlan";

import { withHidden } from "./liveHidden";

const live: LiveDirectoryOn = {
  mode: "live",
  unavailable: false,
  people: { p1: { birthday: { state: "shown", value: { month: 3, day: 14 } } }, p2: { birthday: { state: "empty" } } },
  households: { h1: { anniversary: { state: "shown", value: { month: 6, day: 1, year: null } }, address: { state: "empty" } } },
  children: {},
  canHide: { person: "p1", household: "h1" },
};

describe("withHidden", () => {
  it("hides the viewer's own birthday and no one else's", () => {
    const next = withHidden(live, "birthday");
    expect(next.people.p1.birthday).toEqual({ state: "hidden" });
    expect(next.people.p2).toBe(live.people.p2);
    expect(next.households).toBe(live.households);
  });

  it("hides one household detail and keeps the other", () => {
    const next = withHidden(live, "anniversary");
    expect(next.households.h1).toEqual({ anniversary: { state: "hidden" }, address: { state: "empty" } });
  });

  it("changes nothing for a viewer who may not hide it", () => {
    const viewer = { ...live, canHide: { person: null, household: null } };
    expect(withHidden(viewer, "birthday")).toBe(viewer);
    expect(withHidden(viewer, "address")).toBe(viewer);
  });
});
