import { beforeEach, describe, expect, it, vi } from "vitest";

const uploadImage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/storage/upload", () => ({ uploadImage }));
vi.spyOn(console, "log").mockImplementation(() => {});

const { removeCoverPhoto, saveCoverDescription, saveCoverPhoto } = await import("./coverPhotoActions");

type Client = Parameters<typeof saveCoverPhoto>[0];
const EVENT = { id: "e1", groupId: "g1" };
const FILE = new File(["x"], "cover.jpg");
const PHOTO = { picked: FILE, shape: "card" as const, description: "An oak" };

let steps: string[];
let written: { change: unknown; filters: [string, string][] }[];
let result: { data: { id: string }[] | null; error: { code: string } | null };
const fetched = vi.fn();

const supabase = {
  from: () => ({
    update: (change: unknown) => {
      const filters: [string, string][] = [];
      const chain = {
        eq: (column: string, value: string) => {
          filters.push([column, value]);
          return chain;
        },
        select: async () => {
          steps.push("update");
          written.push({ change, filters });
          return result;
        },
      };
      return chain;
    },
  }),
} as unknown as Client;

beforeEach(() => {
  steps = [];
  written = [];
  result = { data: [{ id: "e1" }], error: null };
  uploadImage.mockReset().mockImplementation(async (_file: File, _type: string, path: string) => {
    steps.push("upload");
    return `https://x/${path}.jpg`;
  });
  fetched.mockReset().mockImplementation(async () => {
    steps.push("clean-up");
    return { ok: true };
  });
  vi.stubGlobal("fetch", fetched);
});

describe("saveCoverPhoto", () => {
  it("uploads under the event with a new name each time, then changes all three columns, then cleans up", async () => {
    expect(await saveCoverPhoto(supabase, EVENT, PHOTO)).toEqual({ ok: true });
    await saveCoverPhoto(supabase, EVENT, PHOTO);
    expect(steps.slice(0, 3)).toEqual(["upload", "update", "clean-up"]);
    const [first, second] = uploadImage.mock.calls;
    expect(first.slice(0, 2)).toEqual([FILE, "event"]);
    expect(first[2]).toMatch(/^events\/e1\/[0-9a-f-]{36}$/);
    expect(second[2]).not.toBe(first[2]);
    expect(written[0]).toEqual({
      change: { cover_photo_url: `https://x/${first[2]}.jpg`, cover_photo_shape: "card", cover_photo_description: "An oak" },
      filters: [["id", "e1"], ["group_id", "g1"]],
    });
    expect(fetched).toHaveBeenCalledWith("/api/events/photos/clean-up", { method: "POST", keepalive: true });
  });

  it("changes nothing on the event when the upload fails", async () => {
    uploadImage.mockRejectedValue(new Error("offline"));
    expect(await saveCoverPhoto(supabase, EVENT, PHOTO)).toEqual({ ok: false });
    expect(written).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("fails when the event can't be written, or matches no row", async () => {
    result = { data: null, error: { code: "EC002" } };
    expect(await saveCoverPhoto(supabase, EVENT, PHOTO)).toEqual({ ok: false, code: "EC002" });
    result = { data: [], error: null };
    expect((await saveCoverPhoto(supabase, EVENT, PHOTO)).ok).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("is saved even when the clean-up fails, which the nightly job makes up for", async () => {
    fetched.mockRejectedValue(new Error("offline"));
    expect(await saveCoverPhoto(supabase, EVENT, PHOTO)).toEqual({ ok: true });
  });
});

describe("removeCoverPhoto", () => {
  it("clears all three columns in one write, then cleans up", async () => {
    expect(await removeCoverPhoto(supabase, EVENT)).toEqual({ ok: true });
    expect(written.map((w) => w.change)).toEqual([
      { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null },
    ]);
    expect(steps).toEqual(["update", "clean-up"]);
  });

  it("removes no file when the write fails", async () => {
    result = { data: [], error: null };
    expect((await removeCoverPhoto(supabase, EVENT)).ok).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("saveCoverDescription", () => {
  it("writes the words only while the event has the photo they are about", async () => {
    expect(await saveCoverDescription(supabase, EVENT, "https://x/a.jpg", null)).toEqual({ ok: true });
    expect(written).toEqual([
      {
        change: { cover_photo_description: null },
        filters: [["id", "e1"], ["group_id", "g1"], ["cover_photo_url", "https://x/a.jpg"]],
      },
    ]);
    expect(fetched).not.toHaveBeenCalled();
  });
});
