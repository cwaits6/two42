import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
}));

const { reportPhotoKey, reportPhotoUrls } = await import("@/lib/messages/reportPhotos");

const ORG = "11111111-1111-4111-8111-111111111111";
const R1 = "22222222-2222-4222-8222-222222222222";
const R2 = "33333333-3333-4333-8333-333333333333";

type Signed = { path: string | null; signedUrl: string | null; error: string | null };
const calls: Array<{ bucket: string; paths: string[]; ttl: number }> = [];

function stub(answer: (paths: string[]) => { data: Signed[] | null; error: { message: string } | null }) {
  createClient.mockResolvedValue({
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[], ttl: number) => {
          calls.push({ bucket, paths, ttl });
          return answer(paths);
        },
      }),
    },
  });
}

beforeEach(() => {
  createClient.mockReset();
  calls.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("reportPhotoKey", () => {
  it("is the org, the reports kind, the report and the photo's number", () => {
    expect(reportPhotoKey(ORG, R1, 0)).toBe(`${ORG}/reports/${R1}/0.jpg`);
  });

  it("refuses an org or report that would shift the key's segments", () => {
    expect(() => reportPhotoKey("", R1, 0)).toThrow();
    expect(() => reportPhotoKey(ORG, `${R1}/x`, 0)).toThrow();
  });
});

describe("reportPhotoUrls", () => {
  it("signs every photo of every report in one call to the report-photos bucket", async () => {
    stub((paths) => ({ data: paths.map((path) => ({ path, signedUrl: `signed:${path}`, error: null })).reverse(), error: null }));
    const urls = await reportPhotoUrls(ORG, [
      { id: R1, photo_count: 2 },
      { id: R2, photo_count: 1 },
    ]);
    expect(calls).toEqual([
      {
        bucket: "report-photos",
        paths: [`${ORG}/reports/${R1}/0.jpg`, `${ORG}/reports/${R1}/1.jpg`, `${ORG}/reports/${R2}/0.jpg`],
        ttl: 3600,
      },
    ]);
    expect(urls).toEqual({
      [R1]: [`signed:${ORG}/reports/${R1}/0.jpg`, `signed:${ORG}/reports/${R1}/1.jpg`],
      [R2]: [`signed:${ORG}/reports/${R2}/0.jpg`],
    });
  });

  it("leaves out a photo that isn't stored", async () => {
    stub((paths) => ({
      data: paths.map((path, n) => (n === 0 ? { path, signedUrl: null, error: "Either the object does not exist or you do not have access to it" } : { path, signedUrl: `signed:${n}`, error: null })),
      error: null,
    }));
    expect(await reportPhotoUrls(ORG, [{ id: R1, photo_count: 2 }])).toEqual({ [R1]: ["signed:1"] });
  });

  it("asks Storage for nothing when no report has a photo", async () => {
    expect(await reportPhotoUrls(ORG, [{ id: R1, photo_count: 0 }])).toEqual({ [R1]: [] });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("gives every report an empty list when signing fails or throws", async () => {
    stub(() => ({ data: null, error: { message: "down" } }));
    expect(await reportPhotoUrls(ORG, [{ id: R1, photo_count: 1 }])).toEqual({ [R1]: [] });
    createClient.mockRejectedValue(new Error("no session"));
    expect(await reportPhotoUrls(ORG, [{ id: R1, photo_count: 1 }])).toEqual({ [R1]: [] });
  });
});
