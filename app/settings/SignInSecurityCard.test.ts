// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = { signInWithPassword: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() };
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { SignInSecurityCard } = await import("./SignInSecurityCard");

let root: Root;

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
