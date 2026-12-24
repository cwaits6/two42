// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CancelledEventRow } from "@/lib/events/cancelled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Read = { data: CancelledEventRow[] | null; error: { code: string } | null };
/** The API gives at most this many rows of one answer. */
const MAX_ROWS = 1000;
let result: Read;
const chain = {
  order: () => chain,
  range: async (from: number, to: number): Promise<Read> =>
    result.data ? { data: result.data.slice(from, Math.min(to + 1, from + MAX_ROWS)), error: null } : result,
  // An answer awaited without a range.
  then: (resolve: (read: Read) => unknown) => resolve({ ...result, data: result.data?.slice(0, MAX_ROWS) ?? null }),
};
const rpc = vi.fn<(fn: string, args: object) => typeof chain>(() => chain);
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { cancelledEventHref, CancelledEventsList } = await import("./CancelledEventsDialog");

const ZONE = "America/New_York";
const row = (over: Partial<CancelledEventRow> = {}): CancelledEventRow => ({
  event_id: "e1",
  occurrence_date: null,
  group_id: "g1",
  title: "Fall potluck",
  starts_at: "2031-11-08T23:00:00Z",
  is_every_date: false,
  ...over,
});

let root: Root | null = null;
let container: HTMLElement;
async function show(groupId?: string) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(CancelledEventsList, { groupId, timeZone: ZONE })));
}

beforeEach(() => {
  rpc.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("Cancelled events", () => {
  it("lists what can be restored, each opening its page", async () => {
    result = {
      data: [row(), row({ event_id: "s1", title: "Sunday class", occurrence_date: "2031-11-09", starts_at: "2031-11-09T14:30:00Z", is_every_date: true })],
      error: null,
    };
    await show("g1");
    expect(rpc).toHaveBeenCalledWith("cancelled_events", { _group_id: "g1" });
    expect(Array.from(container.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Fall potluckSat, Nov 8 · 6:00 PM", "/g/g1/calendar/e1"],
      ["Sunday classEvery date · next was Sun, Nov 9", `/g/g1/calendar/s1?occurrence=${encodeURIComponent("2031-11-09T14:30:00Z")}`],
    ]);
  });

  it("asks for every group when none is given, and says when there is nothing", async () => {
    result = { data: [], error: null };
    await show();
    expect(rpc).toHaveBeenCalledWith("cancelled_events", {});
    expect(container.textContent).toBe("No cancelled events.");
  });

  it("lists every one past the most rows one answer holds", async () => {
    result = { data: Array.from({ length: MAX_ROWS + 1 }, (_, i) => row({ event_id: `e${i}` })), error: null };
    await show();
    expect(container.querySelectorAll("a")).toHaveLength(MAX_ROWS + 1);
  });

  it("never says there is nothing when the read failed, and tries again", async () => {
    result = { data: null, error: { code: "57014" } };
    await show();
    expect(container.textContent).not.toContain("No cancelled events");
    result = { data: [row()], error: null };
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain("Fall potluck");
  });

  it("opens a date moved to another day by the day its series has it", () => {
    const moved = row({ occurrence_date: "2031-11-09", starts_at: "2031-11-11T14:30:00Z" });
    expect(cancelledEventHref(moved, ZONE)).toBe(`/g/g1/calendar/e1?occurrence=${encodeURIComponent("2031-11-09T17:00:00.000Z")}`);
  });
});
