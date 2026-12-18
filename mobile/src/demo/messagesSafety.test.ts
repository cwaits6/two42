import type { Viewer } from "@/data/types";

import { createDemoSafety } from "./messagesSafety";

const me = { userId: "me" } as Viewer;
const other = { userId: "other" } as Viewer;
const report = { messageId: "m1", text: "Hi", note: null, earlier: [], photoCount: 2 };

describe("the demo's report and block", () => {
  it("takes a report once, opening its photos", async () => {
    const safety = createDemoSafety();
    const photo = jest.fn(async () => "file:///a.jpg");
    await expect(safety.reportMessage(me, report, [photo, async () => null])).resolves.toEqual({ ok: true, photosNotSent: 1 });
    await expect(safety.reportMessage(me, report, [photo])).resolves.toEqual({ ok: true, photosNotSent: 0 });
    expect(safety.reports()).toEqual([{ reporterId: "me", report, photosSent: 1 }]);
    expect(photo).toHaveBeenCalledTimes(1);
  });

  it("keeps each viewer's blocks to themselves", async () => {
    const safety = createDemoSafety();
    await safety.blockPerson(me, "p1");
    await safety.blockPerson(me, "p1");
    expect(await safety.blockedPeople(me)).toEqual(["p1"]);
    expect(await safety.blockedPeople(other)).toEqual([]);
    await safety.unblockPerson(me, "p1");
    expect(await safety.blockedPeople(me)).toEqual([]);
    expect((await safety.blockPerson(me, "me")).ok).toBe(false);
  });
});
