import { reopenAfterReload, type ReloadMemo } from "./devReload";

class CodeError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The module's rule, in memory: a store is held by one handle until that handle is closed. */
function core() {
  const holders = new Map<number, string>();
  const closed: number[] = [];
  let next = 1;
  const open = (path: string) => {
    if ([...holders.values()].includes(path)) throw new CodeError("store_in_use");
    holders.set(next, path);
    return next++;
  };
  return {
    holders,
    closed,
    failWith: null as string | null,
    async createDevice(_identity: Uint8Array, store?: { path: string; key: Uint8Array }) {
      return store ? open(store.path) : next++;
    },
    async openDevice(store: { path: string; key: Uint8Array }) {
      if (this.failWith) throw new CodeError(this.failWith);
      return open(store.path);
    },
    async closeDevice(handle: number) {
      closed.push(handle);
      holders.delete(handle);
    },
  };
}

function file(): ReloadMemo & { text: string | null } {
  return {
    text: null,
    async read() {
      return this.text;
    },
    async write(text) {
      this.text = text;
    },
  };
}

const key = new Uint8Array(32);
const store = { path: "/messages/ann/device.store", key };
const other = { path: "/messages/ben/device.store", key };
const code = (c: string) => expect.objectContaining({ code: c });

describe("reopenAfterReload", () => {
  it("opens a store the run before the reload left open, closing that run's handle", async () => {
    const native = core();
    const memo = file();
    const before = await reopenAfterReload(native, memo).openDevice(store);

    const after = await reopenAfterReload(native, memo).openDevice(store);

    expect(after).not.toBe(before);
    expect(native.closed).toEqual([before]);
    expect([...native.holders]).toEqual([[after, store.path]]);
    expect(JSON.parse(memo.text!)).toEqual({ [store.path]: after });
  });

  it("does the same for a store the last run made", async () => {
    const native = core();
    const memo = file();
    const before = await reopenAfterReload(native, memo).createDevice(new Uint8Array(1), store);

    const after = await reopenAfterReload(native, memo).openDevice(store);

    expect(native.closed).toEqual([before]);
    expect([...native.holders.keys()]).toEqual([after]);
  });

  it("refuses a second open of one store within a run", async () => {
    const native = core();
    const mls = reopenAfterReload(native, file());
    await mls.openDevice(store);

    await expect(mls.openDevice(store)).rejects.toEqual(code("store_in_use"));
    expect(native.closed).toEqual([]);
  });

  it("refuses a store in use that the note doesn't name", async () => {
    const native = core();
    await native.openDevice(store);

    await expect(reopenAfterReload(native, file()).openDevice(store)).rejects.toEqual(code("store_in_use"));
    expect(native.closed).toEqual([]);
  });

  it("refuses when the handle the note names doesn't hold the store", async () => {
    const native = core();
    await native.openDevice(store);
    const memo = file();
    memo.text = JSON.stringify({ [store.path]: 99 });

    await expect(reopenAfterReload(native, memo).openDevice(store)).rejects.toEqual(code("store_in_use"));
    expect(native.holders.size).toBe(1);
  });

  it("passes any other failure on and closes nothing", async () => {
    const native = core();
    const memo = file();
    await reopenAfterReload(native, memo).openDevice(store);
    native.failWith = "invalid_state";

    await expect(reopenAfterReload(native, memo).openDevice(store)).rejects.toEqual(code("invalid_state"));
    expect(native.closed).toEqual([]);
  });

  it("forgets a store once it is closed, and only that one", async () => {
    const native = core();
    const memo = file();
    const mls = reopenAfterReload(native, memo);
    const first = await mls.openDevice(store);
    const second = await mls.openDevice(other);

    await mls.closeDevice(first);

    expect(JSON.parse(memo.text!)).toEqual({ [other.path]: second });
  });

  it("leaves the note alone when the run before the reload closes the handle it lost", async () => {
    const native = core();
    const memo = file();
    const old = reopenAfterReload(native, memo);
    const before = await old.openDevice(store);
    const after = await reopenAfterReload(native, memo).openDevice(store);

    await old.closeDevice(before);

    expect(JSON.parse(memo.text!)).toEqual({ [store.path]: after });
  });

  it("opens and closes when the note can't be read or written", async () => {
    const native = core();
    const mls = reopenAfterReload(native, {
      read: async () => {
        throw new Error("no file");
      },
      write: async () => {
        throw new Error("disk full");
      },
    });

    const handle = await mls.openDevice(store);
    await expect(mls.closeDevice(handle)).resolves.toBeUndefined();
    expect(native.holders.size).toBe(0);
  });

  it("reads a note that isn't one as empty", async () => {
    const native = core();
    await native.openDevice(store);
    const memo = file();
    memo.text = "[not json";

    await expect(reopenAfterReload(native, memo).openDevice(store)).rejects.toEqual(code("store_in_use"));
  });

  it("makes a device with no store without noting it", async () => {
    const memo = file();
    await reopenAfterReload(core(), memo).createDevice(new Uint8Array(1));
    expect(memo.text).toBeNull();
  });
});
