import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

const lists = {
  listOpenReports: vi.fn(),
  listRemovedReports: vi.fn(),
  listOpenContentReports: vi.fn(),
  listDeletedContentReports: vi.fn(),
};
const reportPhotoUrls = vi.fn();
const mintSignedUrls = vi.fn();

vi.mock("@/lib/messages/reports", () => ({
  listOpenReports: (...args: unknown[]) => lists.listOpenReports(...args),
  listRemovedReports: (...args: unknown[]) => lists.listRemovedReports(...args),
}));
vi.mock("@/lib/reports/contentReports", () => ({
  listOpenContentReports: (...args: unknown[]) => lists.listOpenContentReports(...args),
  listDeletedContentReports: (...args: unknown[]) => lists.listDeletedContentReports(...args),
}));
vi.mock("@/lib/messages/reportPhotos", () => ({ reportPhotoUrls: (...args: unknown[]) => reportPhotoUrls(...args) }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: (...args: unknown[]) => mintSignedUrls(...args) }));
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => null }));

const { loadAdminReports } = await import("./adminReports");

const client = {} as SupabaseClient<Database>;

beforeEach(() => {
  for (const list of Object.values(lists)) list.mockReset().mockResolvedValue([]);
  reportPhotoUrls.mockReset().mockResolvedValue({});
  mintSignedUrls.mockReset().mockImplementation(async (urls: string[]) => urls.map((url) => `signed:${url}`));
});

describe("loadAdminReports", () => {
  it("reads every list for the church it is given", async () => {
    lists.listOpenReports.mockResolvedValue([{ id: "r1", photo_count: 1 }]);
    reportPhotoUrls.mockResolvedValue({ r1: ["signed:0"] });
    const loaded = await loadAdminReports(client, "o1");
    for (const list of Object.values(lists)) expect(list.mock.calls[0].slice(0, 2)).toEqual([client, "o1"]);
    expect(reportPhotoUrls).toHaveBeenCalledWith("o1", [{ id: "r1", photo_count: 1 }]);
    expect(loaded).toMatchObject({ reports: [{ id: "r1" }], photos: { r1: ["signed:0"] } });
  });

  it.each(Object.keys(lists) as (keyof typeof lists)[])("is null when %s couldn't be read, and signs nothing", async (name) => {
    lists[name].mockResolvedValue(null);
    expect(await loadAdminReports(client, "o1")).toBeNull();
    expect(reportPhotoUrls).not.toHaveBeenCalled();
    expect(mintSignedUrls).not.toHaveBeenCalled();
  });

  it("links a profile's photo only while the profile still has it", async () => {
    lists.listOpenContentReports.mockResolvedValue([
      { id: "c1", photo_url: "one", has_photo: true },
      { id: "c2", photo_url: "two", has_photo: false },
      { id: "c3", photo_url: null, has_photo: false },
    ]);
    const loaded = await loadAdminReports(client, "o1");
    expect(mintSignedUrls).toHaveBeenCalledWith(["one"]);
    expect(loaded?.contentPhotos).toEqual({ c1: "signed:one" });
  });

  it("leaves out a photo that couldn't be signed", async () => {
    lists.listOpenContentReports.mockResolvedValue([
      { id: "c1", photo_url: "one", has_photo: true },
      { id: "c2", photo_url: "two", has_photo: true },
    ]);
    mintSignedUrls.mockResolvedValue([null, "signed:two"]);
    expect((await loadAdminReports(client, "o1"))?.contentPhotos).toEqual({ c2: "signed:two" });
  });
});
