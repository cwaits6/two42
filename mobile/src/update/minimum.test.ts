import { Platform } from "react-native";

import { logWarn } from "@/log";

import { readMinimum, setDemoMinimum } from "./minimum";

const config = { API_URL: "https://app.two42.example", DEMO_MODE: false };
jest.mock("@/config", () => ({
  get API_URL() {
    return config.API_URL;
  },
  get DEMO_MODE() {
    return config.DEMO_MODE;
  },
}));

const fetchMock = jest.fn();
const realFetch = global.fetch;

function answer(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => {
  config.API_URL = "https://app.two42.example";
  config.DEMO_MODE = false;
  Platform.OS = "ios";
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.mocked(logWarn).mockClear();
  setDemoMinimum(null);
});

afterAll(() => {
  global.fetch = realFetch;
});

describe("readMinimum", () => {
  it("returns this platform's minimum", async () => {
    fetchMock.mockResolvedValue(answer({ minimum: { ios: "0.41.0", android: "0.40.0" } }));
    expect(await readMinimum()).toBe("0.41.0");
    Platform.OS = "android";
    expect(await readMinimum()).toBe("0.40.0");
  });

  it("asks the web app with no session", async () => {
    fetchMock.mockResolvedValue(answer({ minimum: { ios: "0.0.0", android: "0.0.0" } }));
    await readMinimum();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://app.two42.example/api/app-version");
    expect(Object.keys(init.headers).map((name) => name.toLowerCase())).toEqual(["accept"]);
  });

  it.each([
    ["a server error", () => fetchMock.mockResolvedValue(answer({}, 500))],
    ["no connection", () => fetchMock.mockRejectedValue(new TypeError("Network request failed"))],
    [
      "a body that isn't JSON",
      () => fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError("bad")) }),
    ],
    ["a body with no minimum", () => fetchMock.mockResolvedValue(answer({ id: "build" }))],
    ["a minimum without this platform", () => fetchMock.mockResolvedValue(answer({ minimum: { android: "1.0.0" } }))],
    ["a minimum that isn't text", () => fetchMock.mockResolvedValue(answer({ minimum: { ios: 2 } }))],
    ["an empty body", () => fetchMock.mockResolvedValue(answer(null))],
  ])("returns null and logs on %s", async (_name, arrange) => {
    arrange();
    expect(await readMinimum()).toBeNull();
    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(jest.mocked(logWarn).mock.calls[0][2]).toMatchObject({ route: "/update" });
  });

  it("gives up on a server that doesn't answer in five seconds", async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })));
          }),
      );
      const reading = readMinimum();
      await jest.advanceTimersByTimeAsync(5000);
      expect(await reading).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("returns null without asking when the build has no web app address", async () => {
    config.API_URL = "";
    expect(await readMinimum()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks nothing in the demo build, and answers what its test screen set", async () => {
    config.DEMO_MODE = true;
    expect(await readMinimum()).toBeNull();
    setDemoMinimum("9999.0.0");
    expect(await readMinimum()).toBe("9999.0.0");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
