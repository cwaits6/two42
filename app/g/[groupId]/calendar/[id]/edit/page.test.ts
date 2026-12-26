import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Result = { data: unknown; error: { code: string; message: string } | null };

const FAILED: Result = { data: null, error: { code: "57014", message: "canceling statement" } };
const EVENT = {
  id: "00000000-0000-4000-8000-000000000001",
  org_id: "o1",
  group_id: "g1",
  series_id: null as string | null,
  created_by: "u1" as string | null,
  show_maker_as_host: true,
  series_occurrence_date: null as string | null,
  start_time: "2099-03-01T14:00:00Z",
  end_time: null,
  recurrence_frequency: null as string | null,
  recurrence_interval: 1,
  recurrence_end_mode: "never",
  is_cancelled: false,
  date_cancelled_at: null as string | null,
  event_cancelled_at: null as string | null,
};

let event: typeof EVENT;
let viewer: { id: string } | null;
let asked: Result;
let answered: Result;
/** Each read of the questions: the table or function, and what it was asked for. */
let reads: [string, unknown][];
let form: Record<string, unknown> | null;
/** The event's own row and its dates'. */
let dates: (typeof EVENT)[];
/** What the whole event's own row holds for "Getting there", and each read of it and of the hosts. */
let seriesThere: object | null;
let thereReads: [string, ...unknown[]][];
const HOSTS = [{ id: "u2", first_name: "Ruth", last_name: "Bell", preferred_name: null, suffix: null }];

function from(table: string) {
  const chain = {
    select: () => chain,
    eq: (column: string, value: string) => {
      if (table === "event_questions") reads.push([table, { [column]: value }]);
      return chain;
    },
    or: () => chain,
    order: () => chain,
    range: async (from: number) => ({ data: from > 0 ? [] : dates, error: null }),
    maybeSingle: async () => ({ data: event, error: null }),
    then: (resolve: (r: Result) => unknown) => resolve(asked),
  };
  return chain;
}

async function rpc(fn: string, args: unknown) {
  reads.push([fn, args]);
  return answered;
}

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from, rpc }) }));
vi.mock("@/lib/groups/server", () => ({ requireActiveGroup: async (id: string) => ({ id, name: "Grace", permissions: [] }) }));
vi.mock("@/lib/groups/settings", () => ({ getGroupSettings: async () => null }));
vi.mock("@/lib/events/hosts", () => ({
  getEventAccess: async () => ({ canManage: true, canDelete: true }),
  getEventHosts: async () => null,
}));
vi.mock("@/lib/events/gettingThereRead", () => ({
  getGettingThereValues: async (group: { id: string }, row: { id: string; series_id: string | null }) => {
    thereReads.push(["values", group.id, row.series_id ?? row.id]);
    return seriesThere;
  },
  getContactChoices: async (groupId: string, eventId: string | null) => {
    thereReads.push(["choices", groupId, eventId]);
    return HOSTS;
  },
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => viewer }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/pageTitle", () => ({ groupPageTitle: () => async () => ({}) }));
vi.mock("./EditEventForm", () => ({
  EditEventForm: (props: Record<string, unknown>) => {
    form = props;
    return "edit form";
  },
}));

const { default: EditEventPage } = await import("./page");

async function render(occurrence?: string) {
  const element = (await EditEventPage({
    params: Promise.resolve({ groupId: "g1", id: event.id }),
    searchParams: Promise.resolve(occurrence ? { occurrence } : {}),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  event = { ...EVENT };
  viewer = { id: "u1" };
  reads = [];
  seriesThere = null;
  thereReads = [];
  dates = [];
  form = null;
  asked = {
    data: [
      { id: "q2", kind: "short_answer", prompt: "A song?", is_required: false, position: 2, event_question_choices: [] },
      {
        id: "q1",
        kind: "choice",
        prompt: "Meal",
        is_required: true,
        position: 1,
        event_question_choices: [{ id: "c1", label: "Chicken", position: 1 }],
      },
    ],
    error: null,
  };
  answered = { data: ["q1"], error: null };
});

describe("the questions the edit form gets", () => {
  it("are this event's, with the ones people have answered", async () => {
    expect(await render()).toContain("edit form");
    expect(form?.questions).toEqual({
      asked: [
        { id: "q1", kind: "choice", prompt: "Meal", is_required: true, choices: [{ id: "c1", label: "Chicken" }] },
        { id: "q2", kind: "short_answer", prompt: "A song?", is_required: false, choices: [] },
      ],
      answeredIds: ["q1"],
    });
    expect(reads).toEqual([
      ["event_questions", { event_id: EVENT.id }],
      ["event_answered_questions", { _event_id: EVENT.id }],
    ]);
  });

  it("are null when the questions can't be read", async () => {
    asked = FAILED;
    expect(await render()).toContain("edit form");
    expect(form?.questions).toBeNull();
  });

  it("are null when the answered ones can't be read", async () => {
    answered = FAILED;
    expect(await render()).toContain("edit form");
    expect(form?.questions).toBeNull();
  });

  it("are null, with no read, for a date edited on its own", async () => {
    event = { ...EVENT, series_id: "00000000-0000-4000-8000-000000000002" };
    expect(await render()).toContain("edit form");
    expect(form?.questions).toBeNull();
    expect(reads).toEqual([]);
  });
});

describe("what the edit page can cancel", () => {
  const SERIES = { ...EVENT, recurrence_frequency: "weekly" };
  const NEXT = "2099-03-08T13:00:00.000Z";
  const moved = {
    ...EVENT,
    id: "00000000-0000-4000-8000-000000000003",
    series_id: EVENT.id,
    series_occurrence_date: NEXT,
    start_time: "2099-03-09T22:00:00Z",
  };
  const choices = () => form?.cancelChoices as { eventId: string; date: string; dateLabel: string; targets: string[] };

  it("is the event alone for an event with one date, until it starts", async () => {
    await render();
    expect(choices().targets).toEqual(["event"]);
    event = { ...EVENT, start_time: "2020-01-01T14:00:00Z" };
    await render();
    expect(choices().targets).toEqual([]);
  });

  it("is the date and the event from a date, and the event alone without one", async () => {
    event = SERIES;
    dates = [SERIES];
    await render(NEXT);
    expect(choices()).toEqual({ eventId: EVENT.id, date: "2099-03-08", dateLabel: "Sunday, March 8", targets: ["date", "series"] });
    await render();
    expect(choices().targets).toEqual(["series"]);
    await render("2020-01-05T14:00:00Z");
    expect(choices().targets).toEqual(["series"]);
  });

  it("names a date edited on its own by its series day, and says its own", async () => {
    event = moved;
    dates = [SERIES, moved];
    await render();
    expect(choices()).toEqual({ eventId: EVENT.id, date: "2099-03-08", dateLabel: "Monday, March 9", targets: ["date", "series"] });
  });

  it("opens the page of a cancelled event or date instead", async () => {
    event = { ...EVENT, event_cancelled_at: "2026-01-01T00:00:00Z" };
    await expect(render()).rejects.toThrow(`redirect /g/g1/calendar/${EVENT.id}`);
    event = { ...moved, is_cancelled: true, date_cancelled_at: "2026-01-01T00:00:00Z" };
    await expect(render()).rejects.toThrow(`redirect /g/g1/calendar/${moved.id}`);
    dates = [SERIES, event];
    event = SERIES;
    await expect(render(NEXT)).rejects.toThrow(`redirect /g/g1/calendar/${EVENT.id}?occurrence=${encodeURIComponent(NEXT)}`);
  });

  it("finds no deleted date to edit, by its own link or its series'", async () => {
    event = { ...moved, is_cancelled: true };
    await expect(render()).rejects.toThrow("notFound");
    dates = [SERIES, event];
    event = SERIES;
    await expect(render(NEXT)).rejects.toThrow("notFound");
  });

  it("goes by a moved date's own start when it is opened by its series", async () => {
    event = SERIES;
    dates = [SERIES, moved];
    await render(NEXT);
    expect(choices()).toMatchObject({ date: "2099-03-08", dateLabel: "Monday, March 9", targets: ["date", "series"] });
    dates = [SERIES, { ...moved, start_time: "2020-01-01T14:00:00Z" }];
    await render(NEXT);
    expect(choices().targets).toEqual(["series"]);
  });

  it("goes by the date's time now, not the one in a link made before the event moved", async () => {
    // The link says two hours ago, and the event now starts in an hour.
    vi.useFakeTimers({ now: new Date("2099-03-08T15:00:00Z"), toFake: ["Date"] });
    try {
      event = { ...SERIES, start_time: "2099-03-01T17:00:00Z" };
      dates = [event];
      await render("2099-03-08T13:00:00Z");
      expect(choices().targets).toEqual(["date", "series"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the Show me as a host choice the edit form gets", () => {
  it("is the event's own for the person who made it", async () => {
    await render();
    expect(form?.showAsHost).toBe(true);
    event = { ...EVENT, show_maker_as_host: false };
    await render();
    expect(form?.showAsHost).toBe(false);
  });

  it("is none for anyone else who can edit the event: a leader, a member with Manage calendar, a co-host", async () => {
    viewer = { id: "u2" };
    event = { ...EVENT, show_maker_as_host: false };
    await render();
    expect(form?.showAsHost).toBeNull();
  });

  it("is none when no person is on record as having made the event", async () => {
    event = { ...EVENT, created_by: null };
    await render();
    expect(form?.showAsHost).toBeNull();
  });

  it("is none for a date saved on its own, also by the person who made the event", async () => {
    event = { ...EVENT, series_id: "00000000-0000-4000-8000-000000000002" };
    await render();
    expect(form?.showAsHost).toBeNull();
  });
});

describe("the getting there details the edit form gets", () => {
  const SERIES_ID = "00000000-0000-4000-8000-000000000002";

  it("are the event's own, with its hosts to choose from", async () => {
    event = { ...EVENT, parking: "Lot B", entrance: null, accessibility: "Ramp", contact_profile_id: "u2" } as typeof EVENT;
    await render();
    expect(form?.gettingThere).toEqual({ parking: "Lot B", entrance: null, accessibility: "Ramp", contact_profile_id: "u2" });
    expect(form?.contactChoices).toEqual(HOSTS);
    expect(thereReads).toEqual([["choices", "g1", EVENT.id]]);
  });

  it("are the whole event's for a date saved on its own, with the whole event's hosts", async () => {
    event = { ...EVENT, series_id: SERIES_ID, series_occurrence_date: EVENT.start_time };
    dates = [event];
    seriesThere = { parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: null };
    await render();
    expect(form?.gettingThere).toEqual(seriesThere);
    expect(thereReads).toEqual([
      ["values", "g1", SERIES_ID],
      ["choices", "g1", SERIES_ID],
    ]);
  });

  it("are null for that date when the whole event couldn't be read", async () => {
    event = { ...EVENT, series_id: SERIES_ID, series_occurrence_date: EVENT.start_time };
    dates = [event];
    await render();
    expect(form?.gettingThere).toBeNull();
  });
});
