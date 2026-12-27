import type { Event, Viewer } from "@/data/types";
import { coverOf } from "@/shared/coverPhoto";

import { createDemoCoverPhoto, demoCover } from "./coverPhoto";

const viewer = { userId: "u1" } as Viewer;
const event = { id: "e1", group_id: "g1", start_time: "2999-01-01T00:00:00.000Z", series_id: null, ...demoCover("e1", "wide", null) } as Event;

describe("the demo's cover photos", () => {
  it("shows a saved photo and drops a removed one", async () => {
    const events = [event];
    const { backend, links } = createDemoCoverPhoto(events, "America/New_York");
    expect(await backend.saveCoverPhoto(viewer, "g1", "e1", { jpeg: new Uint8Array([1, 2, 3]).buffer, shape: "card" }, "A card")).toEqual({ ok: true });
    const saved = coverOf(events[0])!;
    expect(saved).toMatchObject({ shape: "card", description: "A card" });
    expect(links([saved.url]).get(saved.url)).toBe("data:image/jpeg;base64,AQID");
    expect(await backend.removeCoverPhoto(viewer, "g1", "e1")).toEqual({ ok: true });
    expect(coverOf(events[0])).toBeNull();
  });

  it("describes only the photo the form showed, in the event's own group", async () => {
    const events = [event];
    const { backend } = createDemoCoverPhoto(events, "America/New_York");
    expect((await backend.describeCoverPhoto(viewer, "g1", "e1", "another", "x")).ok).toBe(false);
    expect((await backend.describeCoverPhoto(viewer, "g2", "e1", event.cover_photo_url!, "x")).ok).toBe(false);
    expect((await backend.describeCoverPhoto(viewer, "g1", "e1", event.cover_photo_url!, "x")).ok).toBe(true);
    expect(events[0].cover_photo_description).toBe("x");
  });
});
