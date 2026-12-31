// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakePasskeyClient,
  madePasskey,
  removePasskeyBrowser,
  stubAuthSettings,
  stubPasskeyBrowser,
} from "@/lib/auth/passkeys.testing";
import { alerts, button, press, render, text, unmount } from "@/components/passkeys/rendered.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fake: ReturnType<typeof fakePasskeyClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { passkey: fake.passkey }, rpc: fake.rpc }) }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn() }));

const { AddPasskeyOffer } = await import("./AddPasskeyOffer");
const { PASSKEY_COPY: COPY } = await import("@/lib/auth/passkeys");

const replace = vi.fn();
let credentials: ReturnType<typeof stubPasskeyBrowser>;
const show = () => render(createElement(AddPasskeyOffer, { next: "/g/1" }));
const claims = () => fake.rpc.mock.calls.filter(([fn]) => fn === "passkey_offer_claim");

beforeEach(() => {
  replace.mockClear();
  fake = fakePasskeyClient();
  stubAuthSettings(true);
  credentials = stubPasskeyBrowser();
  vi.stubGlobal("location", { ...window.location, replace });
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

describe("AddPasskeyOffer", () => {
  it("shows the offer it claimed, and goes on after Not now", async () => {
    await show();
    expect(text()).toContain("Sign in with a passkey next time.");
    expect(claims()).toHaveLength(1);
    await press(COPY.notNow);
    expect(replace).toHaveBeenCalledWith("/g/1");
    expect(credentials.create).not.toHaveBeenCalled();
  });

  it("adds a passkey, then goes on", async () => {
    credentials.create.mockResolvedValue(madePasskey());
    await show();
    await press(COPY.add);
    expect(fake.passkey.verifyRegistration).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/g/1");
  });

  it("stays with no error when the person cancels, and says when it failed", async () => {
    credentials.create.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    await show();
    await press(COPY.add);
    expect(alerts()).toEqual([]);
    expect(button(COPY.add)!.disabled).toBe(false);
    credentials.create.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "UnknownError" }));
    await press(COPY.add);
    expect(alerts()).toEqual([COPY.notAdded]);
    expect(replace).not.toHaveBeenCalled();
  });

  it("goes on when the claim says no", async () => {
    fake.answers.claim = false;
    await show();
    expect(button(COPY.add)).toBeUndefined();
    expect(replace).toHaveBeenCalledWith("/g/1");
  });

  it.each([
    ["the browser can't use a passkey", () => removePasskeyBrowser()],
    ["passkeys are off", () => void stubAuthSettings(false)],
  ])("goes on without using the offer up when %s", async (_why, set) => {
    set();
    await show();
    expect(claims()).toHaveLength(0);
    expect(replace).toHaveBeenCalledWith("/g/1");
  });
});
