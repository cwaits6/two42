import { session } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { pendingLinks } from "@/shared/pendingLinks";

import { redirectSystemPath } from "@/app/+native-intent";

jest.mock("@/config", () => ({ API_URL: "https://app.two42.io", APP_SCHEME: "two42" }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/services", () => {
  const { createStore } = jest.requireActual("@/shared/store");
  return { session: createStore({ status: "loading" }) };
});

const G = "c0000000-0000-4000-8000-00000000000a";
const E = "e0000000-0000-4000-8000-000000000001";

beforeEach(() => {
  jest.clearAllMocks();
  pendingLinks.takeMember();
  pendingLinks.takeWeb();
});

describe("redirectSystemPath", () => {
  it("opens an invite link's screen", () => {
    expect(redirectSystemPath({ path: "https://app.two42.io/join/abc", initial: false })).toBe("/join/abc");
    expect(pendingLinks.takeMember()).toBeNull();
  });

  it("holds a member screen opened before sign-in", () => {
    session.set({ status: "signedOut" });
    expect(redirectSystemPath({ path: `https://app.two42.io/g/${G}/calendar/${E}`, initial: true })).toBe(`/g/${G}/calendar/${E}`);
    expect(pendingLinks.takeMember()).toBe(`/g/${G}/calendar/${E}`);
  });

  it("keeps the answer an emailed link carries while the member signs in", () => {
    session.set({ status: "signedOut" });
    const path = `/g/${G}/calendar/${E}?reply=yes`;
    expect(redirectSystemPath({ path: `https://app.two42.io${path}`, initial: true })).toBe(path);
    expect(pendingLinks.takeMember()).toBe(path);
  });

  it("holds nothing for a signed-in member, whose screen opens at once", () => {
    session.set({ status: "signedIn", userId: "u", recovering: false });
    pendingLinks.setMemberReady(true);
    redirectSystemPath({ path: `https://app.two42.io/g/${G}/announcements`, initial: false });
    expect(pendingLinks.takeMember()).toBeNull();
    pendingLinks.setMemberReady(false);
  });

  it("holds a member screen opened during first-time setup", () => {
    session.set({ status: "signedIn", userId: "u", recovering: false });
    pendingLinks.setMemberReady(false);
    redirectSystemPath({ path: `https://app.two42.io/g/${G}/announcements`, initial: false });
    expect(pendingLinks.takeMember()).toBe(`/g/${G}/announcements`);
  });

  it("opens a page the app has no screen for on the web and stays where it is", () => {
    expect(redirectSystemPath({ path: `https://app.two42.io/g/${G}/prayer`, initial: false })).toBeNull();
    expect(openWeb).toHaveBeenCalledWith(`/g/${G}/prayer`);
  });

  it("waits to open a web page that launched the app", () => {
    expect(redirectSystemPath({ path: `https://app.two42.io/g/${G}/prayer`, initial: true })).toBe("/");
    expect(openWeb).not.toHaveBeenCalled();
    expect(pendingLinks.takeWeb()).toBe(`/g/${G}/prayer`);
  });

  it("passes the app's own auth return link through", () => {
    expect(redirectSystemPath({ path: "two42://auth/callback?code=x", initial: false })).toBe("two42://auth/callback?code=x");
  });
});
