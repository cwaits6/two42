import { beforeEach, describe, expect, it, vi } from "vitest";

const remove = vi.fn();
const from = vi.fn((bucket: string) => {
  void bucket;
  return { remove };
});
const cleared: Array<{ filters: Array<[string, unknown]>; keys: string[] }> = [];
const clearError = { current: null as { message: string } | null };
function table(name: string) {
  const filters: Array<[string, unknown]> = [];
  const chain = {
    delete: () => chain,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    in: async (column: string, keys: string[]) => {
      cleared.push({ filters: [["table", name], ...filters, ["in", column]], keys });
      return { error: clearError.current };
    },
  };
  return chain;
}
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => ({ storage: { from }, from: table }),
}));
const logged = vi.spyOn(console, "log").mockImplementation(() => {});

const { removeAvatarObjects, removeMessagePhotoObjects, removeReportPhotoObjects, REMOVE_BATCH } = await import("./delete");
const { loggedLines } = await import("@/lib/log/testing");

const ORG = "a0000000-0000-4000-8000-000000000001";
const OTHER = "b0000000-0000-4000-8000-000000000002";
const PERSON = "c0000000-0000-4000-8000-000000000003";

beforeEach(() => {
  vi.clearAllMocks();
  cleared.length = 0;
  clearError.current = null;
  remove.mockImplementation(async (keys: string[]) => ({
    data: keys.map((name) => ({ name })),
    error: null,
  }));
});

describe("removeAvatarObjects", () => {
  it("removes this org's key and a key from before org partitioning", async () => {
    const keys = [`${ORG}/profiles/${PERSON}/avatar.jpg`, `${PERSON}/avatar.jpg`, `families/${PERSON}/photo.jpg`];
    expect(await removeAvatarObjects(ORG, keys)).toEqual([]);
    expect(from).toHaveBeenCalledWith("avatars");
    expect(remove).toHaveBeenCalledWith(keys);
  });

  it("refuses a key under another org and reports it as still stored", async () => {
    const theirs = `${OTHER}/profiles/${PERSON}/avatar.jpg`;
    const ours = `${ORG}/profiles/${PERSON}/avatar.jpg`;
    expect(await removeAvatarObjects(ORG, [theirs, ours])).toEqual([theirs]);
    expect(remove).toHaveBeenCalledWith([ours]);
    expect(loggedLines(logged)).toEqual([
      expect.objectContaining({
        what: "removeStoredObjects: refused a key outside org",
        step: "profiles",
        ids: { org: ORG, keyOrg: OTHER, entity: PERSON },
      }),
    ]);
  });

  it("reports every key still stored when storage fails, without throwing", async () => {
    remove.mockResolvedValue({ data: null, error: { message: "down", status: 503 } });
    expect(await removeAvatarObjects(ORG, [`${PERSON}/avatar.jpg`])).toEqual([`${PERSON}/avatar.jpg`]);
    expect(loggedLines(logged).map(({ what, code }) => ({ what, code }))).toEqual([
      { what: "removeStoredObjects: remove failed", code: "503" },
      { what: "removeStoredObjects: still stored in org", code: undefined },
    ]);
  });

  it("logs each key left behind by its kind and row id, so its folder can be found", async () => {
    remove.mockResolvedValue({ data: [], error: null });
    const keys = [`${ORG}/family-members/${PERSON}/avatar.jpg`, `${PERSON}/avatar.jpg`];
    await removeAvatarObjects(ORG, keys);
    const lines = loggedLines(logged);
    expect(lines.map(({ step, ids }) => ({ step, ids }))).toEqual([
      { step: "family_members", ids: { org: ORG, keyOrg: ORG, entity: PERSON } },
      { step: undefined, ids: { org: ORG, entity: PERSON } },
    ]);
    expect(JSON.stringify(lines)).not.toContain("avatar.jpg");
  });

  it("reports a key storage says nothing about", async () => {
    remove.mockResolvedValue({ data: [], error: null });
    expect(await removeAvatarObjects(ORG, [`${PERSON}/avatar.jpg`])).toEqual([`${PERSON}/avatar.jpg`]);
  });

  it("calls storage for nothing when there is nothing to remove", async () => {
    expect(await removeAvatarObjects(ORG, [])).toEqual([]);
    expect(remove).not.toHaveBeenCalled();
  });

  it("clears no pending rows: none are kept for this bucket", async () => {
    await removeAvatarObjects(ORG, [`${PERSON}/avatar.jpg`]);
    expect(cleared).toEqual([]);
  });
});

describe("removeMessagePhotoObjects", () => {
  const CONVERSATION = "d0000000-0000-4000-8000-000000000004";

  it("removes this org's message photos from the message-photos bucket", async () => {
    const keys = [`${ORG}/messages/${CONVERSATION}/a.jpg`, `${ORG}/messages/${CONVERSATION}/b.jpg`];
    expect(await removeMessagePhotoObjects(ORG, keys)).toEqual([]);
    expect(from).toHaveBeenCalledWith("message-photos");
    expect(remove).toHaveBeenCalledWith(keys);
  });

  it("refuses a key under another org, of another kind, or with no org", async () => {
    const ours = `${ORG}/messages/${CONVERSATION}/a.jpg`;
    const refused = [
      `${OTHER}/messages/${CONVERSATION}/a.jpg`,
      `${ORG}/profiles/${PERSON}/avatar.jpg`,
      `messages/${CONVERSATION}/a.jpg`,
      `${PERSON}/avatar.jpg`,
    ];
    expect(await removeMessagePhotoObjects(ORG, [...refused, ours])).toEqual(refused);
    expect(remove).toHaveBeenCalledWith([ours]);
  });

  it("reports every key still stored when storage fails, without throwing", async () => {
    remove.mockResolvedValue({ data: null, error: { message: "down", code: "503" } });
    const key = `${ORG}/messages/${CONVERSATION}/a.jpg`;
    expect(await removeMessagePhotoObjects(ORG, [key])).toEqual([key]);
  });

  it("removes at most 1,000 keys per call, and reports only the batch that failed", async () => {
    const keys = Array.from({ length: 2 * REMOVE_BATCH + 5 }, (_, i) => `${ORG}/messages/${CONVERSATION}/${i}.jpg`);
    remove.mockImplementation(async (batch: string[]) =>
      batch[0] === keys[REMOVE_BATCH]
        ? { data: null, error: { message: "down", status: 503 } }
        : { data: batch.map((name) => ({ name })), error: null });
    expect(await removeMessagePhotoObjects(ORG, keys)).toEqual(keys.slice(REMOVE_BATCH, 2 * REMOVE_BATCH));
    expect(remove.mock.calls.map(([batch]) => batch.length)).toEqual([REMOVE_BATCH, REMOVE_BATCH, 5]);
  });

  it("keeps going after a batch throws", async () => {
    const keys = Array.from({ length: REMOVE_BATCH + 1 }, (_, i) => `${ORG}/messages/${CONVERSATION}/${i}.jpg`);
    remove.mockImplementationOnce(async () => {
      throw new Error("network");
    });
    expect(await removeMessagePhotoObjects(ORG, keys)).toEqual(keys.slice(0, REMOVE_BATCH));
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("clears the pending row of each key Storage confirmed removed, in this org only", async () => {
    const keys = Array.from({ length: 150 }, (_, i) => `${ORG}/messages/${CONVERSATION}/${i}.jpg`);
    remove.mockImplementation(async (batch: string[]) => ({
      data: batch.slice(1).map((name) => ({ name })),
      error: null,
    }));
    expect(await removeMessagePhotoObjects(ORG, keys)).toEqual([keys[0]]);
    expect(cleared.map(({ keys: part }) => part.length)).toEqual([100, 49]);
    expect(cleared.flatMap(({ keys: part }) => part)).toEqual(keys.slice(1));
    expect(cleared[0].filters).toEqual([
      ["table", "storage_cleanup_pending"],
      ["org_id", ORG],
      ["bucket", "message-photos"],
      ["in", "object_key"],
    ]);
  });

  it("still reports the files removed when their pending rows can't be cleared", async () => {
    clearError.current = { message: "down" };
    const key = `${ORG}/messages/${CONVERSATION}/a.jpg`;
    expect(await removeMessagePhotoObjects(ORG, [key])).toEqual([]);
    expect(loggedLines(logged).map(({ what }) => what)).toEqual([
      "removeStoredObjects: pending rows not cleared",
    ]);
  });
});

describe("removeReportPhotoObjects", () => {
  const REPORT = "e0000000-0000-4000-8000-000000000005";

  it("removes this org's report photos from the report-photos bucket and clears their pending rows", async () => {
    const keys = [`${ORG}/reports/${REPORT}/0.jpg`, `${ORG}/reports/${REPORT}/1.jpg`];
    expect(await removeReportPhotoObjects(ORG, keys)).toEqual([]);
    expect(from).toHaveBeenCalledWith("report-photos");
    expect(remove).toHaveBeenCalledWith(keys);
    expect(cleared).toEqual([
      {
        filters: [["table", "storage_cleanup_pending"], ["org_id", ORG], ["bucket", "report-photos"], ["in", "object_key"]],
        keys,
      },
    ]);
  });

  it("refuses a key under another org, of another kind, or with no org", async () => {
    const ours = `${ORG}/reports/${REPORT}/0.jpg`;
    const refused = [
      `${OTHER}/reports/${REPORT}/0.jpg`,
      `${ORG}/messages/${REPORT}/0.jpg`,
      `reports/${REPORT}/0.jpg`,
    ];
    expect(await removeReportPhotoObjects(ORG, [...refused, ours])).toEqual(refused);
    expect(remove).toHaveBeenCalledWith([ours]);
  });
});
