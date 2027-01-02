import * as WebBrowser from "expo-web-browser";
import { Alert, Platform } from "react-native";

import { webUrl } from "@/config";

import { HELP_URL, openAddress, openWeb, setWebSignIn, SIGN_IN_WAIT_MS } from "./openWeb";

jest.mock("expo-web-browser", () => ({
  openBrowserAsync: jest.fn(async () => ({ type: "opened" })),
  getCustomTabsSupportingBrowsersAsync: jest.fn(),
}));
jest.mock("@/config", () => ({ API_URL: "https://two42.test", webUrl: (path: string) => `https://two42.test${path}` }));
jest.mock("@/log", () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const opened = () => jest.mocked(WebBrowser.openBrowserAsync).mock.calls.map(([url]) => url);
const SIGNED_IN = "https://two42.test/login?from=app#code";

beforeEach(() => {
  jest.mocked(WebBrowser.openBrowserAsync).mockClear();
  setWebSignIn(null);
});

describe("openWeb", () => {
  it("opens a page of the web app signed in as the member", async () => {
    const signIn = jest.fn(async () => SIGNED_IN);
    setWebSignIn(signIn);
    await openWeb("/admin");
    expect(signIn).toHaveBeenCalledWith("/admin");
    expect(opened()).toEqual([SIGNED_IN]);
  });

  it("opens the page plainly when no code comes back", async () => {
    setWebSignIn(async () => null);
    await openWeb("/g/abc/settings");
    expect(opened()).toEqual([webUrl("/g/abc/settings")]);
  });

  it("opens the page plainly when asking for a code fails", async () => {
    setWebSignIn(async () => {
      throw new Error("offline");
    });
    await openWeb("/admin");
    expect(opened()).toEqual([webUrl("/admin")]);
  });

  it("does not hold the tap for a slow answer", async () => {
    jest.useFakeTimers();
    try {
      setWebSignIn(() => new Promise(() => undefined));
      const opening = openWeb("/admin");
      await jest.advanceTimersByTimeAsync(SIGN_IN_WAIT_MS);
      await opening;
      expect(opened()).toEqual([webUrl("/admin")]);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(["/privacy", "/terms"])("opens %s without signing in", async (path) => {
    const signIn = jest.fn(async () => SIGNED_IN);
    setWebSignIn(signIn);
    await openWeb(path);
    expect(signIn).not.toHaveBeenCalled();
    expect(opened()).toEqual([webUrl(path)]);
  });

  it("opens the help site as it is", async () => {
    const signIn = jest.fn(async () => SIGNED_IN);
    setWebSignIn(signIn);
    await openWeb(HELP_URL);
    expect(signIn).not.toHaveBeenCalled();
    expect(opened()).toEqual([HELP_URL]);
  });

  it("says so when the page can't be opened", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    jest.mocked(WebBrowser.openBrowserAsync).mockRejectedValueOnce(new Error("no browser"));
    await openWeb("/admin");
    expect(alert).toHaveBeenCalledWith("Couldn't open the page", "Check your connection and try again.", undefined, { cancelable: true });
  });
});

describe("a page Android would hand back to this app", () => {
  const CLAIMED = "/serving/go?token=abc.def";
  const browsers = jest.mocked(WebBrowser.getCustomTabsSupportingBrowsersAsync);
  const found = (preferredBrowserPackage?: string) =>
    browsers.mockResolvedValue({ preferredBrowserPackage, browserPackages: [], servicePackages: [] });
  let os: { restore(): void } | undefined;
  const onAndroid = () => (os = jest.replaceProperty(Platform, "OS", "android"));

  beforeEach(() => browsers.mockReset());
  afterEach(() => {
    os?.restore();
    os = undefined;
  });

  it("opens in a browser that shows pages for other apps", async () => {
    onAndroid();
    found("com.android.chrome");
    await openWeb(CLAIMED);
    expect(opened()).toEqual([webUrl(CLAIMED)]);
  });

  it("says it can't be opened when there is no such browser, instead of opening this app again", async () => {
    onAndroid();
    found(undefined);
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    alert.mockClear();
    await openWeb(CLAIMED);
    expect(opened()).toEqual([]);
    expect(alert).toHaveBeenCalledWith("Couldn't open the page", "Check your connection and try again.", undefined, { cancelable: true });
  });

  it.each([
    "/g/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz/calendar/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz",
    "/join/abc/more",
  ])("guards %s, which the filter takes though the app has no screen for it", async (path) => {
    onAndroid();
    found(undefined);
    jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await openWeb(path);
    expect(opened()).toEqual([]);
  });

  it("looks for no browser for a page this app doesn't claim", async () => {
    onAndroid();
    await openWeb("/admin");
    expect(browsers).not.toHaveBeenCalled();
    expect(opened()).toEqual([webUrl("/admin")]);
  });

  it("looks for no browser on iPhone", async () => {
    await openWeb(CLAIMED);
    expect(browsers).not.toHaveBeenCalled();
    expect(opened()).toEqual([webUrl(CLAIMED)]);
  });
});

describe("openAddress", () => {
  it("opens an address as it is, with no sign-in", async () => {
    const signIn = jest.fn(async () => SIGNED_IN);
    setWebSignIn(signIn);
    expect(await openAddress("https://slides.example.test/1")).toBe(true);
    expect(opened()).toEqual(["https://slides.example.test/1"]);
    expect(signIn).not.toHaveBeenCalled();
  });

  it("answers false, with no alert of its own, when it can't be opened", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    alert.mockClear();
    jest.mocked(WebBrowser.openBrowserAsync).mockRejectedValueOnce(new Error("no browser"));
    expect(await openAddress("https://slides.example.test/1")).toBe(false);
    expect(alert).not.toHaveBeenCalled();
  });
});
