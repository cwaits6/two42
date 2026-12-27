// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASKED = "2026-11-01T12:00:00.123456+00:00";
let result: { data?: string; error: { code: string } | null };
const rpc = vi.fn<(fn: string, args: unknown) => Promise<typeof result>>(async () => result);
const refresh = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { AskToJoin } = await import("./AskToJoin");

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  result = { data: ASKED, error: null };
  rpc.mockClear();
  refresh.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(askedAt: string | null) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(AskToJoin, { teamId: "t1", request: { askedAt } })));
}

const button = (name: string) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
const click = (name: string) => act(async () => button(name)!.click());

describe("AskToJoin", () => {
  it("invites a person who can ask, then shows the request as sent with a way to cancel", async () => {
    await mount(null);
    expect(container.textContent).toContain("You can ask to join this team.");
    expect(button("Cancel request")).toBeUndefined();

    await click("Ask to join");

    expect(rpc).toHaveBeenCalledWith("team_join_request_ask", { _team_id: "t1" });
    expect(container.querySelector("h2")?.textContent).toBe("Request sent");
    expect(container.textContent).toContain("Your request is waiting for an answer.");
    // The lines that invite the person to ask give way to the request.
    expect(container.textContent).not.toContain("You can ask to join this team.");
    expect(button("Ask to join")).toBeUndefined();
    expect(button("Cancel request")).toBeDefined();
    expect(refresh).toHaveBeenCalled();
  });

  it("cancels at once, says so and reads the page again", async () => {
    await mount(ASKED);
    await click("Cancel request");

    expect(rpc).toHaveBeenCalledWith("team_join_request_cancel", { _team_id: "t1", _asked_at: ASKED });
    expect(toast.success).toHaveBeenCalledWith("Request cancelled.");
    expect(button("Ask to join")).toBeDefined();
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    ["TJ002", "This team isn't taking requests right now."],
    ["TJ003", "You're already on this team."],
    ["57014", "Couldn't send your request. Try again."],
  ])("says why a request could not be sent (%s) and sends none", async (code, message) => {
    result = { error: { code } };
    await mount(null);
    await click("Ask to join");

    expect(toast.error).toHaveBeenCalledWith(message);
    expect(container.textContent).not.toContain("Request sent");
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    ["TJ005", "Your request was already answered."],
    ["57014", "Couldn't cancel your request. Try again."],
  ])("says why a request could not be cancelled (%s)", async (code, message) => {
    result = { error: { code } };
    await mount(ASKED);
    await click("Cancel request");

    expect(toast.error).toHaveBeenCalledWith(message);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("cancels a request just sent by the time the server gave it", async () => {
    await mount(null);
    await click("Ask to join");
    await click("Cancel request");
    expect(rpc).toHaveBeenLastCalledWith("team_join_request_cancel", { _team_id: "t1", _asked_at: ASKED });
  });

  it("takes an answer that arrives with a refresh", async () => {
    await mount(ASKED);
    await act(async () => root.render(createElement(AskToJoin, { teamId: "t1", request: { askedAt: null } })));
    expect(button("Ask to join")).toBeDefined();
  });

  it("takes an answer that was given before the first refresh", async () => {
    await mount(null);
    await click("Ask to join");
    // The page read no waiting request both before the ask and after it.
    await act(async () => root.render(createElement(AskToJoin, { teamId: "t1", request: { askedAt: null } })));
    expect(button("Ask to join")).toBeDefined();
  });

  it("gives both buttons a target of at least 48px", async () => {
    await mount(null);
    expect(button("Ask to join")!.className).toContain("h-12");
    await click("Ask to join");
    expect(button("Cancel request")!.className).toContain("h-12");
  });
});
