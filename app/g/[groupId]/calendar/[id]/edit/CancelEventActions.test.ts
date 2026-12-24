// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CancelTarget } from "@/lib/events/cancelled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.fn<(fn: string, args: object) => Promise<{ error: { code: string } | null }>>();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { CancelEventActions } = await import("./CancelEventActions");

let root: Root;
const onDone = vi.fn();
const button = (label: string, within: ParentNode) =>
  Array.from(within.querySelectorAll("button")).find((b) => b.textContent === label)!;
const dialog = () => document.querySelector('[role="alertdialog"], [role="dialog"]')!;

async function show(targets: CancelTarget[]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const choices = { eventId: "s1", date: "2031-11-09", dateLabel: "Sunday, November 9", targets };
  await act(async () => root.render(createElement(CancelEventActions, { choices, onDone })));
  return container;
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null });
  onDone.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("cancelling from the edit page", () => {
  it.each<[string, CancelTarget[], string, string, object]>([
    ["Cancel this date", ["date", "series"], "Cancel this date?", "Cancel this date", { _event_id: "s1", _occurrence_date: "2031-11-09" }],
    ["Cancel event", ["date", "series"], "Cancel every date?", "Cancel all dates", { _event_id: "s1" }],
    ["Cancel event", ["event"], "Cancel this event?", "Cancel event", { _event_id: "s1" }],
  ])("%s, of %j, asks about and cancels just that", async (label, targets, question, confirm, args) => {
    const container = await show(targets);
    await act(async () => button(label, container).click());
    expect(dialog().textContent).toContain(question);
    expect(rpc).not.toHaveBeenCalled();
    await act(async () => button(confirm, dialog()).click());
    expect(rpc.mock.calls).toEqual([["event_cancel", args]]);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("stays on the page when the cancel fails", async () => {
    rpc.mockResolvedValue({ error: { code: "57014" } });
    const container = await show(["event"]);
    await act(async () => button("Cancel event", container).click());
    await act(async () => button("Cancel event", dialog()).click());
    expect(rpc).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
  });
});
