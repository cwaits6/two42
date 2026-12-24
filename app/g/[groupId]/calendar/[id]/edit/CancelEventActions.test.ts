// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CancelTarget } from "@/lib/events/cancelled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.fn<(fn: string, args: object) => Promise<{ error: { code: string } | null }>>();
const { checkTell, actAndTell } = vi.hoisted(() => ({ checkTell: vi.fn(), actAndTell: vi.fn() }));
vi.mock("@/lib/events/tellActions", () => ({ checkTell, actAndTell }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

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
  checkTell.mockReset().mockResolvedValue("nobody");
  actAndTell.mockReset().mockResolvedValue({ ok: true, missed: false });
  Object.values(toast).forEach((said) => said.mockReset());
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

  it("offers to tell people, with the choice on each time it opens", async () => {
    checkTell.mockResolvedValue("ask");
    const container = await show(["date", "series"]);
    const toggle = () => dialog().querySelector<HTMLElement>('[role="switch"]')!;
    await act(async () => button("Cancel this date", container).click());
    expect(checkTell.mock.calls[0][1]).toEqual({ action: "cancel", eventId: "s1", date: "2031-11-09" });
    expect(dialog().textContent).toContain("They get a notification, or an email if we can't reach their phone.");
    expect(dialog().textContent).not.toContain("Nobody is told");
    await act(async () => toggle().click());
    expect(dialog().textContent).toContain("Nobody is told.");
    expect(dialog().querySelector("textarea")).toBeNull();
    await act(async () => button("Keep this date", dialog()).click());
    await act(async () => button("Cancel this date", container).click());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    await act(async () => button("Cancel this date", dialog()).click());
    expect(rpc).not.toHaveBeenCalled();
    expect(actAndTell).toHaveBeenCalledExactlyOnceWith(
      { action: "cancel", eventId: "s1", date: "2031-11-09" },
      { note: null, requestId: expect.any(String) },
    );
    expect(toast.success).toHaveBeenCalledWith("Date cancelled.");
  });

  it("cancels and tells nobody with the choice off", async () => {
    checkTell.mockResolvedValue("ask");
    const container = await show(["event"]);
    await act(async () => button("Cancel event", container).click());
    await act(async () => dialog().querySelector<HTMLElement>('[role="switch"]')!.click());
    await act(async () => button("Cancel event", dialog()).click());
    expect(actAndTell).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("says that nobody is told when nobody else is coming", async () => {
    const container = await show(["event"]);
    await act(async () => button("Cancel event", container).click());
    expect(dialog().textContent).toContain("Nobody else is going, maybe or on the waiting list, so nobody is told.");
    expect(dialog().querySelector('[role="switch"]')).toBeNull();
  });

  it("says so when some people weren't told, and tries again with the same request", async () => {
    checkTell.mockResolvedValue("ask");
    actAndTell.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, missed: true });
    const container = await show(["event"]);
    await act(async () => button("Cancel event", container).click());
    await act(async () => button("Cancel event", dialog()).click());
    expect(toast.error).toHaveBeenCalledWith("Couldn't cancel the event. Try again.");
    await act(async () => button("Cancel event", dialog()).click());
    expect(toast.warning).toHaveBeenCalledWith("Done, but some people weren't told.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(actAndTell.mock.calls[1][1].requestId).toBe(actAndTell.mock.calls[0][1].requestId);
  });
});
