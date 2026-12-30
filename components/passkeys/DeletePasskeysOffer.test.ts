// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePasskeyClient, onePasskey, removePasskeyBrowser, stubAuthSettings, stubPasskeyBrowser } from "@/lib/auth/passkeys.testing";
import { alerts, button, press, render, text, unmount } from "./rendered.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fake: ReturnType<typeof fakePasskeyClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { passkey: fake.passkey }, rpc: fake.rpc }) }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn() }));

const { DeletePasskeysOffer } = await import("./DeletePasskeysOffer");
const { PASSKEY_COPY: COPY } = await import("@/lib/auth/passkeys");

const onDone = vi.fn();
const show = () => render(createElement(DeletePasskeysOffer, { onDone }));

beforeEach(() => {
  onDone.mockClear();
  fake = fakePasskeyClient({ passkeys: [onePasskey(), onePasskey({ id: "p2" })] });
  stubAuthSettings(true);
  stubPasskeyBrowser();
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

describe("DeletePasskeysOffer", () => {
  it("offers to delete every passkey, and deletes them all", async () => {
    await show();
    expect(text()).toContain(COPY.deleteAllTitle);
    expect(text()).toContain(COPY.deleteAllBody);
    expect(text()).not.toContain(COPY.opensBackup);
    expect(onDone).not.toHaveBeenCalled();
    await press(COPY.deleteAllConfirm);
    expect(fake.passkey.delete.mock.calls.map(([p]) => p.passkeyId)).toEqual(["p1", "p2"]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("keeps them", async () => {
    await show();
    await press(COPY.keepAll);
    expect(fake.passkey.delete).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("says once when one opens the Messages backup", async () => {
    fake.state.passkeys = [onePasskey({ opens_backup: true }), onePasskey({ id: "p2", opens_backup: true })];
    await show();
    expect(text().split(COPY.opensBackup)).toHaveLength(2);
  });

  it("stays, and can be tried again, when one couldn't be deleted", async () => {
    fake.failing.add("delete");
    await show();
    await press(COPY.deleteAllConfirm);
    expect(alerts()).toEqual([COPY.notDeletedAll]);
    expect(onDone).not.toHaveBeenCalled();
    fake.failing.clear();
    await press(COPY.deleteAllConfirm);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("shows in a browser that can't use a passkey", async () => {
    removePasskeyBrowser();
    await show();
    expect(button(COPY.deleteAllConfirm)).toBeDefined();
  });

  it.each([
    ["there are none", () => void (fake.state.passkeys = [])],
    ["passkeys are off", () => void stubAuthSettings(false)],
    ["passkeys are off and can't be read", () => (fake.failing.add("own_passkey_state"), void stubAuthSettings(false))],
  ])("asks nothing and goes on when %s", async (_why, set) => {
    set();
    await show();
    expect(text()).toBe("");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the list", () => void fake.failing.add("own_passkey_state")],
    ["whether passkeys are on", () => vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))))],
  ])("says so when %s couldn't be read, and tries again", async (_what, unread) => {
    unread();
    await show();
    expect(text()).toContain(COPY.unreadTitle);
    expect(text()).toContain(COPY.unreadBody);
    expect(onDone).not.toHaveBeenCalled();
    fake.failing.clear();
    stubAuthSettings(true);
    await press(COPY.tryAgain);
    expect(text()).toContain(COPY.deleteAllTitle);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("lets the person go on without checking", async () => {
    fake.failing.add("own_passkey_state");
    await show();
    await press(COPY.notNow);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
