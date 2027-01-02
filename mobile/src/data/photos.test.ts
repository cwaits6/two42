import type { SupabaseClient } from "@supabase/supabase-js";

import { createPhotoLinks, removeHouseholdPhoto, removeOwnPhoto, signStoredPhotos, uploadHouseholdPhoto, uploadOwnPhoto } from "./photos";

const ORG = "11111111-1111-1111-1111-111111111111";
const USER = "a0000000-0000-0000-0000-000000000111";
const stored = (path: string, bucket = "avatars") =>
  `https://project.supabase.co/storage/v1/object/public/${bucket}/${path}`;

describe("createPhotoLinks", () => {
  function links(signed: (keys: string[]) => Map<string, string> | Promise<never>) {
    let clock = 0;
    const sign = jest.fn(async (keys: string[]) => signed(keys));
    const cache = createPhotoLinks({ sign, now: () => clock, ttlMs: 1000, failMs: 100 });
    return { cache, sign, advance: (ms: number) => (clock += ms) };
  }
  const signAll = (keys: string[]) => new Map(keys.map((key) => [key, `${key}?token`]));

  it("reuses a link it already has without signing again", async () => {
    const { cache, sign } = links(signAll);
    await expect(cache.request("a")).resolves.toBe("a?token");
    expect(cache.cached("a")).toBe("a?token");
    await expect(cache.request("a")).resolves.toBe("a?token");
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it("signs again once a link reaches its lifetime", async () => {
    const { cache, sign, advance } = links(signAll);
    await cache.request("a");
    advance(1000);
    expect(cache.cached("a")).toBeUndefined();
    await cache.request("a");
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it("signs every request made in the same tick in one call", async () => {
    const { cache, sign } = links(signAll);
    const keys = Array.from({ length: 20 }, (_, i) => `k${i}`);
    await Promise.all([...keys, ...keys].map((key) => cache.request(key)));
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0][0]).toEqual(keys);
  });

  it("shows initials for a value that failed to sign until the retry wait passes", async () => {
    const { cache, sign, advance } = links(() => new Map());
    await expect(cache.request("a")).resolves.toBeNull();
    expect(cache.cached("a")).toBeNull();
    await cache.request("a");
    expect(sign).toHaveBeenCalledTimes(1);
    advance(100);
    await cache.request("a");
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it("tells subscribers when a link is stored, forgotten or cleared", async () => {
    const { cache } = links(signAll);
    const listener = jest.fn();
    const unsubscribe = cache.subscribe(listener);
    await cache.request("a");
    expect(listener).toHaveBeenCalledTimes(1);
    cache.forget("a");
    cache.clear();
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    await cache.request("a");
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("treats a signing call that throws as a failed value", async () => {
    const { cache } = links(() => Promise.reject(new Error("offline")));
    await expect(cache.request("a")).resolves.toBeNull();
  });

  it("keeps nothing signed for the last member once cleared", async () => {
    const { cache } = links(signAll);
    const pending = cache.request("a");
    cache.clear();
    await pending;
    expect(cache.cached("a")).toBeUndefined();
  });

  it("keeps a forgotten value's old link out of the cache when its signing finishes late", async () => {
    const replies: ((links: Map<string, string>) => void)[] = [];
    const sign = jest.fn(() => new Promise<Map<string, string>>((resolve) => replies.push(resolve)));
    const cache = createPhotoLinks({ sign, now: () => 0, ttlMs: 1000, failMs: 100 });
    const stale = cache.request("a");
    await Promise.resolve();
    cache.forget("a");
    const fresh = cache.request("a");
    await Promise.resolve();
    expect(sign).toHaveBeenCalledTimes(2);
    replies[0](new Map([["a", "old"]]));
    await expect(stale).resolves.toBe("old");
    expect(cache.cached("a")).toBeUndefined();
    replies[1](new Map([["a", "new"]]));
    await expect(fresh).resolves.toBe("new");
    expect(cache.cached("a")).toBe("new");
  });

  it("reports how long a failed value is held before it is tried again", async () => {
    const { cache, advance } = links(() => new Map());
    expect(cache.expiresIn("a")).toBeUndefined();
    await cache.request("a");
    advance(40);
    expect(cache.expiresIn("a")).toBe(60);
  });
});

describe("signStoredPhotos", () => {
  it("signs each bucket once and matches links by path, not by order", async () => {
    const calls: [string, string[]][] = [];
    const client = {
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[]) => {
            calls.push([bucket, paths]);
            return {
              data: [...paths].reverse().map((path) => ({ path, signedUrl: `signed:${path}`, error: null })),
              error: null,
            };
          },
        }),
      },
    } as unknown as SupabaseClient;
    const a = stored(`${ORG}/profiles/p1/avatar.jpg`);
    const b = stored(`${ORG}/profiles/p2/avatar.jpg`);
    const e = stored(`${ORG}/events/e1/image.jpg`, "event-images");
    const links = await signStoredPhotos(client, [a, "not a storage value", b, e]);
    expect(calls).toEqual([
      ["avatars", [`${ORG}/profiles/p1/avatar.jpg`, `${ORG}/profiles/p2/avatar.jpg`]],
      ["event-images", [`${ORG}/events/e1/image.jpg`]],
    ]);
    expect(Object.fromEntries(links)).toEqual({
      [a]: `signed:${ORG}/profiles/p1/avatar.jpg`,
      [b]: `signed:${ORG}/profiles/p2/avatar.jpg`,
      [e]: `signed:${ORG}/events/e1/image.jpg`,
    });
  });
});

function ownPhotoClient({
  org = ORG as string | null,
  rows = [{ id: USER }] as unknown[],
  removeFails = false,
} = {}) {
  const order: string[] = [];
  const upload = jest.fn(async (key: string) => {
    order.push(`upload ${key}`);
    return { error: null };
  });
  const remove = jest.fn(async (keys: string[]) => {
    order.push(`remove ${keys.join()}`);
    return removeFails ? { data: null, error: { message: "denied" } } : { data: keys.map((name) => ({ name })), error: null };
  });
  const update = jest.fn((values: Record<string, unknown>) => ({
    eq: () => ({
      select: async () => {
        order.push(`update ${JSON.stringify(values)}`);
        return { data: rows, error: null };
      },
    }),
  }));
  const client = {
    rpc: async () => ({ data: org, error: null }),
    from: () => ({ update }),
    storage: {
      from: () => ({
        upload,
        remove,
        getPublicUrl: (key: string) => ({ data: { publicUrl: stored(key) } }),
      }),
    },
  } as unknown as SupabaseClient;
  return { client, order, upload, remove };
}

describe("uploadOwnPhoto", () => {
  it("stores the photo under the church's own key and points the profile at it", async () => {
    const { client, order } = ownPhotoClient();
    await expect(uploadOwnPhoto(client, USER, new ArrayBuffer(4))).resolves.toEqual({ ok: true });
    const key = `${ORG}/profiles/${USER}/avatar.jpg`;
    expect(order).toEqual([`upload ${key}`, `update ${JSON.stringify({ avatar_url: stored(key) })}`]);
  });

  it("refuses without touching storage when the church can't be resolved", async () => {
    const { client, upload } = ownPhotoClient({ org: null });
    await expect(uploadOwnPhoto(client, USER, new ArrayBuffer(4))).resolves.toEqual({
      ok: false,
      message: "Couldn't upload the photo. Try again.",
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it("fails when the profile update matches no row", async () => {
    const { client } = ownPhotoClient({ rows: [] });
    await expect(uploadOwnPhoto(client, USER, new ArrayBuffer(4))).resolves.toMatchObject({ ok: false, changed: true });
  });
});

describe("removeOwnPhoto", () => {
  it("clears the profile's photo before deleting the image", async () => {
    const { client, order } = ownPhotoClient();
    await expect(removeOwnPhoto(client, USER)).resolves.toEqual({ ok: true });
    expect(order).toEqual([`update ${JSON.stringify({ avatar_url: null })}`, `remove ${ORG}/profiles/${USER}/avatar.jpg`]);
  });

  it("reports the profile as changed when the image can't be deleted", async () => {
    const { client } = ownPhotoClient({ removeFails: true });
    await expect(removeOwnPhoto(client, USER)).resolves.toEqual({
      ok: false,
      message: "Couldn't remove the photo. Try again.",
      changed: true,
    });
  });

  it("deletes nothing when the profile update matches no row", async () => {
    const { client, remove } = ownPhotoClient({ rows: [] });
    await expect(removeOwnPhoto(client, USER)).resolves.toEqual({
      ok: false,
      message: "Couldn't remove the photo. Try again.",
    });
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("a household's photo", () => {
  const HOUSEHOLD = "f0000000-0000-0000-0000-000000000001";
  const KEY = `${ORG}/families/${HOUSEHOLD}/photo.jpg`;

  function householdClient({ org = ORG as string | null, rows = [{ id: HOUSEHOLD }] as unknown[], uploadFails = false, removeFails = false, removed = 1 } = {}) {
    const order: string[] = [];
    const filters: unknown[][] = [];
    const denied = { message: "denied" };
    const client = {
      rpc: async () => ({ data: org, error: null }),
      from: (table: string) => ({
        update: (values: Record<string, unknown>) => {
          const chain = {
            eq: (...filter: unknown[]) => (filters.push(filter), chain),
            select: async () => (order.push(`${table} ${JSON.stringify(values)}`), { data: rows, error: null }),
          };
          return chain;
        },
      }),
      storage: {
        from: (bucket: string) => ({
          upload: async (key: string, _jpeg: ArrayBuffer, options: unknown) => {
            order.push(`upload ${bucket} ${key} ${JSON.stringify(options)}`);
            return { error: uploadFails ? denied : null };
          },
          remove: async (keys: string[]) => {
            order.push(`remove ${bucket} ${keys.join()}`);
            return removeFails ? { data: null, error: denied } : { data: Array(removed).fill({}), error: null };
          },
          getPublicUrl: (key: string) => ({ data: { publicUrl: stored(key) } }),
        }),
      },
    } as unknown as SupabaseClient;
    return { client, order, filters };
  }

  it("goes to the web's key and onto the household in the caller's own church", async () => {
    const { client, order, filters } = householdClient();
    await expect(uploadHouseholdPhoto(client, HOUSEHOLD, new ArrayBuffer(4))).resolves.toEqual({ ok: true, stored: stored(KEY) });
    expect(order).toEqual([
      `upload avatars ${KEY} ${JSON.stringify({ contentType: "image/jpeg", upsert: true, cacheControl: "3600" })}`,
      `family_units ${JSON.stringify({ photo_url: stored(KEY) })}`,
    ]);
    expect(filters).toEqual([["org_id", ORG], ["id", HOUSEHOLD]]);
  });

  it("is deleted before the household is cleared, as on the web", async () => {
    const { client, order } = householdClient();
    await expect(removeHouseholdPhoto(client, HOUSEHOLD)).resolves.toEqual({ ok: true });
    expect(order).toEqual([`remove avatars ${KEY}`, `family_units ${JSON.stringify({ photo_url: null })}`]);
  });

  it("is cleared from the household when its file is already gone, so trying again works", async () => {
    await expect(removeHouseholdPhoto(householdClient({ removed: 0 }).client, HOUSEHOLD)).resolves.toEqual({ ok: true });
  });

  it("stays on the household when its file can't be deleted", async () => {
    const { client, order } = householdClient({ removeFails: true });
    await expect(removeHouseholdPhoto(client, HOUSEHOLD)).resolves.toEqual({ ok: false, message: "Couldn't remove the household photo. Try again." });
    expect(order).toHaveLength(1);
  });

  it("changes nothing when the upload is refused or the church can't be resolved", async () => {
    const message = "Couldn't upload the household photo. Try again.";
    const refused = householdClient({ uploadFails: true });
    await expect(uploadHouseholdPhoto(refused.client, HOUSEHOLD, new ArrayBuffer(4))).resolves.toEqual({ ok: false, message });
    expect(refused.order).toHaveLength(1);
    const nowhere = householdClient({ org: null });
    await expect(uploadHouseholdPhoto(nowhere.client, HOUSEHOLD, new ArrayBuffer(4))).resolves.toEqual({ ok: false, message });
    await expect(removeHouseholdPhoto(nowhere.client, HOUSEHOLD)).resolves.toMatchObject({ ok: false });
    expect(nowhere.order).toEqual([]);
  });

  it("is a failure to read again after when the household's row isn't updated", async () => {
    const { client } = householdClient({ rows: [] });
    await expect(uploadHouseholdPhoto(client, HOUSEHOLD, new ArrayBuffer(4))).resolves.toMatchObject({ ok: false, changed: true });
    await expect(removeHouseholdPhoto(client, HOUSEHOLD)).resolves.toMatchObject({ ok: false, changed: true });
  });
});
