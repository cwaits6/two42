// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePasskeyClient, onePasskey, stubAuthSettings } from "@/lib/auth/passkeys.testing";
import { settle, text } from "@/components/passkeys/rendered.testing";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = {
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(),
};
const passkeys = fakePasskeyClient();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { ...auth, passkey: passkeys.passkey }, rpc: passkeys.rpc }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args), logWarn: vi.fn() }));

const { SignInSecurityCard } = await import("./SignInSecurityCard");

let root: Root;

beforeEach(() => {
  passkeys.state.passkeys = [];
  stubAuthSettings(false);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function open(panel: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(SignInSecurityCard, { currentEmail: "ada@example.test" })));
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === panel)!;
  await act(async () => button.click());
  return document.querySelector("form")!;
}

describe("SignInSecurityCard required fields", () => {
  it("announces each starred password field as required", async () => {
    expectRequiredConvention(await open("Change password"));
  });

  it("announces the new email as required", async () => {
    expectRequiredConvention(await open("Change email"));
  });
});

const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

async function changePassword() {
  const form = await open("Change password");
  for (const [id, value] of [
    ["current-password", "old password"],
    ["new-password", "a new password"],
    ["confirm-password", "a new password"],
  ]) {
    const input = document.getElementById(id) as HTMLInputElement;
    await act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => form.requestSubmit());
}

const SIGN_OUT_FAILED = "Signing out other sessions after a password change failed";
const { SIGN_OUT_OTHERS_WAIT_MS } = await import("@/lib/auth/signOutOtherSessions");

describe("SignInSecurityCard password change", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.signInWithPassword.mockResolvedValue({ error: null });
    auth.updateUser.mockResolvedValue({ error: null });
    auth.signOut.mockResolvedValue({ error: null });
  });

  it("signs out every other session and keeps this one", async () => {
    await changePassword();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(logError).not.toHaveBeenCalled();
  });

  it("still shows the password as changed, and logs, when signing out other sessions fails", async () => {
    auth.signOut.mockResolvedValue({ error: { message: "down" } });
    await changePassword();
    expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(logError).toHaveBeenCalledWith(SIGN_OUT_FAILED, expect.anything(), { route: "/settings" });
  });

  it("still shows the password as changed, and logs, when signing out other sessions throws", async () => {
    auth.signOut.mockRejectedValue(new Error("lock"));
    await changePassword();
    expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(logError).toHaveBeenCalledWith(SIGN_OUT_FAILED, expect.anything(), { route: "/settings" });
  });

  it("finishes the password change, and logs, when signing out other sessions never answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      auth.signOut.mockReturnValue(new Promise(() => {}));
      await changePassword();
      expect(toast.success).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_OUT_OTHERS_WAIT_MS);
      });
      expect(toast.success).toHaveBeenCalledWith("Password changed.");
      expect(logError).toHaveBeenCalledWith(SIGN_OUT_FAILED, expect.anything(), { route: "/settings" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("signs nobody out when the password change fails", async () => {
    auth.updateUser.mockResolvedValue({ error: { message: "weak" } });
    await changePassword();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

const { RESET_SENT, RESET_TOO_SOON, RESET_RESEND_WAIT_MS } = await import("./SignInSecurityCard");

async function selectReset() {
  const link = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.startsWith("We'll email you a link"),
  )!;
  await act(async () => link.click());
}

const statusText = () => document.querySelector('[role="status"]')?.textContent ?? null;
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;

describe("SignInSecurityCard password reset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  });

  it("emails the reset link to the sign-in address and confirms in place", async () => {
    await open("Change password");
    await selectReset();
    expect(passkeys.rpc).not.toHaveBeenCalled();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("ada@example.test", {
      redirectTo: `${window.location.origin}/api/auth/callback?next=/update-password`,
    });
    expect(statusText()).toBe(RESET_SENT);
    expect(alertText()).toBeNull();
  });

  it("refuses a second send within a minute, and sends again after it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open("Change password");
      await selectReset();
      await selectReset();
      expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
      expect(statusText()).toBe(RESET_TOO_SOON);
      expect(alertText()).toBeNull();

      vi.advanceTimersByTime(RESET_RESEND_WAIT_MS);
      await selectReset();
      expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(2);
      expect(statusText()).toBe(RESET_SENT);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says to wait when auth refuses the send as too soon", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { status: 429 } });
    await open("Change password");
    await selectReset();
    expect(statusText()).toBe(RESET_TOO_SOON);
    expect(alertText()).toBeNull();
  });

  it("shows an error when the send fails, and sends on the next try", async () => {
    auth.resetPasswordForEmail
      .mockResolvedValueOnce({ error: { status: 500 } })
      .mockResolvedValueOnce({ error: null });
    await open("Change password");
    await selectReset();
    expect(alertText()).toBe("Couldn't send the reset link. Try again.");
    expect(statusText()).toBeNull();
    expect(logError).toHaveBeenCalledWith("Failed to send the password link", expect.anything(), {
      route: "/settings",
    });

    await selectReset();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(2);
    expect(statusText()).toBe(RESET_SENT);
    expect(alertText()).toBeNull();
  });
});

describe("SignInSecurityCard and passkeys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.signInWithPassword.mockResolvedValue({ error: null });
    auth.updateUser.mockResolvedValue({ error: null });
    auth.signOut.mockResolvedValue({ error: null });
  });
  const link = () => document.querySelector('a[href="/settings/passkeys"]');

  it("links to them only while they are on", async () => {
    await open("Change email");
    await settle();
    expect(link()).toBeNull();
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    stubAuthSettings(true);
    await open("Change email");
    await settle();
    expect(link()?.textContent).toBe("Passkeys");
  });

  it("offers to delete them after a password change", async () => {
    stubAuthSettings(true);
    passkeys.state.passkeys = [onePasskey({ opens_backup: true })];
    await changePassword();
    await settle();
    expect(text()).toContain("Delete your passkeys too?");
    expect(text()).toContain("This passkey also opens your Messages backup.");
  });

  it("offers nothing when the password wasn't changed", async () => {
    stubAuthSettings(true);
    passkeys.state.passkeys = [onePasskey()];
    auth.updateUser.mockResolvedValue({ error: { code: "weak_password" } });
    await changePassword();
    await settle();
    expect(text()).not.toContain("Delete your passkeys too?");
  });
});
