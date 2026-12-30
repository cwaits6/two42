import type { SessionState } from "@/auth/session";
import { createStore } from "@/shared/store";

import { sweepMessages } from "./forgetMessages";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const signedIn = (userId: string): SessionState => ({ status: "signedIn", userId, recovering: false });

function started(initial: SessionState = { status: "loading" }) {
  const session = createStore<SessionState>(initial);
  const listeners = new Set<(active: boolean) => void>();
  const foreground = {
    listen(onChange: (active: boolean) => void) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
  const sweep = jest.fn(async () => {});
  const stop = sweepMessages(session, foreground, sweep);
  return { session, sweep, stop, setActive: (active: boolean) => listeners.forEach((listener) => listener(active)) };
}

describe("sweepMessages", () => {
  it("looks when the phone signs out", () => {
    const { session, sweep } = started();
    session.set(signedIn(A));
    sweep.mockClear();
    session.set({ status: "signedOut" });
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it("looks when another account signs in", () => {
    const { session, sweep } = started(signedIn(A));
    sweep.mockClear();
    session.set(signedIn(B));
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it("looks again on the next change of session after one that failed", async () => {
    const { session, sweep } = started(signedIn(A));
    sweep.mockRejectedValueOnce(new Error("busy"));
    session.set({ status: "signedOut" });
    await Promise.resolve();
    session.set(signedIn(B));
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it("looks for a phone that starts signed out, since a sign-in can have ended while the app was closed", () => {
    const { session, sweep } = started();
    expect(sweep).not.toHaveBeenCalled();
    session.set({ status: "signedOut" });
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it("looks each time the app comes to the front, and not when it leaves", () => {
    const { sweep, setActive, stop } = started({ status: "signedOut" });
    sweep.mockClear();
    setActive(false);
    expect(sweep).not.toHaveBeenCalled();
    setActive(true);
    expect(sweep).toHaveBeenCalledTimes(1);
    stop();
    setActive(true);
    expect(sweep).toHaveBeenCalledTimes(1);
  });
});
