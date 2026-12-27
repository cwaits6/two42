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

describe("a cover photo downloaded for a copy", () => {
  it("shows the first event's picture as the copy's own file", async () => {
    const first = { ...event, cover_photo_url: null } as Event;
    const events = [first, { ...first, id: "e2" } as Event];
    const { backend, links } = createDemoCoverPhoto(events, "America/New_York");
    await backend.saveCoverPhoto(viewer, "g1", "e1", { jpeg: new Uint8Array([1, 2, 3]).buffer, shape: "wide" }, null);
    const { uri, jpeg } = await backend.coverFile(events[0].cover_photo_url!);
    await backend.saveCoverPhoto(viewer, "g1", "e2", { jpeg, shape: "wide" }, null);
    expect(events[1].cover_photo_url).not.toBe(events[0].cover_photo_url);
    expect(links([events[1].cover_photo_url!]).get(events[1].cover_photo_url!)).toBe(uri);
    await expect(backend.coverFile("https://x/none.jpg")).rejects.toThrow();
  });
});
