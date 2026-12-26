// The download runs on the service client, which bypasses RLS, so the
// route's own `.eq()` predicates are the only thing keeping another org's or
// group's row, or another person's removals, out of the file. The stub applies them
// to the rows it holds, the way the database would, so a dropped predicate
// hands the row back and the assertion sees a VEVENT.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => createServiceClient(),
}));

const { GET } = await import("@/app/api/events/[id]/ics/route");

const ORG = "org-1";
const OWNER = "user-1";
const GROUP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TOKEN = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: unknown };
/** The API gives at most this many rows of one answer. */
const MAX_ROWS = 1000;

// A read resolves to the held rows after the recorded `.eq()` predicates are
// applied; `.single()` answers the way PostgREST does when none match.
function filteredChain(rows: Row[], record: (filter: [string, unknown]) => void) {
  const filters: Array<(row: Row) => boolean> = [];
  const matches = () => rows.filter((row) => filters.every((f) => f(row)));
  const obj = {
    select: () => obj,
    eq(col: string, val: unknown) {
      record([col, val]);
      filters.push((row) => row[col] === val);
      return obj;
    },
    in(col: string, vals: unknown[]) {
      record([col, vals]);
      filters.push((row) => vals.includes(row[col]));
      return obj;
    },
    // Only the group_settings read uses .or(), and its rows here are empty.
    or: () => obj,
    order: () => obj,
    range: async (from: number, to: number): Promise<Result> => ({ data: matches().slice(from, to + 1), error: null }),
    single: async (): Promise<Result> => {
      const [row] = matches();
      return row ? { data: row, error: null } : { data: null, error: { code: "PGRST116" } };
    },
    maybeSingle: async (): Promise<Result> => ({ data: matches()[0] ?? null, error: null }),
    then: (resolve: (v: Result) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: matches().slice(0, MAX_ROWS), error: null }).then(resolve, reject),
  };
  return obj;
}

function tokenChain(terminal: Result, awaited = false) {
  const obj = {
    select: () => obj,
    update: () => obj,
    eq: () => obj,
    single: async () => terminal,
    maybeSingle: async () => terminal,
    order: () => obj,
    range: async () => terminal,
    then: (resolve: (v: Result) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(awaited ? terminal : { data: null, error: null }).then(resolve, reject),
  };
  return obj;
}

function event(id: string, title: string, isCancelled: boolean): Row {
  return {
    id,
    org_id: ORG,
    group_id: GROUP,
    title,
    description: null,
    location: null,
    start_time: "2030-01-05T15:00:00.000Z",
    end_time: null,
    is_cancelled: isCancelled,
  };
}

// The first Thursday noon UTC after a week from now: a date of the series below.
function nextThursdayNoon(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7));
  return d.toISOString();
}

function makeServiceClient(removals: Row[] | null = [], earlier: Row[] = []) {
  const predicates: Array<[string, unknown]> = [];
  const events = [
    event("event-live", "Weekly event", false),
    event("event-gone", "Deleted date", true),
    { ...event("called-off", "Potluck", false), event_cancelled_at: "2029-12-20T00:00:00.000Z", event_cancel_shown_until: "2030-01-17T00:00:00.000Z" },
    { ...event("anchor", "Weekly study", false), meeting_id: "123 456 7890", meeting_passcode: "faith" },
    { ...event("moved-date", "Weekly study", false), series_id: "anchor" },
    {
      ...event("series", "Thursday study", false),
      start_time: "2025-01-02T12:00:00.000Z",
      recurrence_frequency: "weekly",
      recurrence_interval: 1,
      recurrence_end_mode: "never",
      series_id: null,
    },
    ...earlier,
    {
      ...event("series-deleted", "Thursday study", true),
      series_id: "series",
      series_occurrence_date: nextThursdayNoon(),
      start_time: nextThursdayNoon(),
    },
  ];
  const client = {
    from(table: string) {
      switch (table) {
        case "calendar_subscription_tokens":
          return tokenChain({
            data: { id: "sub-1", user_id: OWNER, org_id: ORG, expires_at: "2030-01-01T00:00:00.000Z" },
            error: null,
          });
        case "profiles":
          return tokenChain({ data: { role: "member" }, error: null });
        case "group_settings":
          return filteredChain([], () => {});
        case "organizations":
          return tokenChain({ data: { timezone: "UTC" }, error: null });
        case "group_members":
          return filteredChain([{ org_id: ORG, profile_id: OWNER, group_id: GROUP }], () => {});
        case "event_removals":
          return removals ? filteredChain(removals, () => {}) : tokenChain({ data: null, error: { message: "boom" } }, true);
        case "events":
          return filteredChain(events, (filter) => predicates.push(filter));
        default:
          throw new Error(`unexpected table ${table}`);
      }
    },
  };
  return { client, predicates };
}

function icsRequest(id: string) {
  return GET(new Request(`http://localhost/api/events/${id}/ics?token=${TOKEN}`), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  createServiceClient.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/events/[id]/ics", () => {
  it("serves a live event as a calendar file", async () => {
    const { client } = makeServiceClient();
    createServiceClient.mockResolvedValue(client);

    const res = await icsRequest("event-live");
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain("BEGIN:VEVENT");
    expect(body).toContain("SUMMARY:Weekly event");
  });

  it("does not find a deleted date, so nothing goes on a calendar", async () => {
    const { client, predicates } = makeServiceClient();
    createServiceClient.mockResolvedValue(client);

    const res = await icsRequest("event-gone");
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(body).not.toContain("BEGIN:VEVENT");
    expect(body).not.toContain("Deleted date");
    expect(predicates).toEqual(expect.arrayContaining([["org_id", ORG]]));
  });

  it("gives a moved date its series' meeting", async () => {
    const { client, predicates } = makeServiceClient();
    createServiceClient.mockResolvedValue(client);

    const res = await icsRequest("moved-date");
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain("Meeting ID: 123 456 7890");
    expect(body).toContain("Passcode: faith");
    expect(predicates).toEqual(expect.arrayContaining([["id", "anchor"], ["group_id", GROUP]]));
  });

  it("lists a subscribed series' dates, without the deleted one", async () => {
    const { client, predicates } = makeServiceClient();
    createServiceClient.mockResolvedValue(client);

    const body = await (await icsRequest("series")).text();
    const uids = body.match(/UID:series-\d{4}-\d{2}-\d{2}/g) ?? [];

    expect(uids.length).toBeGreaterThanOrEqual(55);
    expect(body).not.toContain(`UID:series-${nextThursdayNoon().slice(0, 10)}`);
    expect(predicates).toEqual(expect.arrayContaining([["series_id", "series"], ["group_id", GROUP]]));
  });

  it("lists an event set to every 2 weeks on each of its dates, 14 days apart, with no repeat rule", async () => {
    const fortnight = {
      ...event("fortnight", "Every other week", false),
      start_time: "2025-01-02T12:00:00.000Z",
      recurrence_frequency: "weekly",
      recurrence_interval: 2,
      recurrence_end_mode: "never",
      series_id: null,
    };
    const { client } = makeServiceClient([], [fortnight]);
    createServiceClient.mockResolvedValue(client);

    const body = await (await icsRequest("fortnight")).text();
    const days = (body.match(/UID:fortnight-\d{4}-\d{2}-\d{2}/g) ?? []).map((uid) => Date.parse(uid.slice("UID:fortnight-".length)));

    expect(days.length).toBeGreaterThanOrEqual(25);
    expect(body.match(/BEGIN:VEVENT/g)).toHaveLength(days.length);
    expect(new Set(days.slice(1).map((day, i) => (day - days[i]) / 86_400_000))).toEqual(new Set([14]));
    expect(days.every((day) => ((day - Date.parse("2025-01-02")) / 86_400_000) % 14 === 0)).toBe(true);
    expect(body).not.toContain("RRULE");
  });

  it("leaves out a deleted date past the most rows one answer holds", async () => {
    const past = Array.from({ length: MAX_ROWS }, (_, i) => ({
      ...event(`past-${i}`, "Thursday study", true),
      series_id: "series",
      series_occurrence_date: "2025-01-09T12:00:00.000Z",
      start_time: "2025-01-09T12:00:00.000Z",
    }));
    createServiceClient.mockResolvedValue(makeServiceClient([], past).client);
    const body = await (await icsRequest("series")).text();
    expect(body).toContain("UID:series-");
    expect(body).not.toContain(`UID:series-${nextThursdayNoon().slice(0, 10)}`);
  });

  const removal = (over: Row = {}) => ({ org_id: ORG, profile_id: OWNER, event_id: "called-off", occurrence_date: null, ...over });

  it("keeps a cancelled event under the same UID, marked in its title", async () => {
    createServiceClient.mockResolvedValue(makeServiceClient([removal({ profile_id: "user-2" })]).client);
    const body = await (await icsRequest("called-off")).text();
    expect(body).toContain("UID:called-off\r\n");
    expect(body).toContain("SUMMARY:Cancelled: Potluck");
  });

  it("answers with an empty calendar, not an error, once its owner removed the event", async () => {
    createServiceClient.mockResolvedValue(makeServiceClient([removal()]).client);
    const res = await icsRequest("called-off");
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).not.toContain("BEGIN:VEVENT");
  });

  it("leaves out a removed event past the most rows one answer holds", async () => {
    const dates = Array.from({ length: MAX_ROWS }, (_, i) => removal({ occurrence_date: `past-${i}` }));
    createServiceClient.mockResolvedValue(makeServiceClient([...dates, removal()]).client);
    expect(await (await icsRequest("called-off")).text()).not.toContain("BEGIN:VEVENT");
  });

  describe("a subscribed series cancelled as a whole", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const called = {
      ...event("weekly-off", "Choir", false),
      start_time: "2025-01-02T12:00:00.000Z",
      recurrence_frequency: "weekly",
      recurrence_interval: 1,
      recurrence_end_mode: "never",
      series_id: null,
      event_cancelled_at: new Date(Date.now() - DAY).toISOString(),
      event_cancel_shown_until: new Date(Date.now() + 27 * DAY).toISOString(),
    };
    const read = async (removals: Row[]) => {
      createServiceClient.mockResolvedValue(makeServiceClient(removals, [called]).client);
      const res = await icsRequest("weekly-off");
      const body = await res.text();
      return { status: res.status, body, cancelled: (body.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? []).filter((e) => e.includes("SUMMARY:Cancelled: Choir")).map((e) => /UID:(\S+)/.exec(e)![1]) };
    };

    it("loses every cancelled date once its owner removed the event", async () => {
      expect((await read([])).cancelled.length).toBeGreaterThan(1);
      const { status, body, cancelled } = await read([removal({ event_id: "weekly-off" })]);
      expect(status).toBe(200);
      expect(body).toContain("BEGIN:VCALENDAR");
      expect(cancelled).toEqual([]);
    });

    it("loses only the date its owner removed", async () => {
      const date = nextThursdayNoon().slice(0, 10);
      const before = (await read([])).cancelled;
      expect(before).toContain(`weekly-off-${date}`);
      const { cancelled } = await read([removal({ event_id: "weekly-off", occurrence_date: date })]);
      expect(cancelled).toEqual(before.filter((uid) => uid !== `weekly-off-${date}`));
    });
  });

  it("fails rather than bring back what its owner removed", async () => {
    createServiceClient.mockResolvedValue(makeServiceClient(null).client);
    expect((await icsRequest("called-off")).status).toBe(500);
  });
});
