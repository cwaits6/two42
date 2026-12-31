// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakePasskeyClient,
  madePasskey,
  onePasskey,
  removePasskeyBrowser,
  stubAuthSettings,
  stubPasskeyBrowser,
} from "@/lib/auth/passkeys.testing";
import { alerts, button, press, render, text, unmount } from "@/components/passkeys/rendered.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fake: ReturnType<typeof fakePasskeyClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { passkey: fake.passkey }, rpc: fake.rpc }) }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { PasskeyList } = await import("./PasskeyList");
const { PASSKEY_COPY: COPY } = await import("@/lib/auth/passkeys");

const show = () => render(createElement(PasskeyList));
const deleteFirst = () => press("Delete Apple Passwords, added December 1, 2026");
let credentials: ReturnType<typeof stubPasskeyBrowser>;

beforeEach(() => {
  toast.success.mockClear();
  fake = fakePasskeyClient({ passkeys: [onePasskey({ last_used_at: "2026-12-05T12:00:00Z" })] });
  stubAuthSettings(true);
  credentials = stubPasskeyBrowser();
  credentials.create.mockImplementation(async () => {
    fake.state.passkeys.push(onePasskey({ id: "p2", name: null }));
    return madePasskey();
  });
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

describe("PasskeyList", () => {
  it("lists each passkey with when it was added and last used", async () => {
    await show();
    expect(text()).toContain("Apple Passwords");
    expect(text()).toContain("Added December 1, 2026");
    expect(text()).toContain("Last used December 5, 2026");
  });

  it("adds one, with no warning", async () => {
    fake.state.passkeys = [];
    await show();
    expect(text()).toContain(COPY.empty);
    await press(COPY.add);
    expect(toast.success).toHaveBeenCalledWith(COPY.added);
    expect(document.querySelectorAll("li")).toHaveLength(1);
    expect(text()).toContain(COPY.unnamed);
  });

  it("says nothing when the person cancels, and why when it fails", async () => {
    credentials.create.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    await show();
    await press(COPY.add);
    expect(alerts()).toEqual([]);
    credentials.create.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "InvalidStateError" }));
    await press(COPY.add);
    expect(alerts()).toEqual([COPY.excluded]);
  });

  it("asks before deleting, then deletes", async () => {
    await show();
    await deleteFirst();
    expect(text()).toContain(COPY.deleteTitle);
    expect(text()).toContain(COPY.deleteBody);
    expect(text()).not.toContain(COPY.opensBackup);
    await press(COPY.cancel);
    expect(fake.passkey.delete).not.toHaveBeenCalled();
    await deleteFirst();
    await press(COPY.deleteConfirm);
    expect(fake.passkey.delete).toHaveBeenCalledWith({ passkeyId: "p1" });
    expect(text()).toContain(COPY.empty);
    expect(toast.success).toHaveBeenCalledWith(COPY.deletedDone);
  });

  it("says in the confirmation when the passkey opens the Messages backup", async () => {
    fake.state.passkeys = [onePasskey({ opens_backup: true })];
    await show();
    await deleteFirst();
    expect(text()).toContain(COPY.opensBackup);
  });

  it("keeps the confirmation open when the passkey couldn't be deleted", async () => {
    fake.failing.add("delete");
    await show();
    await deleteFirst();
    await press(COPY.deleteConfirm);
    expect(alerts()).toEqual([COPY.notDeleted]);
  });

  it("warns before adding while only a deleted passkey opens the backup, and lets the person go on or cancel", async () => {
    fake.state.deleted_opens_backup = true;
    await show();
    await press(COPY.add);
    expect(text()).toContain(COPY.warnTitle);
    expect(text()).toContain(COPY.warnBody);
    expect(credentials.create).not.toHaveBeenCalled();
    await press(COPY.cancel);
    expect(credentials.create).not.toHaveBeenCalled();
    await press(COPY.add);
    const both = [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === COPY.add);
    both.at(-1)!.click();
    await vi.waitFor(() => expect(credentials.create).toHaveBeenCalledTimes(1));
  });

  it("warns from what the server says when Add is pressed, not from an older page", async () => {
    await show();
    fake.state.passkeys = [];
    fake.state.deleted_opens_backup = true;
    await press(COPY.add);
    expect(text()).toContain(COPY.warnTitle);
    await press(COPY.cancel);
    fake.failing.add("own_passkey_state");
    await press(COPY.add);
    expect(alerts()).toEqual([COPY.notAdded]);
    expect(credentials.create).not.toHaveBeenCalled();
  });

  it("reads the list again after a failed add", async () => {
    fake.passkey.verifyRegistration.mockResolvedValueOnce({ data: null, error: { code: "unexpected_failure" } });
    await show();
    await press(COPY.add);
    expect(alerts()).toEqual([COPY.notAdded]);
    expect(document.querySelectorAll("li")).toHaveLength(2);
  });

  it("still lists and deletes in a browser that can't use a passkey, with no way to add one", async () => {
    removePasskeyBrowser();
    await show();
    expect(button(COPY.add)).toBeUndefined();
    await deleteFirst();
    await press(COPY.deleteConfirm);
    expect(text()).toContain(COPY.empty);
  });

  it("says when the passkeys couldn't be read, offers no Add, and tries again", async () => {
    fake.failing.add("own_passkey_state");
    await show();
    expect(alerts()).toEqual(["Couldn't load your passkeys."]);
    expect(button(COPY.add)).toBeUndefined();
    fake.failing.clear();
    await press("Try again");
    expect(text()).toContain("Apple Passwords");
  });
});
