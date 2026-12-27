// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TellQuestion } from "@/lib/events/tell";
import type { Event } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { checkTell, actAndTell } = vi.hoisted(() => ({ checkTell: vi.fn(), actAndTell: vi.fn() }));
vi.mock("@/lib/events/tellActions", () => ({ checkTell, actAndTell }));
const writes = vi.hoisted(() => ({
  cancelOccurrence: vi.fn(async () => true),
  cancelMovedDate: vi.fn(async () => true),
  deleteEvent: vi.fn(async () => true),
}));
vi.mock("./deleteEvent", () => writes);
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
const cleanUpEventPhotos = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/events/coverPhotoActions", () => ({ cleanUpEventPhotos }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { DeleteEventAction } = await import("./DeleteEventAction");

const series = {
  id: "s1",
  group_id: "g1",
  series_id: null,
  start_time: "2031-11-09T14:30:00.000Z",
  end_time: null,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "never",
} as unknown as Event;
const DATE = "2031-11-16T14:30:00.000Z";

let root: Root;
const dialog = () => document.querySelector('[role="dialog"]')!;
const press = (label: string, within: ParentNode = document) =>
  act(async () => Array.from(within.querySelectorAll("button")).find((b) => b.textContent === label)!.click());
const toggle = () => dialog().querySelector<HTMLElement>('[role="switch"]');

async function open(event: Event = series, occurrenceISO: string | null = DATE, cancelledRowId: string | null = null) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(DeleteEventAction, { groupId: "g1", event, occurrenceISO, cancelledRowId, timeZone: "UTC" })));
  await press("Delete event");
}

beforeEach(() => {
  vi.clearAllMocks();
  checkTell.mockResolvedValue("ask");
  actAndTell.mockResolvedValue({ ok: true, missed: false });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("deleting an event", () => {
  it("tells the people of one date", async () => {
    await open();
    expect(dialog().textContent).toContain("Delete which dates?");
    expect(checkTell.mock.calls[0][1]).toEqual({ action: "delete", eventId: "s1", date: "2031-11-16" });
    await press("This date only", dialog());
    expect(actAndTell).toHaveBeenCalledExactlyOnceWith(
      { action: "delete", eventId: "s1", date: "2031-11-16" },
      { note: null, requestId: expect.any(String) },
    );
    expect(toast.success).toHaveBeenCalledWith("Date deleted.");
    expect(push).toHaveBeenCalledWith("/g/g1/calendar");
  });

  it("carries the choice and the note to every date, which checks its own people", async () => {
    await open();
    const note = dialog().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Moved to spring");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("All dates", dialog());
    expect(dialog().textContent).toContain("Delete every date?");
    expect(checkTell.mock.calls[1][1]).toEqual({ action: "delete", eventId: "s1" });
    expect(dialog().querySelector("textarea")!.value).toBe("Moved to spring");
    actAndTell.mockResolvedValue({ ok: true, missed: true });
    await press("Delete all dates", dialog());
    expect(actAndTell).toHaveBeenCalledWith({ action: "delete", eventId: "s1" }, { note: "Moved to spring", requestId: expect.any(String) });
    expect(toast.warning).toHaveBeenCalledWith("Done, but some people weren't told.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("keeps the choice off for every date", async () => {
    await open();
    await act(async () => toggle()!.click());
    await press("All dates", dialog());
    expect(toggle()!.getAttribute("aria-checked")).toBe("false");
    await press("Delete all dates", dialog());
    expect(writes.deleteEvent).toHaveBeenCalledOnce();
    expect(actAndTell).not.toHaveBeenCalled();
  });

  it("decides for each question whether there is a choice", async () => {
    checkTell.mockImplementation(async (_client: unknown, question: TellQuestion) => (question.date ? "nobody" : "ask"));
    await open();
    expect(toggle()).toBeNull();
    expect(dialog().textContent).toContain("so nobody is told.");
    await press("All dates", dialog());
    expect(toggle()).not.toBeNull();
  });

  it("shows only the question for what is already cancelled or has started", async () => {
    checkTell.mockResolvedValue("none");
    await open(series, DATE, "row1");
    expect(checkTell.mock.calls[0][1]).toEqual({ action: "delete", eventId: "row1" });
    expect(toggle()).toBeNull();
    expect(dialog().textContent).not.toContain("told");
    await press("This date only", dialog());
    expect(writes.cancelMovedDate).toHaveBeenCalledWith(expect.anything(), "row1", "g1");
    expect(actAndTell).not.toHaveBeenCalled();
  });

  it("has the event's photo files removed once every date is deleted, told or not", async () => {
    await open();
    await press("All dates", dialog());
    await press("Delete all dates", dialog());
    expect(cleanUpEventPhotos).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
    checkTell.mockResolvedValue("nobody");
    await open({ ...series, recurrence_frequency: null } as Event, null);
    await press("Delete event", dialog());
    expect(writes.deleteEvent).toHaveBeenCalledOnce();
    expect(cleanUpEventPhotos).toHaveBeenCalledTimes(2);
  });

  it("removes no photo with one date, or when the delete fails", async () => {
    await open();
    await press("This date only", dialog());
    await act(async () => root.unmount());
    await open({ ...series, id: "x1", series_id: "s1", recurrence_frequency: null } as Event, null);
    await press("Delete event", dialog());
    await act(async () => root.unmount());
    actAndTell.mockResolvedValue({ ok: false, code: "42501" });
    await open({ ...series, recurrence_frequency: null } as Event, null);
    await press("Delete event", dialog());
    expect(cleanUpEventPhotos).not.toHaveBeenCalled();
  });

  it("stays open when the delete fails", async () => {
    actAndTell.mockResolvedValue({ ok: false, code: "42501" });
    await open({ ...series, recurrence_frequency: null } as Event, null);
    await press("Delete event", dialog());
    expect(toast.error).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
  });
});
