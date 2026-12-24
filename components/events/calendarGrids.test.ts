// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Removal } from "@/lib/events/cancelled";
import type { Event } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { default: EventWeekView } = await import("./EventWeekView.impl");
const { default: EventCalendarView } = await import("./EventCalendarView.impl");

const event = (id: string, title: string, over: Partial<Event> = {}) =>
  ({
    id,
    title,
    group_id: "g",
    // Thursday, November 6, 2031, 7:00 PM in New York.
    start_time: "2031-11-07T00:00:00Z",
    end_time: "2031-11-07T02:00:00Z",
    recurrence_frequency: null,
    series_id: null,
    series_occurrence_date: null,
    is_cancelled: false,
    date_cancelled_at: null,
    event_cancelled_at: null,
    event_cancel_shown_until: null,
    ...over,
  }) as Event;
const CANCELLED = { event_cancelled_at: "2031-11-01T00:00:00Z", event_cancel_shown_until: "2031-11-29T00:00:00Z" };
const events = [event("on", "Game night"), event("off", "Fall potluck", CANCELLED)];

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2031-11-05T15:00:00Z") });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const shared = (removals: Removal[]) => ({
  groups: [{ id: "g", name: "Tuesday group", color: "#B5532E", canManage: false }],
  events,
  removals,
  visibleGroupIds: new Set(["g"]),
  timeZone: "America/New_York",
  viewSwitch: null,
});
const views = {
  Week: (removals: Removal[]) => createElement(EventWeekView, shared(removals)),
  "Month on a phone": (removals: Removal[]) => createElement(EventCalendarView, { ...shared(removals), compact: true }),
  "Month on a wide screen": (removals: Removal[]) => createElement(EventCalendarView, { ...shared(removals), compact: false }),
};

/** The blocks of the view, one text and markup per event, with the title each is for. */
async function blocks(view: keyof typeof views, removals: Removal[] = []) {
  await act(async () => root.render(views[view](removals)));
  const all = Array.from(container.querySelectorAll<HTMLElement>("a")).filter((a) => /Game night|Fall potluck/.test(a.textContent ?? ""));
  return {
    on: all.filter((a) => a.textContent?.includes("Game night")),
    off: all.filter((a) => a.textContent?.includes("Fall potluck")),
  };
}

describe.each(Object.keys(views) as (keyof typeof views)[])("%s", (view) => {
  it("marks a cancelled event and no other", async () => {
    const { on, off } = await blocks(view);
    expect(on.length).toBeGreaterThan(0);
    expect(off.length).toBeGreaterThan(0);
    for (const block of off) expect(block.textContent).toContain("Cancelled Fall potluck");
    for (const block of on) expect(block.textContent).not.toContain("Cancelled");
  });

  it("leaves out an event the reader removed, and keeps it when they removed another", async () => {
    const removed = await blocks(view, [{ event_id: "off", occurrence_date: null }]);
    expect(removed.off).toEqual([]);
    expect(removed.on.length).toBeGreaterThan(0);
    expect((await blocks(view, [{ event_id: "other", occurrence_date: null }])).off.length).toBeGreaterThan(0);
  });
});

describe("the mark in Month", () => {
  it("is an icon on a phone, with the word for a screen reader only", async () => {
    const { off } = await blocks("Month on a phone");
    expect(off[0].querySelector("svg")).not.toBeNull();
    expect(off[0].querySelector(".sr-only")?.textContent).toBe("Cancelled ");
    expect(off[0].querySelector(".line-clamp-3")).not.toBeNull();
  });

  it("is the word on a wide screen", async () => {
    const { off } = await blocks("Month on a wide screen");
    expect(off[0].querySelector("svg, .sr-only")).toBeNull();
  });
});
