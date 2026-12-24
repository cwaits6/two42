import { logError, logWarn } from "@/log";

import { createPushDevices, type PushDb } from "./devices";

function fakeDb(error: { code?: string } | null, row: unknown = null, updated: unknown[] = []) {
  const rpc = jest.fn(async () => ({ error }));
  const selectUpdated = jest.fn(async () => ({ data: error ? null : updated, error }));
  const eqUpdate = jest.fn(() => ({ select: selectUpdated }));
  const update = jest.fn(() => ({ eq: eqUpdate }));
  const eqRead = jest.fn(() => ({ maybeSingle: async () => ({ data: row, error }) }));
  const db = {
    rpc,
    from: () => ({ select: () => ({ eq: eqRead }), update }),
  } as unknown as PushDb;
  return { db, rpc, update, eqUpdate, selectUpdated, eqRead };
}

beforeEach(() => jest.clearAllMocks());

describe("push devices", () => {
  it("registers and unregisters through the shared RPCs", async () => {
    const { db, rpc } = fakeDb(null);
    const devices = createPushDevices(db);
    expect(await devices.register("ExponentPushToken[x]", "ios")).toBe("ok");
    expect(await devices.unregister("ExponentPushToken[x]")).toBe("ok");
    expect(rpc).toHaveBeenNthCalledWith(1, "register_push_device", { p_token: "ExponentPushToken[x]", p_platform: "ios" });
    expect(rpc).toHaveBeenNthCalledWith(2, "unregister_push_device", { p_token: "ExponentPushToken[x]" });
    expect(logWarn).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it.each(["PGRST202", "42883"])("warns and carries on when the RPC is missing (%s)", async (code) => {
    const devices = createPushDevices(fakeDb({ code }).db);
    expect(await devices.register("t", "ios")).toBe("unavailable");
    expect(await devices.unregister("t")).toBe("unavailable");
    expect(logWarn).toHaveBeenCalledTimes(2);
    expect(logError).not.toHaveBeenCalled();
  });

  it("reports any other failure, so the caller can say so", async () => {
    const devices = createPushDevices(fakeDb({ code: "42501" }).db);
    expect(await devices.register("t", "ios")).toBe("failed");
    expect(await devices.unregister("t")).toBe("failed");
    expect(logError).toHaveBeenCalledTimes(2);
  });

  it("reads this phone's own switch by its push token, on unless turned off", async () => {
    const fake = fakeDb(null, { messages: false });
    expect(await createPushDevices(fake.db).settings("t")).toEqual({ messages: false });
    expect(await createPushDevices(fakeDb(null, {}).db).settings("t")).toEqual({ messages: true });
    expect(fake.eqRead).toHaveBeenCalledWith("expo_push_token", "t");
  });

  it("pauses this phone's row, and says when the server didn't", async () => {
    const paused = fakeDb(null, null, [{ expo_push_token: "t" }]);
    expect(await createPushDevices(paused.db).pause("t")).toBe("ok");
    expect(paused.update).toHaveBeenCalledWith({ is_paused: true });
    expect(paused.eqUpdate).toHaveBeenCalledWith("expo_push_token", "t");
    expect(await createPushDevices(fakeDb({ code: "PGRST205" }).db).pause("t")).toBe("unavailable");
    expect(await createPushDevices(fakeDb({ code: "42501" }).db).pause("t")).toBe("failed");
  });

  it("has no switches while the table is missing", async () => {
    const devices = createPushDevices(fakeDb({ code: "PGRST205" }).db);
    expect(await devices.settings("t")).toBeNull();
    expect(logWarn).toHaveBeenCalledTimes(1);
  });

  it("saves the switches on this phone's row and reports a refusal", async () => {
    const saved = fakeDb(null, null, [{ expo_push_token: "t" }]);
    const settings = { messages: false };
    expect(await createPushDevices(saved.db).saveSettings("t", settings)).toEqual({ ok: true });
    expect(saved.update).toHaveBeenCalledWith(settings);
    expect(saved.eqUpdate).toHaveBeenCalledWith("expo_push_token", "t");
    expect(saved.selectUpdated).toHaveBeenCalledWith("expo_push_token");

    const refused = fakeDb(null, null, []);
    expect(await createPushDevices(refused.db).saveSettings("t", settings)).toMatchObject({ ok: false });
  });
});
