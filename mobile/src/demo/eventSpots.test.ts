import type { EventDetail } from "@/data/backend";
import { LATE_ANSWER, LATE_COUNTS } from "@/shared/spots";

import { createDemoBackend } from "./backend";
import { createDemoSpots, type SpotFacts } from "./eventSpots";
import { SEED_PASSWORD } from "./seedPeople";

const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const GROUP_B = "c0000000-0000-0000-0000-00000000000b";
const CANOE = "e0000000-0000-0000-0000-00000000000c";
const CRAFTS = "e0000000-0000-0000-0000-00000000000d";

describe("the demo's full event", () => {
  async function signedIn(email: string) {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const read = async (group: string, id: string) => {
      const detail = (await backend.event(viewer, group, id, null)) as EventDetail;
      if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
      return { event: detail.event, replies: detail.replies };
    };
    return { backend, viewer, read };
  }

  it("puts a new Going behind everyone waiting, off Going, and takes them off again", async () => {
    const { backend, viewer, read } = await signedIn("henry.mockingham@example.test");
    const { event } = await read(GROUP_B, CANOE);
    expect(await backend.setReply(viewer, event, "yes")).toEqual({ ok: true });
    const { replies } = await read(GROUP_B, CANOE);
    expect(replies.going).toBe(3);
    expect(replies.waitingIds).toEqual([viewer.userId]);
    expect(replies.waiting?.size).toBe(3);
    expect(replies.spots?.positions).toMatchObject([{ first_name: "Henry", position: 3 }]);
    await backend.setReply(viewer, event, "no");
    expect((await read(GROUP_B, CANOE)).replies.waiting?.size).toBe(2);
  });

  it("keeps a member's Going out once replies are closed, and takes their Can't go", async () => {
    const { backend, viewer, read } = await signedIn("ava.sampleton@example.test");
    const { event } = await read(GROUP_A, CRAFTS);
    expect(await backend.setReply(viewer, event, "yes")).toEqual({ ok: false, message: LATE_ANSWER });
    expect(await backend.setReply(viewer, event, "no")).toEqual({ ok: true });
  });
});

describe("the demo's spots", () => {
  /** Households are the part of an id before the dash. */
  function spotsOf(going: string[], seeded: string[], over: Partial<SpotFacts> = {}) {
    return createDemoSpots({
      settings: () => ({ spot_limit: 3, reply_by: null }),
      going: () => going,
      holderOf: (id) => id.split("-")[0],
      othersOf: () => 0,
      seededWaiting: () => seeded,
      ...over,
    });
  }
  const save = { ids: ["a"], next: "yes" as const, held: () => "yes" as const, holder: "a", isHostsOwn: false };
  const counts = (othersTo: number) => ({ othersFrom: 0, othersTo, rises: othersTo > 0 });

  it("moves in the first answer that fits when room opens, past one that doesn't", () => {
    const going = ["a", "b", "c", "d-1", "d-2", "e"];
    const spots = spotsOf(going, []);
    spots.place("day", ["d-1", "d-2"]);
    spots.place("day", ["e"]);
    expect([...spots.positions("day")]).toEqual([["d-1", 1], ["d-2", 1], ["e", 2]]);
    going.splice(going.indexOf("c"), 1);
    expect([...spots.positions("day")]).toEqual([["d-1", 1], ["d-2", 1]]);
    expect(spots.taken("day")).toBe(3);
  });

  it("refuses others past the spots left, and says how many are", () => {
    const spots = spotsOf(["a", "b"], []);
    expect(spots.refusal("day", { ...save, counts: counts(1) })).toBeNull();
    expect(spots.refusal("day", { ...save, counts: counts(2) })).toBe("Only 1 spot is left.");
    expect(spotsOf(["a", "b", "c"], []).refusal("day", { ...save, counts: counts(1) })).toBe("No spots are left.");
  });

  it("refuses a late Going and a late rise, but not a host's own", () => {
    const spots = spotsOf(["a"], [], { settings: () => ({ spot_limit: null, reply_by: "2020-01-01T00:00:00Z" }) });
    expect(spots.refusal("day", { ...save, held: () => null, counts: counts(0) })).toBe(LATE_ANSWER);
    expect(spots.refusal("day", { ...save, counts: counts(1) })).toBe(LATE_COUNTS);
    expect(spots.refusal("day", { ...save, counts: counts(0) })).toBeNull();
    expect(spots.refusal("day", { ...save, held: () => null, counts: counts(1), isHostsOwn: true })).toBeNull();
  });
});
