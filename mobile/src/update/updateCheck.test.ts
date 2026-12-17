import { readMinimum } from "./minimum";
import { updateCheck } from "./updateCheck";

jest.mock("expo-constants", () => ({ expoConfig: { version: "0.40.0" } }));
jest.mock("./minimum", () => ({ readMinimum: jest.fn() }));

const minimum = jest.mocked(readMinimum);

// The store is one per app, so each case starts by putting it where it needs it.
async function settle(value: string | null) {
  minimum.mockResolvedValueOnce(value);
  await updateCheck.check();
}

beforeEach(() => {
  minimum.mockReset();
});

describe("updateCheck", () => {
  it("is unknown until the first answer, and stays unknown when the read fails", async () => {
    expect(updateCheck.get()).toBe("unknown");
    await settle(null);
    expect(updateCheck.get()).toBe("unknown");
  });

  it("is supported at the minimum and above it", async () => {
    await settle("0.40.0");
    expect(updateCheck.get()).toBe("supported");
    await settle("0.0.0");
    expect(updateCheck.get()).toBe("supported");
  });

  it("is required below the minimum", async () => {
    await settle("0.40.1");
    expect(updateCheck.get()).toBe("required");
  });

  it("keeps a working app working when a later read fails", async () => {
    await settle("0.40.0");
    await settle(null);
    expect(updateCheck.get()).toBe("supported");
  });

  it("keeps asking for the update when a later read fails", async () => {
    await settle("0.41.0");
    await settle(null);
    expect(updateCheck.get()).toBe("required");
  });

  it("reopens the app when the minimum comes back down", async () => {
    await settle("0.41.0");
    await settle("0.40.0");
    expect(updateCheck.get()).toBe("supported");
  });

  it("stays supported when the minimum can't be compared", async () => {
    await settle("0.40.0");
    await settle("latest");
    expect(updateCheck.get()).toBe("supported");
  });

  it("keeps asking for the update when the minimum can't be compared", async () => {
    await settle("0.41.0");
    await settle("latest");
    expect(updateCheck.get()).toBe("required");
  });

  it("joins a read already running instead of starting another", async () => {
    let finish: (value: string | null) => void = () => {};
    minimum.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const first = updateCheck.check();
    const second = updateCheck.check();
    finish("0.40.0");
    await Promise.all([first, second]);
    expect(minimum).toHaveBeenCalledTimes(1);
  });

  it("tells its listeners when the answer changes", async () => {
    await settle("0.40.0");
    const listener = jest.fn();
    const stop = updateCheck.subscribe(listener);
    await settle("0.41.0");
    stop();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
