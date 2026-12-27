// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { TeamJoinRequestRow } from "./TeamJoinRequests";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let result: { data: string | null; error: { code: string } | null };
const rpc = vi.fn<(fn: string, args: unknown) => Promise<typeof result>>(async () => result);
const refresh = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { TeamJoinRequests } = await import("./TeamJoinRequests");

const henry: TeamJoinRequestRow = { id: "r1", name: "Henry Mockingham", initials: "HM", avatarUrl: null, asked: "Asked Sun, Nov 1" };
const zoe: TeamJoinRequestRow = { id: "r2", name: "Zoe Dummyfield", initials: "ZD", avatarUrl: null, asked: "Asked Tue, Nov 3" };

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  result = { data: "approved", error: null };
  rpc.mockClear();
  refresh.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(requests: TeamJoinRequestRow[] | null = [henry, zoe]) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(TeamJoinRequests, { requests })));
}

const names = () => [...container.querySelectorAll("li p:first-child")].map((p) => p.textContent);
const click = (label: string) =>
  act(async () => (container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click());

describe("TeamJoinRequests", () => {
  it("lists each request under Asked to join, in the order given, with the date asked", async () => {
    await mount();
    expect(container.querySelector("h2")?.textContent).toBe("Asked to join");
    expect(names()).toEqual(["Henry Mockingham", "Zoe Dummyfield"]);
    expect(container.textContent).toContain("Asked Sun, Nov 1");
    expect([...container.querySelectorAll("li:first-child button")].map((b) => b.textContent)).toEqual(["Approve", "Decline"]);
  });

  it("shows nothing when no request waits", async () => {
    await mount([]);
    expect(container.innerHTML).toBe("");
  });

  it("says the requests couldn't be loaded", async () => {
    await mount(null);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Couldn't load the requests. Try again.");
  });

  it("approves at once with no question, names the person and drops the row", async () => {
    await mount();
    await click("Approve Henry Mockingham");

    expect(rpc).toHaveBeenCalledWith("team_join_request_answer", { _request_id: "r1", _approve: true });
    expect(container.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Henry Mockingham is on the team.");
    expect(names()).toEqual(["Zoe Dummyfield"]);
    expect(refresh).toHaveBeenCalled();
  });

  it("declines at once, and the section goes with the last request", async () => {
    result = { data: "declined", error: null };
    await mount([zoe]);
    await click("Decline Zoe Dummyfield");

    expect(rpc).toHaveBeenCalledWith("team_join_request_answer", { _request_id: "r2", _approve: false });
    expect(toast.success).toHaveBeenCalledWith("Request declined.");
    expect(container.innerHTML).toBe("");
  });

  it("tells the second person to answer that the request no longer waits, and updates the list", async () => {
    result = { data: null, error: { code: "TJ004" } };
    await mount();
    await click("Approve Henry Mockingham");

    expect(toast.error).toHaveBeenCalledWith("That request isn't waiting anymore.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(names()).toEqual(["Zoe Dummyfield"]);
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the request when the answer fails for another reason", async () => {
    result = { data: null, error: { code: "57014" } };
    await mount();
    await click("Decline Henry Mockingham");

    expect(toast.error).toHaveBeenCalledWith("Couldn't update the request. Try again.");
    expect(names()).toEqual(["Henry Mockingham", "Zoe Dummyfield"]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("gives every button a target of at least 48px", async () => {
    await mount();
    for (const b of container.querySelectorAll("button")) expect(b.className).toContain("h-12");
  });
});
