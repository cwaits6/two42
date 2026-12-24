// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@/lib/types";
import type { CancelledEventProps } from "./CancelledEvent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.fn<(fn: string, args: object) => Promise<{ error: { code: string } | null }>>();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
const { checkTell, actAndTell } = vi.hoisted(() => ({ checkTell: vi.fn(), actAndTell: vi.fn() }));
vi.mock("@/lib/events/tellActions", () => ({ checkTell, actAndTell }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { CancelledEvent } = await import("./CancelledEvent");

const props: CancelledEventProps = {
  subject: { eventId: "s1", date: "2031-11-09", target: "date" },
  canRestore: true,
  deleting: null,
  isRemoved: false,
};

let root: Root | null = null;
const buttons = () => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).map((b) => b.textContent?.trim());
async function click(label: string, within: ParentNode = document) {
  const button = Array.from(within.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
  if (!button) throw new Error(`no button ${label}`);
  await act(async () => button.click());
}
async function show(over: Partial<CancelledEventProps> = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(CancelledEvent, { ...props, ...over })));
}
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]')!;

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null });
  checkTell.mockReset().mockResolvedValue("nobody");
  actAndTell.mockReset().mockResolvedValue({ ok: true, missed: false });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe("the block on a cancelled event's page", () => {
  it("lets a host restore a date, after asking", async () => {
    await show();
    expect(document.body.textContent).toContain("This date is cancelled.");
    await click("Restore this date");
    expect(rpc).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain("Restore this date?");
    await click("Restore this date", dialog());
    expect(rpc).toHaveBeenCalledWith("event_restore", { _event_id: "s1", _occurrence_date: "2031-11-09" });
    expect(toast.success).toHaveBeenCalledWith("Date restored.");
    expect(refresh).toHaveBeenCalled();
  });

  it("gives everyone else only the removal, of the whole event when that is what is cancelled", async () => {
    await show({ canRestore: false, subject: { ...props.subject, target: "series" } });
    expect(document.body.textContent).toContain("This event is cancelled.");
    expect(buttons()).toEqual(["Remove from my calendar"]);
    await click("Remove from my calendar");
    await click("Remove", dialog());
    expect(rpc).toHaveBeenCalledWith("event_remove_from_calendar", { _event_id: "s1" });
    expect(toast.success).toHaveBeenCalledWith("Removed from your calendar.");
    expect(checkTell).not.toHaveBeenCalled();
  });

  it("says it is already removed", async () => {
    await show({ canRestore: false, isRemoved: true });
    expect(buttons()).toEqual([]);
    expect(document.body.textContent).toContain("You removed this from your calendar.");
  });

  it("offers Delete event only to someone who can delete it", async () => {
    await show();
    expect(buttons()).not.toContain("Delete event");
    await act(async () => root?.unmount());
    const event = { id: "s1", start_time: "2031-11-09T14:30:00Z", series_id: null, recurrence_frequency: null } as Event;
    await show({ deleting: { groupId: "g1", event, occurrenceISO: null, cancelledRowId: null, timeZone: "UTC" } });
    expect(buttons()).toContain("Delete event");
  });

  it("says why a restore was refused, and shows the page as it is now", async () => {
    rpc.mockResolvedValue({ error: { code: "EC003" } });
    await show();
    await click("Restore this date");
    await click("Restore this date", dialog());
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalledWith("Couldn't restore the date. Try again.");
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the question open after any other failure, to try again", async () => {
    rpc.mockResolvedValue({ error: { code: "57014" } });
    await show();
    await click("Restore this date");
    await click("Restore this date", dialog());
    expect(toast.error).toHaveBeenCalledWith("Couldn't restore the date. Try again.");
    expect(dialog()).not.toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
});
