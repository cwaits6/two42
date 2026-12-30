import { logWarn } from "@/log";

import { callbackParams, createSessionStore, messages, type AuthEvent, type AuthPort } from "./session";

type Listener = (event: AuthEvent, session: { user: { id: string } } | null) => void;

function fakeAuth(saved: { user: { id: string } } | null = null) {
  let listener: Listener = () => {};
  const auth = {
    getUser: jest.fn(async () => ({ data: { user: { id: "u1", email: "maya@example.com" } }, error: null })),
    getSession: jest.fn(async () => ({ data: { session: saved }, error: null })),
    onAuthStateChange: jest.fn((callback: Listener) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    }),
    signInWithPassword: jest.fn(async () => {
      listener("SIGNED_IN", { user: { id: "u1" } });
      return { error: null };
    }),
    signOut: jest.fn(async (options?: { scope: "others" | "local" }) => {
      if (options?.scope === "others") return { error: null };
      listener("SIGNED_OUT", null);
      return { error: null };
    }),
    resetPasswordForEmail: jest.fn(async () => ({ error: null })),
    exchangeCodeForSession: jest.fn(async (): Promise<{ data: object; error: null }> => {
      listener("SIGNED_IN", { user: { id: "u1" } });
      return { data: { redirectType: "recovery" }, error: null };
    }),
    setSession: jest.fn(async () => {
      listener("SIGNED_IN", { user: { id: "u1" } });
      return { error: null };
    }),
    updateUser: jest.fn(async () => ({ error: null })),
  } satisfies AuthPort;
  return { auth, emit: (event: AuthEvent, session: { user: { id: string } } | null) => listener(event, session) };
}

const redirectTo = "two42://auth/callback";
const passkeySignIn = async () => ({ ok: true }) as const;

describe("session store", () => {
  it("restores a saved session on launch", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    expect(store.get()).toEqual({ status: "loading" });
    await store.start();
    expect(store.get()).toEqual({ status: "signedIn", userId: "u1", recovering: false });
  });

  it("is signed out on launch with nothing saved", async () => {
    const store = createSessionStore(fakeAuth().auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("signs in, trimming the email", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.signIn("  maya@example.com ", "pw")).toEqual({ ok: true });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "maya@example.com", password: "pw" });
    expect(store.get()).toMatchObject({ status: "signedIn", userId: "u1" });
  });

  it("says the credentials don't match without saying which", async () => {
    const { auth } = fakeAuth();
    auth.signInWithPassword.mockResolvedValueOnce({ error: { code: "invalid_credentials", status: 400 } } as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.signIn("a@b.co", "x")).toEqual({ ok: false, message: messages.badCredentials });
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it.each([
    [{ code: "over_request_rate_limit", status: 429 }, messages.signInRateLimited],
    [{ code: "email_not_confirmed", status: 400 }, messages.signInFailed],
    [{ code: "unexpected_failure", status: 500 }, messages.signInFailed],
  ])("logs a failure that isn't wrong credentials and doesn't call it one (%o)", async (error, message) => {
    const { auth } = fakeAuth();
    auth.signInWithPassword.mockResolvedValueOnce({ error } as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    expect(await store.signIn("a@b.co", "x")).toEqual({ ok: false, message });
    expect(logWarn).toHaveBeenCalledWith("Sign in failed", error, { route: "/sign-in" });
  });

  it("tells a network failure apart from wrong credentials", async () => {
    const { auth } = fakeAuth();
    auth.signInWithPassword.mockResolvedValueOnce({ error: { name: "AuthRetryableFetchError", status: 0 } } as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    expect(await store.signIn("a@b.co", "x")).toEqual({ ok: false, message: messages.unreachable });
  });

  it("signs out once the cleanup has stopped this phone's notifications", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    const order: string[] = [];
    const beforeSignOut = jest.fn(async () => {
      order.push("cleanup");
      return true;
    });
    auth.signOut.mockImplementationOnce((async () => {
      order.push("signOut");
      return { error: null };
    }) as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn, beforeSignOut });
    await store.start();
    expect(await store.signOut()).toEqual({ ok: true });
    expect(order).toEqual(["cleanup", "signOut"]);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("passes on to the cleanup whether the person chose to delete their messages", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    const beforeSignOut = jest.fn(async () => true);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn, beforeSignOut });
    await store.start();
    await store.signOut({ deleteMessages: true });
    expect(beforeSignOut).toHaveBeenCalledWith({ deleteMessages: true });
  });

  it("signs out every session, which signs the in-app browser out of the web too", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    await store.signOut();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith();
  });

  it.each([
    ["answers false", async () => false],
    ["throws", async () => Promise.reject(new Error("offline"))],
  ])("signs out but says notifications may continue when the cleanup %s", async (_, beforeSignOut) => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    const store = createSessionStore(auth, { redirectTo, passkeySignIn, beforeSignOut });
    await store.start();
    expect(await store.signOut()).toEqual({ ok: false, message: messages.pushStillOn });
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("forgets the saved session on this phone when the server sign-out fails", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    auth.signOut.mockImplementationOnce((async () => ({ error: { name: "AuthRetryableFetchError", status: 0 } })) as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.signOut()).toEqual({ ok: true });
    expect(auth.signOut).toHaveBeenNthCalledWith(2, { scope: "local" });
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("is signed out on launch when reading the saved session throws", async () => {
    const { auth } = fakeAuth();
    auth.getSession.mockRejectedValueOnce(new Error("storage unavailable"));
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("sends the reset link back into the app", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    expect(await store.sendPasswordReset(" maya@example.com")).toEqual({ ok: true });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("maya@example.com", { redirectTo });
  });

  it("confirms the reset link when auth refuses it, so the answer never shows the account exists", async () => {
    const { auth } = fakeAuth();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { name: "AuthApiError", status: 429 } } as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    expect(await store.sendPasswordReset("maya@example.com")).toEqual({ ok: true });
  });

  it("says two42 is unreachable when the reset request never arrives", async () => {
    const { auth } = fakeAuth();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { name: "AuthRetryableFetchError", status: 0 } } as never);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    expect(await store.sendPasswordReset("maya@example.com")).toEqual({
      ok: false,
      message: "Couldn't reach two42. Check your connection and try again.",
    });
  });

  it("opens a PKCE reset link into Set password", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.openAuthLink("two42://auth/callback?code=abc")).toEqual({ ok: true, next: "setPassword" });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
    expect(store.get()).toEqual({ status: "signedIn", userId: "u1", recovering: true });
  });

  it("opens a token reset link into Set password", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    await store.openAuthLink("two42://auth/callback#access_token=a&refresh_token=r&type=recovery");
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" });
    expect(store.get()).toMatchObject({ recovering: true });
  });

  it("refuses a link with neither a code nor tokens, or one the server rejects", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.openAuthLink("two42://auth/callback?error=access_denied")).toEqual({
      ok: false,
      message: messages.linkExpired,
    });
    auth.exchangeCodeForSession.mockResolvedValueOnce({ error: { code: "otp_expired", status: 403 } } as never);
    expect(await store.openAuthLink("two42://auth/callback?code=old")).toEqual({
      ok: false,
      message: messages.linkExpired,
    });
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("checks a new password before saving it, and leaves recovery only when told to", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    await store.openAuthLink("two42://auth/callback?code=abc");
    expect(await store.updatePassword("short", "short")).toEqual({ ok: false, message: messages.passwordTooShort });
    expect(await store.updatePassword("long enough", "long enougj")).toEqual({
      ok: false,
      message: messages.passwordsDiffer,
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(await store.updatePassword("long enough", "long enough")).toEqual({ ok: true });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
    // The offer to delete the person's passkeys shows here first.
    expect(store.get()).toMatchObject({ recovering: true });
    store.finishRecovery();
    expect(store.get()).toEqual({ status: "signedIn", userId: "u1", recovering: false });
  });

  it("remembers once that a password was typed, already as the member area opens", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    const seen: boolean[] = [];
    store.subscribe(() => {
      if (store.get().status === "signedIn") seen.push(store.takePasswordSignIn());
    });
    await store.signIn("maya@example.com", "right");
    expect(seen).toEqual([true]);
    expect(store.takePasswordSignIn()).toBe(false);
  });

  it("forgets it when the password was wrong, at sign-out, and for a reset link", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    auth.signInWithPassword.mockResolvedValueOnce({ error: { code: "invalid_credentials" } } as never);
    await store.signIn("maya@example.com", "wrong");
    expect(store.takePasswordSignIn()).toBe(false);
    await store.signIn("maya@example.com", "right");
    await store.signOut();
    expect(store.takePasswordSignIn()).toBe(false);
    await store.openAuthLink("two42://auth/callback?code=abc");
    expect(store.takePasswordSignIn()).toBe(false);
  });

  it.each([
    [{ ok: true } as const, { ok: true }],
    [{ ok: false, why: "cancelled" } as const, { ok: false, message: null }],
    [{ ok: false, why: "deleted" } as const, { ok: false, message: "That passkey no longer signs you in. Sign in with your email and password." }],
    [{ ok: false, why: "failed" } as const, { ok: false, message: "Couldn't sign in with your passkey. Try again, or use your password." }],
  ])("a passkey sign-in of %j is %j, and never the password one", async (answer, result) => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn: async () => answer });
    await store.start();
    await expect(store.signInWithPasskey()).resolves.toEqual(result);
    expect(store.takePasswordSignIn()).toBe(false);
  });

  it("marks a recovery the auth client reports itself", async () => {
    const { auth, emit } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    emit("PASSWORD_RECOVERY", { user: { id: "u1" } });
    expect(store.get()).toMatchObject({ recovering: true });
  });
});

describe("callbackParams", () => {
  it("reads the query and the fragment", () => {
    expect(callbackParams("two42://auth/callback?code=a%2Bb#type=recovery")).toEqual({ code: "a+b", type: "recovery" });
  });

  it("drops a pair that won't decode", () => {
    expect(callbackParams("two42://auth/callback?code=%E0%A4%A&type=recovery")).toEqual({ type: "recovery" });
  });
});

describe("openAuthLink", () => {
  it("calls a damaged link expired", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.openAuthLink("two42://auth/callback?code=%E0%A4%A")).toEqual({
      ok: false,
      message: messages.linkExpired,
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("opens an email change link without asking for a new password", async () => {
    const { auth, emit } = fakeAuth();
    auth.exchangeCodeForSession.mockImplementationOnce(async () => {
      emit("SIGNED_IN", { user: { id: "u1" } });
      return { data: { redirectType: null }, error: null };
    });
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.openAuthLink("two42://auth/callback?code=abc")).toEqual({ ok: true, next: "emailChanged" });
    expect(store.get()).toEqual({ status: "signedIn", userId: "u1", recovering: false });
  });

  it("opens a token link without a recovery type as an email change", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.openAuthLink("two42://auth/callback#access_token=a&refresh_token=r&type=email_change")).toEqual({
      ok: true,
      next: "emailChanged",
    });
    expect(store.get()).toMatchObject({ recovering: false });
  });

  it("reports the first of two email change links without signing in", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(await store.openAuthLink("two42://auth/callback?message=Confirmation+link+accepted")).toEqual({
      ok: true,
      next: "emailConfirmedOne",
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(store.get()).toEqual({ status: "signedOut" });
  });

  it("calls a link with an error expired even when it carries a message", async () => {
    const { auth } = fakeAuth();
    const store = createSessionStore(auth, { redirectTo, passkeySignIn });
    await store.start();
    expect(
      await store.openAuthLink("two42://auth/callback?error=access_denied&message=Link+expired&code=abc"),
    ).toEqual({ ok: false, message: messages.linkExpired });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
});

describe("forgetHere", () => {
  it("forgets the session on this phone without asking the server anything", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    const beforeSignOut = jest.fn(async () => true);
    const forgetDevice = jest.fn(async () => undefined);
    const store = createSessionStore(auth, { redirectTo, passkeySignIn, beforeSignOut, forgetDevice });
    await store.start();
    await store.forgetHere();
    expect(store.get()).toEqual({ status: "signedOut" });
    expect(auth.signOut.mock.calls).toEqual([[{ scope: "local" }]]);
    expect(beforeSignOut).not.toHaveBeenCalled();
    expect(forgetDevice).toHaveBeenCalledTimes(1);
  });

  it("still signs out when this phone's cleanup or its sign-out fails", async () => {
    const { auth } = fakeAuth({ user: { id: "u1" } });
    auth.signOut.mockRejectedValueOnce(new Error("keychain"));
    const store = createSessionStore(auth, {
      redirectTo,
      passkeySignIn,
      forgetDevice: async () => {
        throw new Error("keychain");
      },
    });
    await store.start();
    await store.forgetHere();
    expect(store.get()).toEqual({ status: "signedOut" });
  });
});
