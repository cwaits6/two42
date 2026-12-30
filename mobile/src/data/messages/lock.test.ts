import { createKeeper, type KeeperDeps } from "./lock";

jest.mock("@/log", () => ({ logWarn: jest.fn() }));

const ANN = "b0000000-0000-0000-0000-000000000001";

describe("choosing to delete at sign-out", () => {
  it("is finished by the next sweep when the cleanup fails first, even on a phone that could lock", async () => {
    const files = new Map<string, string>([[`${ANN}/device.json`, "{}"]]);
    const under = (path: string) => [...files.keys()].filter((name) => name === path || name.startsWith(`${path}/`));
    const native = {
      state: jest.fn(async () => ({ state: "none" })),
      passcode: jest.fn(async () => "set"),
      lock: jest.fn(),
      forget: jest.fn(async () => {}),
      tidy: jest.fn(async () => {}),
    };
    let saved: Awaited<ReturnType<KeeperDeps["saved"]>> = { userId: ANN, sessionId: null };
    const keeper = createKeeper({
      native,
      mls: { deleteState: jest.fn(async () => {}), loadState: jest.fn(async () => null) },
      folder: {
        read: async (file: string) => files.get(file) ?? null,
        write: async (file: string, text: string) => void files.set(file, text),
        remove: async (path: string) => under(path).forEach((name) => files.delete(name)),
        exists: async (path: string) => under(path).length > 0,
        list: async (folder: string) => [...new Set((folder ? under(folder) : [...files.keys()]).map((name) => name.slice(folder ? folder.length + 1 : 0).split("/")[0]))],
      },
      server: { signedInAs: async () => null, removeDevice: async () => false, setSignedOut: async () => false },
      share: null,
      dismissNotifications: async () => {},
      saved: async () => saved,
      signInState: async () => "unclear",
      url: "https://example.test",
      now: () => new Date(),
      close: jest.fn().mockRejectedValueOnce(new Error("closing")).mockResolvedValue(undefined),
      opening: () => null,
    } as unknown as KeeperDeps);

    await expect(keeper.end(ANN, "delete")).rejects.toThrow("closing");
    saved = "none";
    await keeper.sweep();

    expect(under(ANN)).toEqual([]);
    expect(native.forget).toHaveBeenCalledWith(ANN);
    expect(native.lock).not.toHaveBeenCalled();
  });
});
