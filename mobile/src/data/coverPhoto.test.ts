import type { SupabaseClient } from "@supabase/supabase-js";

import { CANCELLED_EDIT } from "@/shared/cancelled";

import { ReadError } from "./backend";
import { attachCovers, createSupabaseCoverPhoto, withCovers } from "./coverPhoto";
import { createSupabaseEventTell } from "./eventTell";
import { createSupabaseEventWrites } from "./eventWrites";
import { type Answer, dropped, ok, recordingClient, refused, respond } from "./testing/recordingClient";
import type { Event, Viewer } from "./types";

jest.mock("expo-crypto", () => ({ randomUUID: () => "11111111-2222-3333-4444-555555555555" }));
const mockDownload = jest.fn();
jest.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: Object.assign(function (this: { path: string }, folder: string, name: string) { this.path = `${folder}/${name}`; }, { downloadFileAsync: (...args: unknown[]) => mockDownload(...args) }),
}));
jest.mock("@/config", () => ({ webUrl: (path: string) => `https://web.test${path}` }));
const mockLogs: unknown[][] = [];
jest.mock("@/log", () => ({
  logError: (...args: unknown[]) => (mockLogs.push(args), "ref-1"),
  logWarn: (...args: unknown[]) => (mockLogs.push(args), "ref-2"),
}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const EVENT = "bbbbbbbb-0000-4000-8000-000000000001";
const viewer = { userId: "u1", orgId: ORG, timeZone: "America/New_York" } as Viewer;
const KEY = `${ORG}/events/${EVENT}/11111111-2222-3333-4444-555555555555.jpg`;
const publicUrl = (key: string) => `https://project.supabase.co/storage/v1/object/public/event-images/${key}`;
const jpeg = new ArrayBuffer(4);
const WORDS = "A table set for ten";

function setup({ events = ok([{ id: EVENT }]), org = ok(ORG), uploadError = null }: { events?: Answer | Answer[]; org?: Answer; uploadError?: unknown } = {}) {
  const { client, queries } = recordingClient({ events }, { rpc: { app_request_org_id: org } });
  const upload = jest.fn(async (..._args: unknown[]) => ({ error: uploadError }));
  const remove = jest.fn();
  const from = jest.fn((_bucket: string) => ({ upload, remove, getPublicUrl: (key: string) => ({ data: { publicUrl: publicUrl(key) } }) }));
  Object.assign(client, { storage: { from } });
  return { client: client as SupabaseClient, covers: createSupabaseCoverPhoto(client), queries, upload, remove, from };
}

/** Lets a clean-up nobody waits for reach the network. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let web: ReturnType<typeof respond>;

beforeEach(() => {
  mockLogs.length = 0;
  web = respond(200, { ok: true });
});

describe("saving a cover photo", () => {
  it("uploads a new file under the church and the event, then writes all three columns together", async () => {
    const { covers, queries, upload, from } = setup();
    expect(await covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "card" }, WORDS)).toEqual({ ok: true });
    expect(from).toHaveBeenCalledWith("event-images");
    expect(upload).toHaveBeenCalledWith(KEY, jpeg, { contentType: "image/jpeg", upsert: false, cacheControl: "3600" });
    expect(queries.events).toEqual([
      [
        ["update", { cover_photo_url: publicUrl(KEY), cover_photo_shape: "card", cover_photo_description: WORDS }],
        ["eq", "org_id", ORG],
        ["eq", "group_id", "g1"],
        ["eq", "id", EVENT],
        ["select", "id"],
      ],
    ]);
  });

  it("then has the web app delete the file it replaced", async () => {
    await setup().covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, null);
    await settle();
    expect(web).toHaveBeenCalledTimes(1);
    expect(web.mock.calls[0][0]).toBe("https://web.test/api/events/photos/clean-up");
    expect(web.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer token" } });
    expect(web.mock.calls[0][1]?.body).toBeUndefined();
  });

  it("is saved even when the clean-up is refused", async () => {
    respond(503, { error: "Unavailable" });
    expect(await setup().covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, null)).toEqual({ ok: true });
    await settle();
    expect(mockLogs).toHaveLength(1);
  });

  it("changes no column when the upload fails or the church can't be resolved", async () => {
    for (const failing of [setup({ uploadError: { message: "no" } }), setup({ org: ok(null) }), setup({ org: refused })]) {
      expect(await failing.covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, null)).toEqual({
        ok: false,
        message: "Couldn't upload the photo. Try again.",
      });
      expect(failing.queries.events).toBeUndefined();
    }
  });

  it("keeps the new file when the write fails, since it may have landed", async () => {
    for (const events of [refused, [ok([]), ok(null)]]) {
      const { covers, remove } = setup({ events });
      expect(await covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, null)).toEqual({
        ok: false,
        message: "Couldn't upload the photo. Try again.",
      });
      expect(remove).not.toHaveBeenCalled();
    }
    await settle();
    expect(web).not.toHaveBeenCalled();
  });

  it("says when the event was cancelled meanwhile", async () => {
    const { covers } = setup({ events: { data: null, error: { code: "EC002" } } });
    expect(await covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, null)).toEqual({ ok: false, message: CANCELLED_EDIT });
  });

  it("logs no address and no description", async () => {
    await setup({ events: refused }).covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, WORDS);
    await setup({ uploadError: { message: "no" } }).covers.saveCoverPhoto(viewer, "g1", EVENT, { jpeg, shape: "wide" }, WORDS);
    await setup({ events: refused }).covers.describeCoverPhoto(viewer, "g1", EVENT, publicUrl(KEY), WORDS);
    expect(mockLogs.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(mockLogs)).not.toMatch(/event-images|\.jpg|A table set/);
  });
});

describe("a description on its own", () => {
  it("changes that column, and only while the event has the photo the form showed", async () => {
    const { covers, queries } = setup();
    expect(await covers.describeCoverPhoto(viewer, "g1", EVENT, "stored-url", WORDS)).toEqual({ ok: true });
    expect(queries.events[0]).toEqual([
      ["update", { cover_photo_description: WORDS }],
      ["eq", "org_id", ORG],
      ["eq", "group_id", "g1"],
      ["eq", "id", EVENT],
      ["eq", "cover_photo_url", "stored-url"],
      ["select", "id"],
    ]);
    const gone = setup({ events: [ok([]), ok(null)] });
    expect(await gone.covers.describeCoverPhoto(viewer, "g1", EVENT, "stored-url", WORDS)).toEqual({
      ok: false,
      message: "Couldn't save the event. Try again.",
    });
  });
});

describe("removing a cover photo", () => {
  it("clears the three columns in one write, then cleans up", async () => {
    const { covers, queries, remove } = setup();
    expect(await covers.removeCoverPhoto(viewer, "g1", EVENT)).toEqual({ ok: true });
    expect(queries.events[0][0]).toEqual(["update", { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null }]);
    expect(remove).not.toHaveBeenCalled();
    await settle();
    expect(web).toHaveBeenCalledTimes(1);
  });

  it("fails without cleaning up when no row matched", async () => {
    const { covers } = setup({ events: [ok([]), ok(null)] });
    expect(await covers.removeCoverPhoto(viewer, "g1", EVENT)).toEqual({ ok: false, message: "Couldn't remove the photo. Try again." });
    await settle();
    expect(web).not.toHaveBeenCalled();
  });
});

describe("deleting an event", () => {
  const tell = { note: null, requestId: "r1" };
  const paths = () => web.mock.calls.map(([url]) => url.replace("https://web.test", ""));

  it("cleans up its photo, with nobody told", async () => {
    await createSupabaseEventWrites(setup().client).deleteEvent(viewer, "g1", EVENT);
    await settle();
    expect(paths()).toEqual(["/api/events/photos/clean-up"]);
  });

  it("cleans up its photo, with people told, and not after one date", async () => {
    const { client } = setup();
    await createSupabaseEventTell(client).actAndTell(viewer, { action: "delete", eventId: EVENT, date: "2027-01-10" }, tell, "no");
    await settle();
    expect(paths()).toEqual([`/api/events/${EVENT}/act`]);
    await createSupabaseEventTell(client).actAndTell(viewer, { action: "delete", eventId: EVENT }, tell, "no");
    await settle();
    expect(paths().slice(1)).toEqual([`/api/events/${EVENT}/act`, "/api/events/photos/clean-up"]);
  });

  it("cleans up nothing when nothing was deleted", async () => {
    await createSupabaseEventWrites(setup({ events: ok([]) }).client).deleteEvent(viewer, "g1", EVENT);
    await settle();
    expect(web).not.toHaveBeenCalled();
  });
});

describe("a date saved on its own", () => {
  const photo = { cover_photo_url: "u", cover_photo_shape: "wide", cover_photo_description: WORDS };
  const none = { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
  const row = (id: string, series_id: string | null, cover: typeof photo | typeof none = none) => ({ id, series_id, ...cover }) as Event;

  it("shows its event's photo", () => {
    expect(withCovers([row("s1", null, photo), row("d1", "s1"), row("other", null)])).toEqual([
      row("s1", null, photo),
      row("d1", "s1", photo),
      row("other", null),
    ]);
  });

  it("reads the events that aren't among the rows, and adds none of them as a date", async () => {
    const { client, queries } = recordingClient({ events: ok([{ id: "s2", ...photo }]) });
    const rows = [row("s1", null), row("d1", "s1"), row("d2", "s2"), row("d3", "s2")];
    expect(await attachCovers(client, viewer, "g1", rows)).toEqual([row("s1", null), row("d1", "s1"), row("d2", "s2", photo), row("d3", "s2", photo)]);
    expect(queries.events).toEqual([
      [
        ["select", "id, cover_photo_url, cover_photo_shape, cover_photo_description"],
        ["eq", "org_id", ORG],
        ["eq", "group_id", "g1"],
        ["in", "id", ["s2"]],
      ],
    ]);
  });

  it("reads nothing more when every event is there, and shows no photo when the read fails", async () => {
    const held = recordingClient({});
    await attachCovers(held.client, viewer, "g1", [row("s1", null, photo), row("d1", "s1")]);
    expect(held.queries.events).toBeUndefined();
    const rows = [row("d2", "s2")];
    expect(await attachCovers(recordingClient({ events: refused }).client, viewer, "g1", rows)).toEqual(rows);
    expect(await attachCovers(recordingClient({ events: dropped }).client, viewer, "g1", [...rows, row("s1", null)])).toEqual([
      { ...rows[0], unreadParts: ["cover_photo_url", "cover_photo_shape", "cover_photo_description"] },
      row("s1", null),
    ]);
  });
});

describe("downloading a stored cover photo", () => {
  const signing = (signed: object) => {
    const { client, covers } = setup();
    Object.assign(client, { storage: { from: () => ({ createSignedUrls: async () => signed }) } });
    return covers;
  };
  const link = { data: [{ path: KEY, signedUrl: "https://signed/a", error: null }], error: null };

  it("gives the photo's own bytes and a file to show", async () => {
    mockDownload.mockResolvedValue({ uri: "file:///c.jpg", arrayBuffer: async () => jpeg });
    expect(await signing(link).coverFile(publicUrl(KEY))).toEqual({ uri: "file:///c.jpg", jpeg });
    expect(mockDownload).toHaveBeenCalledWith("https://signed/a", { path: "cache/cover-11111111-2222-3333-4444-555555555555.jpg" });
  });

  it("throws when the link or the download fails, and logs no address", async () => {
    await expect(signing({ data: null, error: { code: "500" } }).coverFile(publicUrl(KEY))).rejects.toThrow(ReadError);
    mockDownload.mockRejectedValue(new Error("offline"));
    await expect(signing(link).coverFile(publicUrl(KEY))).rejects.toThrow(ReadError);
    expect(JSON.stringify(mockLogs.map((args) => args[2]))).not.toContain("http");
  });
});
