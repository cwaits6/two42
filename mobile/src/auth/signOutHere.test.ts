import { router } from "expo-router";
import { Alert } from "react-native";

import type { SessionState } from "@/auth/session";
import { backend, session } from "@/services";

import { needsSignOutPage, signOutHere, signOutNow } from "./signOutHere";

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("@/services", () => ({
  backend: { signOutChoice: jest.fn() },
  session: { get: jest.fn(), signOut: jest.fn() },
}));

const choice = jest.mocked(backend.signOutChoice);
const signOut = jest.mocked(session.signOut);
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const state = (next: SessionState) => jest.mocked(session.get).mockReturnValue(next);

beforeEach(() => {
  jest.clearAllMocks();
  state({ status: "signedIn", userId: "me", recovering: false });
  signOut.mockResolvedValue({ ok: true });
});

describe("Sign out", () => {
  it.each(["lock", "delete"] as const)("opens the page and signs nobody out when it would %s messages", async (answer) => {
    choice.mockResolvedValue(answer);
    await signOutHere();
    expect(choice).toHaveBeenCalledWith("me");
    expect(router.push).toHaveBeenCalledWith("/sign-out");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("signs out at once when the phone holds no messages", async () => {
    choice.mockResolvedValue("none");
    await signOutHere();
    expect(router.push).not.toHaveBeenCalled();
    expect(signOut.mock.calls).toEqual([[{}]]);
  });

  it("opens the page when the phone can't say what it holds", async () => {
    choice.mockRejectedValue(new Error("disk"));
    await expect(needsSignOutPage()).resolves.toBe(true);
    await signOutHere();
    expect(router.push).toHaveBeenCalledWith("/sign-out");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("never opens the page for someone who isn't signed in", async () => {
    state({ status: "signedOut" });
    await signOutHere();
    expect(choice).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("passes on the choice to delete, and says when notifications couldn't be stopped", async () => {
    signOut.mockResolvedValue({ ok: false, message: "Still on" });
    await signOutNow({ deleteMessages: true });
    expect(signOut).toHaveBeenCalledWith({ deleteMessages: true });
    expect(alert).toHaveBeenCalledWith("Signed out", "Still on");
  });
});
