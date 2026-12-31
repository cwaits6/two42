// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakePasskeyClient,
  removePasskeyBrowser,
  stubAuthSettings,
  stubPasskeyBrowser,
  usedPasskey,
} from "@/lib/auth/passkeys.testing";
import { alerts, button, press, render, settle, text, unmount } from "@/components/passkeys/rendered.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fake: ReturnType<typeof fakePasskeyClient>;
const signInWithPassword = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { passkey: fake.passkey, signInWithPassword }, rpc: fake.rpc }),
}));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn() }));
let query = "";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(query) }));

const { LoginForm } = await import("./LoginForm");
const { PASSKEY_COPY: COPY } = await import("@/lib/auth/passkeys");

const replace = vi.fn();
let credentials: ReturnType<typeof stubPasskeyBrowser>;
const show = () => render(createElement(LoginForm));
const email = () => document.getElementById("email") as HTMLInputElement;

async function signIn() {
  email().value = "ada@example.test";
  (document.getElementById("password") as HTMLInputElement).value = "a password";
  await act(async () => document.querySelector("form")!.requestSubmit());
  await settle();
}

beforeEach(() => {
  query = "";
  replace.mockClear();
  signInWithPassword.mockReset().mockResolvedValue({ error: null });
  fake = fakePasskeyClient({ offer_due: true });
  stubAuthSettings(true);
  credentials = stubPasskeyBrowser();
  vi.stubGlobal("location", { ...window.location, replace });
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

it("never lets the browser put the password in the address when the page's scripts don't start", async () => {
  await show();
  email().value = "ada@example.test";
  (document.getElementById("password") as HTMLInputElement).value = "a password";
  expect([...new FormData(document.querySelector("form")!)]).toEqual([]);
});

it("signs in with the email and password entered", async () => {
  await show();
  await signIn();
  expect(signInWithPassword).toHaveBeenCalledWith({ email: "ada@example.test", password: "a password" });
});

describe("LoginForm with a passkey", () => {
  it("offers it beside the password, with a line for someone who has none", async () => {
    await show();
    expect(button(COPY.signIn)).toBeDefined();
    expect(text()).toContain("No passkey? Sign in with your email and password.");
    expect(button("Sign in")).toBeDefined();
  });

  it("signs in and opens the page asked for, in full", async () => {
    query = "redirect=/g/1/calendar?date=2";
    credentials.get.mockResolvedValue(usedPasskey());
    await show();
    await press(COPY.signIn);
    expect(replace).toHaveBeenCalledWith("/g/1/calendar?date=2");
  });

  it("stays as it was when the person cancels", async () => {
    credentials.get.mockRejectedValue(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    await show();
    email().value = "ada@example.test";
    await press(COPY.signIn);
    expect(alerts()).toEqual([]);
    expect(email().value).toBe("ada@example.test");
    expect(button(COPY.signIn)!.disabled).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ["a deleted passkey", false, "That passkey no longer signs you in. Sign in with your email and password."],
    ["any other failure", true, "Couldn't sign in with your passkey. Try again, or use your password."],
  ])("says what to do after %s", async (_what, registered, message) => {
    credentials.get.mockResolvedValue(usedPasskey());
    fake.passkey.verifyAuthentication.mockResolvedValue({ data: null, error: { code: "webauthn_verification_failed" } });
    fake.answers.registered = registered;
    await show();
    await press(COPY.signIn);
    expect(alerts()).toEqual([message]);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("LoginForm after a password", () => {
  it("goes to the offer when one is due, and keeps the page asked for", async () => {
    query = "redirect=/g/1/calendar?date=2";
    await show();
    await signIn();
    expect(replace).toHaveBeenCalledWith(`/add-passkey?next=${encodeURIComponent("/g/1/calendar?date=2")}`);
  });

  it.each([
    ["the offer isn't due", () => void (fake.state.offer_due = false)],
    ["a deleted passkey holds it back", () => void (fake.state.deleted_opens_backup = true)],
    ["the state can't be read", () => void fake.failing.add("own_passkey_state")],
  ])("goes straight on when %s", async (_why, set) => {
    set();
    await show();
    await signIn();
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it.each([
    ["passkeys are off", () => void stubAuthSettings(false)],
    ["the browser can't use one", () => removePasskeyBrowser()],
    ["the server doesn't say", () => void vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))))],
  ])("shows nothing of passkeys, and signs in as before, when %s", async (_why, set) => {
    set();
    await show();
    expect(button(COPY.signIn)).toBeUndefined();
    expect(text()).not.toContain("passkey");
    expect(alerts()).toEqual([]);
    await signIn();
    expect(replace).toHaveBeenCalledWith("/dashboard");
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("says so when the password is wrong", async () => {
    signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
    await show();
    await signIn();
    expect(alerts()).toEqual(["That email and password don't match. Try again, or reset your password."]);
    expect(replace).not.toHaveBeenCalled();
  });
});
