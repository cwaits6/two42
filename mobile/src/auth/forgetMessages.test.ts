import type { SessionState } from "@/auth/session";
import { createStore } from "@/shared/store";

import { forgetMessagesOnSignOut } from "./forgetMessages";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const signedIn = (userId: string): SessionState => ({ status: "signedIn", userId, recovering: false });

describe("forgetMessagesOnSignOut", () => {
  it("deletes a member's messages when the phone signs out", () => {
    const session = createStore<SessionState>({ status: "loading" });
    const forget = jest.fn(async () => {});
    forgetMessagesOnSignOut(session, forget);
    session.set(signedIn(A));
    expect(forget).not.toHaveBeenCalled();
    session.set({ status: "signedOut" });
    expect(forget).toHaveBeenCalledTimes(1);
    expect(forget).toHaveBeenCalledWith(A);
  });

  it("keeps them across a token refresh, and deletes them when another account signs in", () => {
    const session = createStore<SessionState>({ status: "loading" });
    const forget = jest.fn(async () => {});
    forgetMessagesOnSignOut(session, forget);
    session.set(signedIn(A));
    session.set(signedIn(A));
    expect(forget).not.toHaveBeenCalled();
    session.set(signedIn(B));
    expect(forget).toHaveBeenCalledWith(A);
  });

  it("tries a failed deletion again on the next change of session, until it succeeds", async () => {
    const session = createStore<SessionState>({ status: "loading" });
    const forget = jest.fn<Promise<void>, [string]>().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined);
    forgetMessagesOnSignOut(session, forget);
    session.set(signedIn(A));
    session.set({ status: "signedOut" });
    await Promise.resolve();
    await Promise.resolve();
    session.set(signedIn(B));
    expect(forget).toHaveBeenCalledTimes(2);
    expect(forget).toHaveBeenLastCalledWith(A);
    await Promise.resolve();
    await Promise.resolve();
    session.set(signedIn(B));
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it("does nothing for a phone that starts signed out", () => {
    const session = createStore<SessionState>({ status: "loading" });
    const forget = jest.fn(async () => {});
    forgetMessagesOnSignOut(session, forget);
    session.set({ status: "signedOut" });
    expect(forget).not.toHaveBeenCalled();
  });
});
