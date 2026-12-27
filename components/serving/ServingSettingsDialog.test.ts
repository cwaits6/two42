// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: string[] = [];
let rpcError: { code: string } | null;
const rpc = vi.fn<(fn: string, args: unknown) => Promise<{ error: { code: string } | null }>>(async (fn) => {
  calls.push(fn);
  return { error: rpcError };
});
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from: (table: string) => ({
      upsert: () => ({
        select: async () => {
          calls.push(table);
          return { data: [{ team_id: "t1" }], error: null };
        },
      }),
    }),
    rpc,
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { ServingSettingsDialog } = await import("./ServingSettingsDialog");

const HELP = "Members of the group who aren't on this team can ask to join it. Only a leader can approve.";
let root: Root;

beforeEach(() => {
  calls.length = 0;
  rpcError = null;
  rpc.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function open(requests: { open: boolean; help: string } | null) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(ServingSettingsDialog, { teamId: "t1", settings: null, chatEnabled: null, requests })),
  );
  await act(async () => (container.querySelector("button") as HTMLButtonElement).click());
}

const requestsSwitch = () => {
  const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "People can ask to join");
  return label ? document.getElementById(label.getAttribute("for")!) : null;
};
const save = () =>
  act(async () =>
    ([...document.querySelectorAll("button")].find((b) => b.textContent === "Save settings") as HTMLButtonElement).click(),
  );

describe("ServingSettingsDialog and People can ask to join", () => {
  it("shows the switch off until someone turns it on, described by who can approve", async () => {
    await open({ open: false, help: HELP });
    const control = requestsSwitch() as HTMLInputElement;
    expect(control.checked).toBe(false);
    expect(document.getElementById(`${control.id}-help`)?.textContent).toBe(HELP);
    expect(document.querySelector(`[aria-describedby="${control.id}-help"]`)).not.toBeNull();
  });

  it("saves a change through team_requests_set, after the other settings", async () => {
    await open({ open: false, help: HELP });
    await act(async () => requestsSwitch()!.click());
    await save();

    expect(calls).toEqual(["serving_team_settings", "team_requests_set"]);
    expect(rpc).toHaveBeenCalledWith("team_requests_set", { _team_id: "t1", _on: true });
    expect(toast.success).toHaveBeenCalledWith("Team settings saved.");
  });

  it("leaves the setting alone when it was not changed", async () => {
    await open({ open: true, help: HELP });
    await save();
    expect(calls).toEqual(["serving_team_settings"]);
  });

  it("says the other settings were saved when the switch is refused", async () => {
    rpcError = { code: "42501" };
    await open({ open: true, help: HELP });
    await act(async () => requestsSwitch()!.click());
    await save();

    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^The other settings were saved\. Couldn't change People can ask to join/));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows no switch where the setting is in Edit team", async () => {
    await open(null);
    expect(requestsSwitch()).toBeNull();
    await save();
    expect(calls).toEqual(["serving_team_settings"]);
  });
});
