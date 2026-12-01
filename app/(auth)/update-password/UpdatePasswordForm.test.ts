// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = { getUser: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() };
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { UpdatePasswordForm } = await import("./UpdatePasswordForm");

const SIGN_OUT_FAILED = "Signing out other sessions after a password change failed";
const { SIGN_OUT_OTHERS_WAIT_MS } = await import("@/lib/auth/signOutOtherSessions");

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  auth.getUser.mockResolvedValue({ data: { user: { id: "ada" } } });
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function setNewPassword() {
  await act(async () => root.render(createElement(UpdatePasswordForm)));
  for (const id of ["password", "confirmPassword"]) {
    (container.querySelector(`#${id}`) as HTMLInputElement).value = "a new password";
  }
  await act(async () => container.querySelector("form")!.requestSubmit());
}

describe("UpdatePasswordForm", () => {
  it("signs out every other session, keeps this one and goes Home", async () => {
    await setNewPassword();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(router.replace).toHaveBeenCalledWith("/dashboard");
    expect(logError).not.toHaveBeenCalled();
  });

  it("still changes the password and goes Home, and logs, when signing out other sessions fails", async () => {
    auth.signOut.mockResolvedValue({ error: { message: "down" } });
    await setNewPassword();
    expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(router.replace).toHaveBeenCalledWith("/dashboard");
    expect(logError).toHaveBeenCalledWith(SIGN_OUT_FAILED, expect.anything(), { route: "/update-password" });
  });

  it("still changes the password and goes Home, and logs, when signing out other sessions throws", async () => {
    auth.signOut.mockRejectedValue(new Error("lock"));
    await setNewPassword();
    expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(router.replace).toHaveBeenCalledWith("/dashboard");
    expect(logError).toHaveBeenCalledWith(SIGN_OUT_FAILED, expect.anything(), { route: "/update-password" });
  });

  it("finishes the password change, and logs, when signing out other sessions never answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      auth.signOut.mockReturnValue(new Promise(() => {}));
      await setNewPassword();
      expect(toast.success).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_OUT_OTHERS_WAIT_MS);
      });
      expect(toast.success).toHaveBeenCalledWith("Password changed.");
    expect(router.replace).toHaveBeenCalledWith("/dashboard");
      expect(logError).toHaveBeenCalledWith(SIGN_OUT_FAILED, expect.anything(), { route: "/update-password" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("signs nobody out when the password change fails", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "weak_password", status: 422 } });
    await setNewPassword();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalledWith("/dashboard");
  });
});
