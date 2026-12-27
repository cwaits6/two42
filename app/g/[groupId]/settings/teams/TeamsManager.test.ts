// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let rpcError: { code: string } | null;
const rpc = vi.fn<(fn: string, args: unknown) => Promise<{ error: { code: string } | null }>>(async () => ({
  error: rpcError,
}));
const updates: Record<string, unknown>[] = [];
let greeters: Record<string, unknown>;

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc,
    from: (table: string) => {
      const rows = table === "teams" ? [greeters] : [];
      const chain: Record<string, unknown> = {
        then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
        update: (values: Record<string, unknown>) => {
          updates.push(values);
          return chain;
        },
      };
      for (const step of ["select", "eq", "in", "order", "range"]) chain[step] = () => chain;
      return chain;
    },
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { TeamsManager } = await import("./TeamsManager");

let root: Root;

beforeEach(() => {
  rpcError = null;
  updates.length = 0;
  rpc.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  greeters = { id: "t1", name: "Greeters", display_order: 0, chat_enabled: true, join_requests_open: false };
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
const requestsSwitch = () => {
  const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "People can ask to join")!;
  return document.getElementById(label.getAttribute("for")!) as HTMLInputElement;
};

async function openEdit() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(TeamsManager, {
        groupId: "g1",
        groupName: "Group A",
        prayerTeamId: null,
        isLeader: true,
        ledTeamIds: [],
        messagesOn: true,
      }),
    ),
  );
  await act(async () => button("Edit Greeters").click());
}
const save = () => act(async () => button("Save changes").click());

describe("Edit team and People can ask to join", () => {
  it.each([
    [false, true],
    [true, false],
  ])("saves the switch when it is changed from %s to %s", async (from, to) => {
    greeters.join_requests_open = from;
    await openEdit();
    expect(requestsSwitch().checked).toBe(from);
    await act(async () => requestsSwitch().click());
    await save();

    expect(rpc.mock.calls).toEqual([["team_requests_set", { _team_id: "t1", _on: to }]]);
    expect(toast.success).toHaveBeenCalledWith("Team updated.");
    // The team's own row is saved without it: the function decides who may set it.
    expect(updates).toHaveLength(1);
    expect(updates[0]).not.toHaveProperty("join_requests_open");
  });

  it("leaves the setting alone when it was not changed", async () => {
    await openEdit();
    await save();
    expect(updates).toHaveLength(1);
    expect(rpc).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Team updated.");
  });

  it("says so, and not Team updated, when the switch is refused", async () => {
    rpcError = { code: "42501" };
    await openEdit();
    await act(async () => requestsSwitch().click());
    await save();
    expect(toast.error).toHaveBeenCalledWith("Couldn't change People can ask to join. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("writes Team chat again on a retry that puts it back after only the other switch failed", async () => {
    const chatSwitch = () => {
      const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "Team chat")!;
      return document.getElementById(label.getAttribute("for")!) as HTMLInputElement;
    };
    rpc.mockImplementationOnce(async () => ({ error: null })).mockImplementationOnce(async () => ({ error: { code: "57014" } }));
    await openEdit();
    await act(async () => chatSwitch().click());
    await act(async () => requestsSwitch().click());
    await save();
    await act(async () => chatSwitch().click());
    await save();
    expect(rpc.mock.calls.filter(([fn]) => fn === "team_chat_set").map(([, args]) => args)).toEqual([
      { _team_id: "t1", _on: false },
      { _team_id: "t1", _on: true },
    ]);
  });
});
