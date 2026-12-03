import { readFileSync } from "fs";
import { pathToFileURL } from "url";

import { ReadError } from "@/data/backend";

import {
  accountMessages,
  checkNewEmail,
  createAccount,
  emailHint,
  passwordErrors,
  passwordHint,
  RESET_RESEND_WAIT_MS,
  RESET_SENT,
  RESET_TOO_SOON,
} from "./account";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1") }));

const redirectTo = "two42://auth/callback";
const ME = "maya@example.com";

function fakeAuth() {
  return {
    getUser: jest.fn(async (): Promise<{ data: { user: { id: string; email?: string } | null }; error: { status?: number } | null }> => ({
      data: { user: { id: "u1", email: ME } },
      error: null,
    })),
    signInWithPassword: jest.fn(async (): Promise<{ error: { status?: number; code?: string } | null }> => ({ error: null })),
    updateUser: jest.fn(async (): Promise<{ error: { status?: number } | null }> => ({ error: null })),
    signOut: jest.fn(async (): Promise<{ error: unknown }> => ({ error: null })),
    resetPasswordForEmail: jest.fn(async (): Promise<{ error: { status?: number; name?: string } | null }> => ({ error: null })),
  };
}

describe("password rules", () => {
  it("asks for the current password and a long enough new one, then a matching confirmation", () => {
    expect(passwordErrors("", "short", "short")).toEqual({
      current: accountMessages.currentMissing,
      next: accountMessages.newTooShort,
    });
    expect(passwordErrors("old", "1234567", "1234567")).toEqual({ next: accountMessages.newTooShort });
    expect(passwordErrors("old", "12345678", "12345679")).toEqual({ confirm: accountMessages.confirmDiffers });
    expect(passwordErrors("old", "12345678", "12345678")).toEqual({});
  });
});

describe("email rules", () => {
  it.each(["", "   ", "name@", "name example.com"])("refuses %j", (raw) => {
    expect(checkNewEmail(raw, ME)).toEqual({ error: accountMessages.emailInvalid });
  });

  it("refuses the address in use, whatever its case and spacing", () => {
    expect(checkNewEmail(" Maya@Example.com ", "Maya@example.com")).toEqual({ error: accountMessages.emailSame });
  });

  it("accepts a new address, normalized", () => {
    expect(checkNewEmail(" New@Example.com", ME)).toEqual({ email: "new@example.com" });
  });
});

describe("changePassword", () => {
  it("calls nothing when the form has errors", async () => {
    const auth = fakeAuth();
    const result = await createAccount(auth, { redirectTo }).changePassword(ME, "", "x", "x");
    expect(result).toMatchObject({ ok: false, errors: { current: accountMessages.currentMissing } });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("refuses a wrong current password without changing anything", async () => {
    const auth = fakeAuth();
    auth.signInWithPassword.mockResolvedValueOnce({ error: { status: 400, code: "invalid_credentials" } });
    const result = await createAccount(auth, { redirectTo }).changePassword(ME, "wrong", "long enough", "long enough");
    expect(result).toEqual({ ok: false, errors: { current: accountMessages.wrongCurrent } });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 429, code: "over_request_rate_limit" }, "Couldn't change your password. Wait a minute, then try again."],
    [{ status: 0, code: undefined }, "Couldn't change your password. Check your connection and try again."],
  ])("doesn't blame the current password when checking it fails (%o)", async (error, message) => {
    const auth = fakeAuth();
    auth.signInWithPassword.mockResolvedValueOnce({ error });
    const result = await createAccount(auth, { redirectTo }).changePassword(ME, "old pass", "long enough", "long enough");
    expect(result).toEqual({ ok: false, message });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("checks the current password, changes it, and signs out only the other sessions", async () => {
    const auth = fakeAuth();
    expect(await createAccount(auth, { redirectTo }).changePassword(ME, "old pass", "long enough", "long enough")).toEqual({
      ok: true,
    });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: ME, password: "old pass" });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "long enough" });
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("still succeeds when the other sessions can't be signed out", async () => {
    const auth = fakeAuth();
    auth.signOut.mockResolvedValueOnce({ error: new Error("offline") });
    expect(await createAccount(auth, { redirectTo }).changePassword(ME, "old", "long enough", "long enough")).toEqual({ ok: true });
  });

  it("says the change failed when auth refuses it", async () => {
    const auth = fakeAuth();
    auth.updateUser.mockResolvedValueOnce({ error: { status: 422 } });
    expect(await createAccount(auth, { redirectTo }).changePassword(ME, "old", "long enough", "long enough")).toEqual({
      ok: false,
      message: accountMessages.passwordChangeFailed,
    });
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});

describe("changeEmail", () => {
  it("sends the normalized address with the app's link address", async () => {
    const auth = fakeAuth();
    expect(await createAccount(auth, { redirectTo }).changeEmail(ME, " New@Example.com")).toEqual({ ok: true });
    expect(auth.updateUser).toHaveBeenCalledWith({ email: "new@example.com" }, { emailRedirectTo: redirectTo });
  });

  it("refuses the address in use without calling auth", async () => {
    const auth = fakeAuth();
    expect(await createAccount(auth, { redirectTo }).changeEmail(ME, ME)).toEqual({ ok: false, error: accountMessages.emailSame });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("says the change couldn't start when auth refuses it", async () => {
    const auth = fakeAuth();
    auth.updateUser.mockResolvedValueOnce({ error: { status: 500 } });
    expect(await createAccount(auth, { redirectTo }).changeEmail(ME, "new@example.com")).toEqual({
      ok: false,
      message: accountMessages.emailChangeFailed,
    });
  });
});

describe("sendResetLink", () => {
  it("sends to the sign-in address, then asks to wait inside the window", async () => {
    const auth = fakeAuth();
    let clock = 1_000;
    const account = createAccount(auth, { redirectTo, now: () => clock });
    expect(await account.sendResetLink(ME)).toEqual({ kind: "sent", text: RESET_SENT });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(ME, { redirectTo });
    clock += RESET_RESEND_WAIT_MS - 1;
    expect(await account.sendResetLink(ME)).toEqual({ kind: "wait", text: RESET_TOO_SOON });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
    clock += 1;
    expect(await account.sendResetLink(ME)).toEqual({ kind: "sent", text: RESET_SENT });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(2);
  });

  it("keeps each address's wait separate", async () => {
    const auth = fakeAuth();
    const account = createAccount(auth, { redirectTo, now: () => 1_000 });
    expect(await account.sendResetLink(ME)).toEqual({ kind: "sent", text: RESET_SENT });
    expect(await account.sendResetLink(" Maya@Example.com ")).toEqual({ kind: "wait", text: RESET_TOO_SOON });
    expect(await account.sendResetLink("sam@example.com")).toEqual({ kind: "sent", text: RESET_SENT });
    expect(await account.sendResetLink(ME)).toEqual({ kind: "wait", text: RESET_TOO_SOON });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(2);
  });

  it("asks to wait when auth refuses a send too soon", async () => {
    const auth = fakeAuth();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { status: 429 } });
    expect(await createAccount(auth, { redirectTo }).sendResetLink(ME)).toEqual({ kind: "wait", text: RESET_TOO_SOON });
  });

  it.each([
    [{ name: "AuthRetryableFetchError", status: 0 }, "Couldn't send the reset link. Check your connection and try again."],
    [{ status: 500 }, "Couldn't send the reset link. Try again."],
    [{ name: "AuthRetryableFetchError", status: 500 }, "Couldn't send the reset link. Try again."],
    [{ status: 403 }, "Couldn't send the reset link. You don't have permission to do that."],
  ])("shows the web's failure line for %o", async (error, text) => {
    const auth = fakeAuth();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error });
    expect(await createAccount(auth, { redirectTo }).sendResetLink(ME)).toEqual({ kind: "notSent", text });
  });
});

describe("signInEmail", () => {
  it("reads the auth sign-in address", async () => {
    expect(await createAccount(fakeAuth(), { redirectTo }).signInEmail()).toBe(ME);
  });

  it.each([
    [{ data: { user: null }, error: { status: 401 } }],
    [{ data: { user: { id: "u1" } }, error: null }],
  ])("fails with a reference when there is no address (%o)", async (answer) => {
    const auth = fakeAuth();
    auth.getUser.mockResolvedValueOnce(answer);
    await expect(createAccount(auth, { redirectTo }).signInEmail()).rejects.toEqual(new ReadError("ref-1"));
  });
});

describe("copy shared with the web's sign-in and security card", () => {
  const REPO = new URL("../../../", pathToFileURL(`${__dirname}/`));
  const web = readFileSync(new URL("app/settings/SignInSecurityCard.tsx", REPO), "utf8")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");
  const { passwordChangeFailed, emailChangeFailed, ...fixed } = accountMessages;

  it.each(Object.entries({ RESET_SENT, RESET_TOO_SOON, passwordHint, emailHint, ...fixed }))("%s matches the web", (_, text) => {
    expect(web).toContain(text);
  });

  it("builds the failure lines the web builds", () => {
    expect([passwordChangeFailed, emailChangeFailed]).toEqual([
      "Couldn't change your password. Try again.",
      "Couldn't start the email change. Try again.",
    ]);
    expect(web).toContain('failureMessage("change your password")');
    expect(web).toContain('failureMessage("start the email change")');
    expect(web).toContain("RESET_RESEND_WAIT_MS = 60_000");
  });

  it("uses the web's next steps for a failed reset send", () => {
    const errorCopy = readFileSync(new URL("lib/errorCopy.ts", REPO), "utf8");
    for (const step of [
      '401: "Sign in again, then try again."',
      '403: "You don\'t have permission to do that."',
      '429: "Wait a minute, then try again."',
      "Check your connection and try again.`",
    ]) {
      expect(errorCopy).toContain(step);
    }
  });
});
