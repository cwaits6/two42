// Unit tests for the browser-context signing helpers:
// mintSignedUrl/mintSignedUrls. This is a hand-duplicated mirror of
// lib/storage/read.ts's server-context versions (same fail-soft handling,
// same per-item/per-batch error handling, same reassembly-by-path) — these
// tests port lib/storage/read.test.ts's mocking pattern verbatim, swapping
// the mocked module for @/lib/supabase/client, so the two copies can't
// silently drift without a test noticing.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => createClient(),
}));

const compress = vi.fn<(file: File, options: { useWebWorker?: boolean }) => Promise<File>>(async (file) => file);
vi.mock("browser-image-compression", () => ({
  default: (file: File, options: { useWebWorker?: boolean }) => compress(file, options),
}));

const { deleteImage, mintSignedUrl, mintSignedUrls, signTeamPdf, uploadImage, uploadTeamPdf } = await import("@/lib/storage/upload");
const { loggedLines } = await import("@/lib/log/testing");

const BASE = "http://127.0.0.1:54321/storage/v1/object/public";
const ORG = "11111111-1111-1111-1111-111111111111";
const keyFor = (name: string) => `${ORG}/profiles/${name}/avatar.jpg`;
const urlFor = (name: string) => `${BASE}/avatars/${keyFor(name)}`;

type SignedEntry = {
  path: string | null;
  signedUrl: string | null;
  error: string | null;
};

function stubStorage(handlers: {
  createSignedUrl?: (
    path: string,
    ttl: number,
  ) => { data: { signedUrl: string } | null; error: { message: string } | null };
  createSignedUrls?: (
    paths: string[],
    ttl: number,
  ) => { data: SignedEntry[] | null; error: { message: string } | null };
}) {
  const calls: { bucket: string; paths: string[]; ttl: number }[] = [];
  createClient.mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number) => {
          calls.push({ bucket, paths: [path], ttl });
          return handlers.createSignedUrl!(path, ttl);
        },
        createSignedUrls: async (paths: string[], ttl: number) => {
          calls.push({ bucket, paths, ttl });
          return handlers.createSignedUrls!(paths, ttl);
        },
      }),
    },
  });
  return calls;
}

beforeEach(() => {
  createClient.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("mintSignedUrl", () => {
  it("passes null and undefined through without constructing a client", async () => {
    expect(await mintSignedUrl(null)).toBeNull();
    expect(await mintSignedUrl(undefined)).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns null for an unparseable URL without constructing a client", async () => {
    expect(await mintSignedUrl("https://example.com/x.jpg")).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("mints a signed URL for a well-formed stored value", async () => {
    const calls = stubStorage({
      createSignedUrl: (path) => ({
        data: { signedUrl: `signed:${path}` },
        error: null,
      }),
    });
    expect(await mintSignedUrl(urlFor("a"))).toBe(`signed:${keyFor("a")}`);
    expect(calls).toEqual([{ bucket: "avatars", paths: [keyFor("a")], ttl: 3600 }]);
  });

  it("returns null instead of throwing on a Storage error", async () => {
    stubStorage({
      createSignedUrl: () => ({ data: null, error: { message: "denied" } }),
    });
    expect(await mintSignedUrl(urlFor("a"))).toBeNull();
  });
});

describe("mintSignedUrls", () => {
  it("returns all-null for empty and unparseable input without a client", async () => {
    expect(await mintSignedUrls([])).toEqual([]);
    expect(await mintSignedUrls([null, undefined, "https://example.com/x"])).toEqual([
      null,
      null,
      null,
    ]);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("reassembles by response path into original slots, skipping nulls", async () => {
    stubStorage({
      // Return entries in REVERSED order to prove reassembly keys on the
      // path field, not array position.
      createSignedUrls: (paths) => ({
        data: paths
          .map((p) => ({ path: p, signedUrl: `signed:${p}`, error: null }))
          .reverse(),
        error: null,
      }),
    });
    const result = await mintSignedUrls([
      urlFor("a"),
      null,
      urlFor("b"),
      "https://example.com/foreign.jpg",
    ]);
    expect(result).toEqual([
      `signed:${keyFor("a")}`,
      null,
      `signed:${keyFor("b")}`,
      null,
    ]);
  });

  it("nulls only the failing slot on a per-item error", async () => {
    stubStorage({
      createSignedUrls: (paths) => ({
        data: paths.map((p) => ({
          path: p,
          signedUrl: p === keyFor("bad") ? null : `signed:${p}`,
          error: p === keyFor("bad") ? "Object not found" : null,
        })),
        error: null,
      }),
    });
    expect(
      await mintSignedUrls([urlFor("a"), urlFor("bad"), urlFor("c")]),
    ).toEqual([`signed:${keyFor("a")}`, null, `signed:${keyFor("c")}`]);
  });

  it("nulls the whole bucket batch, without throwing, on a batch error", async () => {
    stubStorage({
      createSignedUrls: () => ({ data: null, error: { message: "boom" } }),
    });
    expect(await mintSignedUrls([urlFor("a"), urlFor("b")])).toEqual([null, null]);
  });
});

describe("uploadImage", () => {
  it("compresses on the page, never in the library's worker, which loads an outside script", async () => {
    createClient.mockReturnValue({
      rpc: async () => ({ data: ORG, error: null }),
      storage: {
        from: () => ({
          upload: async () => ({ data: {}, error: null }),
          getPublicUrl: (key: string) => ({ data: { publicUrl: key } }),
        }),
      },
    });
    await uploadImage(new File(["x"], "x.jpg"), "avatar", "profiles/ada/avatar");
    expect(compress.mock.lastCall?.[1].useWebWorker).toBe(false);
  });
});

describe("a refused upload or delete", () => {
  const refused = { message: `new row violates policy for ${keyFor("ada")}`, statusCode: "403", status: 403 };

  function stubRefusal() {
    createClient.mockReturnValue({
      rpc: async () => ({ data: ORG, error: null }),
      storage: {
        from: () => ({
          upload: async () => ({ data: null, error: refused }),
          remove: async () => ({ data: null, error: refused }),
        }),
      },
    });
  }

  // The thrown Error keeps only the message, so this line is where the status survives.
  it.each([
    ["uploadImage: upload failed", () => uploadImage(new File(["x"], "x.jpg"), "avatar", "profiles/ada/avatar")],
    ["deleteImage: remove failed", () => deleteImage("avatar", "profiles/ada/avatar")],
  ])("logs the storage status, and no path, for %s", async (what, run) => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    stubRefusal();

    await expect(run()).rejects.toThrow();

    expect(loggedLines(logged)).toEqual([
      { level: "error", what, step: "avatars", code: "403", ref: expect.any(String) },
    ]);
  });
});

describe("a team's PDFs", () => {
  const upload = vi.fn();
  const createSignedUrl = vi.fn();
  const from = vi.fn((bucket: string) => {
    void bucket;
    return { upload, createSignedUrl };
  });
  const org = { current: ORG as string | null };
  const KEY = `${ORG}/teams/team-1/item-1.pdf`;

  beforeEach(() => {
    from.mockClear();
    upload.mockReset().mockResolvedValue({ error: null });
    createSignedUrl.mockReset().mockResolvedValue({ data: { signedUrl: "https://signed" }, error: null });
    org.current = ORG;
    createClient.mockReturnValue({ storage: { from }, rpc: async () => ({ data: org.current, error: null }) });
  });

  it("uploads under the church's own prefix, as a PDF whatever type the file has, never over a stored one and never cached", async () => {
    const file = new Blob(["%PDF-"]);
    expect(await uploadTeamPdf("team-1", "item-1", file)).toBe(true);
    expect(from).toHaveBeenCalledWith("team-files");
    expect(upload).toHaveBeenCalledWith(KEY, expect.any(Blob), { contentType: "application/pdf", upsert: false, cacheControl: "0" });
    const sent = upload.mock.calls[0][1] as Blob;
    expect([sent.type, sent.size]).toEqual(["application/pdf", file.size]);
  });

  it("says when it was not stored, also when the church can't be read", async () => {
    upload.mockResolvedValue({ error: { message: "refused" } });
    expect(await uploadTeamPdf("team-1", "item-1", new Blob([]))).toBe(false);
    org.current = null;
    upload.mockClear();
    expect(await uploadTeamPdf("team-1", "item-1", new Blob([]))).toBe(false);
    expect(upload).not.toHaveBeenCalled();
  });

  it("signs a PDF for one minute, and gives nothing when it can't", async () => {
    expect(await signTeamPdf("team-1", "item-1")).toBe("https://signed");
    expect(createSignedUrl).toHaveBeenCalledWith(KEY, 60);
    createSignedUrl.mockResolvedValue({ data: null, error: { message: "gone" } });
    expect(await signTeamPdf("team-1", "item-1")).toBeNull();
  });
});
