// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc: (...a: unknown[]) => rpc(...a) }) }));

const { InviteSignupForm } = await import("./InviteSignupForm");
const { JoinGroupButton } = await import("./JoinGroupButton");

const TOKEN = "6d4ee000-0000-4000-8000-000000000003";
let root: Root;
let container: HTMLElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  rpc.mockReset();
});

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("InviteSignupForm through a link that asks first", () => {
  it("sends a request and says the leaders will email when they let them in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ success: true, emailSent: false, pending: true, awaiting: "leader" }), {
          status: 200,
        }),
      ),
    );
    await act(async () => root.render(createElement(InviteSignupForm, { token: TOKEN, groupName: "Tuesday Class", asksFirst: true })));
    expect(button("Continue")).toBeUndefined();
    await act(async () => {
      type("invite-name", "Ana Ruiz");
      type("invite-email", "ana@example.test");
    });
    await act(async () => button("Send request")!.click());

    expect(container.textContent).toContain("Request sent");
    expect(container.textContent).toContain(
      "Your request was sent to the leaders of Tuesday Class. You'll get an email at ana@example.test when they let you in.",
    );
  });

  it("keeps Continue on an open link", async () => {
    await act(async () => root.render(createElement(InviteSignupForm, { token: TOKEN, groupName: "Tuesday Class" })));
    expect(button("Continue")).toBeDefined();
  });
});

describe("JoinGroupButton through a link that asks first", () => {
  it("sends a request and says it went to the leaders", async () => {
    rpc.mockResolvedValue({ data: "requested", error: null });
    await act(async () =>
      root.render(
        createElement(JoinGroupButton, { token: TOKEN, groupId: "g1", groupName: "Tuesday Class", asksFirst: true }),
      ),
    );
    expect(button("Join group")).toBeUndefined();
    await act(async () => button("Send request")!.click());

    expect(rpc).toHaveBeenCalledWith("group_invite_join", { _token: TOKEN });
    expect(container.textContent).toContain("Request sent");
    expect(container.textContent).toContain("Your request was sent to the leaders of Tuesday Class.");
  });
});
