// @vitest-environment jsdom
// The page's own reads, through to what List shows: the pieces between are tested where they live.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveGroup } from "@/lib/groups/active";
import { GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";
import { GROUP_PERMISSIONS } from "@/lib/groups/permissions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Read = { data: unknown; error: null };
let reads: Record<string, unknown>;
let asked: string[];
/** The arguments each function was called with. */
let args: Record<string, unknown>;
/** The `or()` filters each read was given. */
let filters: Record<string, string[]>;
let group: ActiveGroup;

/** Every call chains; a page past the first is empty. */
function query(name: string, given?: unknown) {
  asked.push(name);
  args[name] = given;
  let from = 0;
  const builder: unknown = new Proxy(
    {},
    {
      get: (_, prop) => {
        if (prop === "then") {
          return (resolve: (read: Read) => unknown) => resolve({ data: from > 0 ? [] : (reads[name] ?? []), error: null });
        }
        return (...args: unknown[]) => {
          if (prop === "range") from = args[0] as number;
          if (prop === "or") (filters[name] ??= []).push(args[0] as string);
          return builder;
        };
      },
    },
  );
  return builder;
}

vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: query, rpc: query }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/groups/server", () => ({ requireActiveGroup: async () => group, getGroupMemberships: async () => [group] }));
vi.mock("@/components/events/EventCalendarView", () => ({ EventCalendarView: () => null }));
vi.mock("@/components/events/EventWeekView", () => ({ EventWeekView: () => null }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: async (urls: string[]) => urls.map((url) => `signed:${url}`) }));
// A phone opens the calendar in List.
vi.mock("@/components/events/useIsPhone", () => ({ useIsPhone: () => true }));

const { CalendarPage } = await import("./CalendarPage");

const MEMBER: ActiveGroup = { id: "g1", name: "Hope", color: GROUP_DEFAULT_COLOR, role: "member", permissions: [] };
const DAY = "2026-11-07";
const potluck = {
  id: "e1",
  group_id: "g1",
  title: "Fall potluck",
  start_time: `${DAY}T22:30:00Z`,
  end_time: null,
  is_rsvp_enabled: true,
  recurrence_frequency: null,
  series_id: null,
  series_occurrence_date: null,
  is_cancelled: false,
  spot_limit: null,
  reply_by: null,
};

let root: Root | null = null;
async function show(): Promise<{ text: string; off: (string | undefined)[]; photos: string[][] }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const page = (await CalendarPage({ pinnedGroupId: "g1" })) as ReactElement;
  await act(async () => root!.render(page));
  return {
    text: container.textContent ?? "",
    photos: Array.from(container.querySelectorAll<HTMLImageElement>('img[src^="signed:"]')).map((img) => [
      img.closest("div.relative")?.querySelector("a")?.textContent ?? "",
      img.getAttribute("src")!,
      img.alt,
    ]),
    off: Array.from(container.querySelectorAll<HTMLButtonElement>('[role="group"] button'))
      .filter((b) => b.disabled)
      .map((b) => b.textContent?.trim()),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-03T14:00:00Z"), toFake: ["Date"] });
  group = MEMBER;
  asked = [];
  args = {};
  filters = {};
  reads = { events: [potluck], event_ids_opening_form: [] };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("CalendarPage", () => {
  it("shows a full date and the member's place on its waiting list in List", async () => {
    reads.events = [{ ...potluck, spot_limit: 1 }];
    reads.rsvps = [{ event_id: "e1", user_id: "me", status: "yes", occurrence_date: DAY, waiting_order: 2, from_series: false }];
    reads.event_spots = [{ event_id: "e1", occurrence_date: DAY, taken: 1, waiting: 1 }];
    reads.my_waiting_positions = [
      { event_id: "e1", occurrence_date: DAY, profile_id: "me", first_name: "Ann", position: 1, from_series: false },
    ];

    const { text } = await show();

    expect(text).toContain("Full");
    expect(text).toContain("You're number 1 on the waiting list.");
  });

  it("asks for the spots of the day a postponed date stood on, however long ago", async () => {
    const series = { ...potluck, recurrence_frequency: "monthly", recurrence_interval: 1, recurrence_end_mode: "never", spot_limit: 10 };
    const moved = { ...potluck, id: "x1", series_id: "e1", series_occurrence_date: "2026-08-07T22:30:00Z" };
    reads.events = [{ ...series, start_time: "2026-08-07T22:30:00Z" }, moved];
    await show();
    expect(args.event_spots).toEqual({ _event_ids: ["e1"], _from: "2026-08-07", _to: "2027-11-03" });
  });

  it("reads a date saved on its own by its series date too, however far it moved", async () => {
    await show();
    const [ago, ahead] = ["2025-11-03T14:00:00.000Z", "2027-11-03T14:00:00.000Z"];
    expect(filters.events).toEqual([
      `and(start_time.gte.${ago},start_time.lte.${ahead}),` +
        `and(recurrence_frequency.not.is.null,start_time.lte.${ahead},or(recurrence_until.is.null,recurrence_until.gte.${ago})),` +
        `series_occurrence_date.gte.${ago}`,
    ]);
  });

  it("shows a repeating event's cover photo on its dates and on one saved on its own, however long ago it began", async () => {
    const weekly = {
      ...potluck,
      start_time: "2026-10-03T22:30:00Z",
      recurrence_frequency: "weekly",
      recurrence_interval: 1,
      recurrence_end_mode: "count",
      recurrence_count: 7,
      cover_photo_url: "table",
      cover_photo_shape: "wide",
      cover_photo_description: "A long table",
    };
    const none = { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
    const moved = { ...potluck, ...none, id: "x1", title: "Moved potluck", series_id: "e1", series_occurrence_date: `${DAY}T22:30:00Z`, start_time: "2026-11-08T22:30:00Z" };
    reads.events = [weekly];
    const photo = (title: string) => [title, "signed:table", "A long table"];
    expect((await show()).photos).toEqual([photo("Fall potluck"), photo("Fall potluck")]);
    await act(async () => root?.unmount());
    reads.events = [weekly, moved];
    expect((await show()).photos).toEqual([photo("Moved potluck"), photo("Fall potluck")]);
  });

  it("offers every date on a repeating event, with what the household said for it", async () => {
    reads.events = [{ ...potluck, recurrence_frequency: "monthly", recurrence_interval: 1, recurrence_end_mode: "count", recurrence_count: 1 }];
    reads.my_household_every_date = [{ event_id: "e1", profile_id: "c", first_name: "Chloe", status: "no" }];
    reads.rsvps = [{ event_id: "e1", user_id: "me", status: "yes", occurrence_date: DAY, waiting_order: null, from_series: true }];

    const { text } = await show();

    expect(text).toContain("Can't go to every date: Chloe");
    expect(text).toContain("From your answer for every date");
  });

  it("marks a cancelled event, unless the viewer took it off their calendar", async () => {
    const CANCELLED = { event_cancelled_at: "2026-11-01T14:00:00Z", event_cancel_shown_until: "2026-11-29T14:00:00Z" };
    reads.events = [{ ...potluck, ...CANCELLED }];
    expect((await show()).text).toContain("Fall potluckCancelled");
    await act(async () => root?.unmount());
    reads.event_removals = [{ event_id: "e1", occurrence_date: null }];
    expect((await show()).text).not.toContain("Fall potluck");
  });

  it("offers Cancelled events only to someone with something to restore", async () => {
    expect((await show()).text).not.toContain("Cancelled events");
    await act(async () => root?.unmount());
    reads.cancelled_events = [{ event_id: "e1" }];
    expect((await show()).text).toContain("Cancelled events");
  });

  it("leaves Going open to someone with Manage calendar once replies close", async () => {
    reads.events = [{ ...potluck, reply_by: "2026-11-02T14:00:00Z" }];
    group = { ...MEMBER, permissions: [...GROUP_PERMISSIONS] };
    expect((await show()).off).toEqual([]);
    expect(asked).not.toContain("can_manage_event");
  });

  it("closes Going to a member, unless the database says they host the event", async () => {
    reads.events = [{ ...potluck, reply_by: "2026-11-02T14:00:00Z" }];
    reads.can_manage_event = false;
    expect((await show()).off).toEqual(["Going", "Maybe"]);
    await act(async () => root?.unmount());
    reads.can_manage_event = true;
    expect((await show()).off).toEqual([]);
  });
});
