import { requireNativeModule } from "expo";

import {
  addMembers,
  clearPendingCommit,
  createDevice,
  createStoreKey,
  mergePendingCommit,
  MlsError,
  openDevice,
  type DeviceHandle,
} from "./Two42Mls";
import { decodeFields, encodeFields, uint32 } from "./wire";

const native = { call: jest.fn<Promise<Uint8Array>, [number, Uint8Array]>() };

jest.mock("expo", () => ({ requireNativeModule: jest.fn() }));

const bytes = (text: string) => new TextEncoder().encode(text);

function replyWith(...fields: Uint8Array[]): void {
  native.call.mockResolvedValueOnce(new Uint8Array([0, ...encodeFields(fields)]));
}

function sent(): { op: number; fields: Uint8Array[] } {
  const [op, input] = native.call.mock.calls[native.call.mock.calls.length - 1];
  return { op, fields: decodeFields(input) ?? [] };
}

const device = 7 as DeviceHandle;
const group = bytes("group");

beforeEach(() => {
  native.call.mockReset();
  jest.mocked(requireNativeModule).mockReturnValue(native);
});

describe("a device's store", () => {
  it("gets its key from the library", async () => {
    const key = new Uint8Array(32).fill(9);
    replyWith(key);
    expect(await createStoreKey()).toEqual(key);
    expect(sent()).toEqual({ op: 13, fields: [] });
  });

  it("is named by a plain path when a device is made in it", async () => {
    const key = new Uint8Array(32).fill(1);
    replyWith(uint32(3));
    expect(await createDevice(bytes("ana:phone"), { path: "file:///data/My%20App/mls.store", key })).toBe(3);
    expect(sent()).toEqual({ op: 1, fields: [bytes("ana:phone"), bytes("/data/My App/mls.store"), key] });
  });

  it("is left out for a device kept in memory", async () => {
    replyWith(uint32(4));
    await createDevice(bytes("ana:phone"));
    expect(sent()).toEqual({ op: 1, fields: [bytes("ana:phone")] });
  });

  it("opens with its path and key", async () => {
    const key = new Uint8Array(32).fill(2);
    replyWith(uint32(5));
    expect(await openDevice({ path: "/data/mls.store", key })).toBe(5);
    expect(sent()).toEqual({ op: 2, fields: [bytes("/data/mls.store"), key] });
  });
});

describe("a staged commit", () => {
  it("is merged, and the new epoch comes back", async () => {
    const epoch = new Uint8Array(8);
    new DataView(epoch.buffer).setBigUint64(0, 12n);
    replyWith(epoch);
    expect(await mergePendingCommit(device, group)).toBe(12n);
    expect(sent()).toEqual({ op: 14, fields: [uint32(7), group] });
  });

  it("is cleared", async () => {
    replyWith();
    await clearPendingCommit(device, group);
    expect(sent()).toEqual({ op: 15, fields: [uint32(7), group] });
  });
});

describe("a failed call", () => {
  it.each([
    [11, "pending_commit"],
    [12, "no_pending_commit"],
    [13, "storage"],
    [14, "store_exists"],
    [15, "store_in_use"],
    [8, "invalid_state"],
    [200, "internal"],
  ])("with status %i is %s", async (status, code) => {
    native.call.mockResolvedValueOnce(new Uint8Array([status]));
    const failure = await addMembers(device, group, [bytes("key package")]).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MlsError);
    expect((failure as MlsError).code).toBe(code);
  });
});
