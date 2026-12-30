import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { AttendeeLists } from "@/lib/events/attendees";
import type { AnswerNoticesState } from "@/lib/events/answerNotices";
import type { CancelledEventRow, Removal } from "@/lib/events/cancelled";
import type { EventHosts } from "@/lib/events/coHosts";
import type { GettingThere as There } from "@/lib/events/gettingThere";
import { addRecurrenceInterval } from "@/lib/recurrence";

type Result = { data: unknown; error: { code: string; message: string } | null };

const FAILED = { code: "57014", message: "canceling statement" };
const UPCOMING = new Date(Date.now() + 7 * 86400000).toISOString();

let rsvps: Result;
let access: { canManage: boolean; canDelete: boolean } | "failed";
let hosts: EventHosts | null;
/** The event's group, hidden members included. */
let people: Result;
/** What the viewer's own profile read returns for someone outside it. */
let profiles: Result;
let replyCounts: Result;
let household: Result;
let totals: Result;
/** The sets row security returns to the viewer. */
let ownSets: Result;
/** Each household's set, as a host reads them. */
let hostSets: Result;
/** The household's own profiles. */
let kin: Result;
let countsKey: Record<string, string>;
/** What people said, by table, as row security returns it. */
let said: Record<string, Result>;
let saidKeys: Record<string, Record<string, string>>;
let spots: Result;
let places: Result;
let supperParties: Result;
let supperPartiesAsked: string[] | null;
let notesOrder: unknown[] | null;
let hostReads: Record<string, Result>;
let hostNotes: Result;
let permissions: string[];
let rpcCalls: { fn: string; args: unknown }[];
let namesAsked: string[] | null;
/** What the chat's own read says of the viewer, and what it was asked about. */
let inChat: boolean;
let chatAsked: string[];
let removals: Removal[];
let restorable: CancelledEventRow[] | null;
let answerNotices: AnswerNoticesState | null;
let answerNoticesAsked: unknown[][];
let there: There | null;
let thereAsked: unknown[][];

const EVENT = {
  id: "e1",
  org_id: "o1",
  group_id: "g1",
  title: "Supper",
  description: null,
  location: null,
  start_time: UPCOMING,
  end_time: null,
  is_rsvp_enabled: true,
  show_attendee_list: true,
  is_cancelled: false,
  recurrence_frequency: null,
  series_id: null,
  series_occurrence_date: null,
  meeting_url: null,
  meeting_id: null,
  meeting_passcode: null,
  meeting_show_on_dashboard: false,
  meeting_lead_minutes: null,
};

// Rows by id, and the dates edited on their own that a series lookup returns.
let events: Record<string, object>;
let edited: Result;
let replyFilter: string | null;
let editedOrder: string[];

const page = (result: Result, from: number): Result => (from > 0 && !result.error ? { data: [], error: null } : result);

function from(table: string) {
  let id: string | null = null;
  let columns = "";
  const chain = {
    select: (asked: string) => {
      columns = asked;
      return chain;
    },
    eq: (column: string, value: string) => {
      if (column === "id") id = value;
      if (table === "event_answer_counts") countsKey[column] = value;
      if (table in said) saidKeys[table] = { ...saidKeys[table], [column]: value };
      return chain;
    },
    order: (column: string, options?: { ascending: boolean }) => {
      if (table === "events") editedOrder.push(column);
      if (table === "supper_party_notes") notesOrder = [column, options];
      return chain;
    },
    maybeSingle: () => {
      if (table === "organizations") return Promise.resolve({ data: { timezone: "America/New_York" }, error: null });
      if (table === "groups") return Promise.resolve({ data: { name: "Grace" }, error: null });
      const data = table === "events" && id ? (events[id] ?? null) : null;
      return Promise.resolve({ data, error: null });
    },
    or: (filter: string) => {
      replyFilter = filter;
      return chain;
    },
    range: (start: number) => Promise.resolve(page(said[table] ?? (table === "events" ? edited : rsvps), start)),
    limit: () => Promise.resolve(said[table]),
    in: (_column: string, ids: string[]) => {
      if (table === "supper_party_notes") {
        supperPartiesAsked = ids;
        return chain;
      }
      if (columns === "id, family_id, relationship") return Promise.resolve(kin);
      if (table === "families_directory_full") return Promise.resolve({ data: ids.map((f) => ({ id: f, family_name: f })), error: null });
      namesAsked = ids;
      return Promise.resolve(profiles);
    },
    then: (resolve: (r: Result) => unknown) => resolve(table === "event_answer_counts" ? ownSets : (said[table] ?? edited)),
  };
  return chain;
}

function rpc(fn: string, args: unknown) {
  rpcCalls.push({ fn, args });
  const result = {
    my_household_profile_ids: household,
    event_group_people: people,
    event_reply_counts: replyCounts,
    event_head_count_totals: totals,
    event_attendee_counts: hostSets,
    supper_my_party_ids: supperParties,
    event_spots: spots,
    my_waiting_positions: places,
    event_notes: hostNotes,
    ...hostReads,
  }[fn];
  if (!result) throw new Error(`unexpected rpc ${fn}`);
  const chain = {
    order: () => chain,
    range: (start: number) => Promise.resolve(page(result, start)),
    maybeSingle: () => Promise.resolve(result),
    then: (resolve: (r: Result) => unknown) => resolve(result),
  };
  return chain;
}

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from, rpc }) }));
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: async (id: string) => ({ id, name: "Grace", role: "member", permissions }),
}));
vi.mock("@/lib/supabase/current-user", () => ({
  getOptionalUser: async () => ({ id: "u1", email: undefined }),
}));
vi.mock("@/lib/messages/web", () => ({
  getEventChatOpen: async (_client: unknown, orgId: string, eventId: string) => {
    chatAsked = [orgId, eventId];
    return inChat;
  },
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrls: async (urls: (string | null)[]) => urls.map((url) => (url ? `signed:${url}` : null)),
}));
vi.mock("@/lib/events/hosts", () => ({
  getEventAccess: async () => access,
  getEventHosts: async () => hosts,
}));
vi.mock("@/lib/events/gettingThereRead", () => ({
  getGettingThere: async (...args: unknown[]) => {
    thereAsked.push(args);
    return there;
  },
}));
vi.mock("@/lib/events/cancelledEvents", () => ({ getRemovals: async () => removals, getCancelledEvents: async () => restorable }));
vi.mock("./_components/CancelledEvent", () => ({ CancelledEvent: function CancelledEvent() { return null; } }));
vi.mock("@/lib/events/answerNoticesRead", () => ({
  getAnswerNotices: async (...args: unknown[]) => {
    answerNoticesAsked.push(args);
    return answerNotices;
  },
}));
vi.mock("./_components/AnswerNotices", () => ({ AnswerNotices: () => null }));
vi.mock("@/components/states/ErrorState", () => ({ ErrorState: () => null }));
vi.mock("@/components/events/EventAnswer", () => ({ EventAnswer: function EventAnswer() { return null; } }));
vi.mock("./_components/AttendeeStrip", () => ({ AttendeeStrip: () => null }));
vi.mock("./_components/SendMessage", () => ({ SendMessage: () => null }));
vi.mock("./_components/AttendeeListActions", () => ({ AttendeeListActions: () => null }));
vi.mock("./_components/HostMessages", () => ({ HostMessages: () => null }));
vi.mock("./_components/WhatsNeeded", () => ({ WhatsNeeded: () => null }));
vi.mock("./_components/NotesAndAnswers", () => ({ NotesAndAnswers: () => null }));
vi.mock("@/components/events/AddToCalendarButton", () => ({ AddToCalendarButton: () => null }));
vi.mock("@/components/events/EventMap", () => ({ EventMap: () => null }));
vi.mock("@/components/events/SubscribeToEventButton", () => ({ SubscribeToEventButton: () => null }));
vi.mock("@/components/events/JoinMeetingBlock", () => ({ JoinMeetingBlock: () => null }));

const { dayKey } = await import("@/lib/time/zone");
const { ErrorState } = await import("@/components/states/ErrorState");
const { EventAnswer } = await import("@/components/events/EventAnswer");
const { AttendeeStrip } = await import("./_components/AttendeeStrip");
const { SendMessage } = await import("./_components/SendMessage");
const { AttendeeListActions } = await import("./_components/AttendeeListActions");
const { HostMessages } = await import("./_components/HostMessages");
const { WhatsNeeded } = await import("./_components/WhatsNeeded");
const { CancelledEvent } = await import("./_components/CancelledEvent");
const { CoverPhoto } = await import("@/components/events/CoverPhoto");
const { SubscribeToEventButton } = await import("@/components/events/SubscribeToEventButton");
const { JoinMeetingBlock } = await import("@/components/events/JoinMeetingBlock");
const { NotesAndAnswers } = await import("./_components/NotesAndAnswers");
const { AnswerNotices } = await import("./_components/AnswerNotices");
const { HostedBy } = await import("./_components/HostedBy");
const { GettingThere } = await import("./_components/GettingThere");
const { HostNotes } = await import("./_components/HostNotes");
const { AddToCalendarButton } = await import("@/components/events/AddToCalendarButton");
const { EventMap } = await import("@/components/events/EventMap");
const { ChatEntry } = await import("@/components/messages/ChatEntry");
const { PageHeader } = await import("@/components/layout/PageHeader");
const { default: EventDetailPage } = await import("./page");

/** What a host is given above the lists: Send a message, then the two copies of the list. */
function hostActions(elements: ReactElement[]): ReactElement<Record<string, unknown>>[] {
  const strip = elements.find((e) => e.type === AttendeeStrip)?.props as { action?: ReactNode } | undefined;
  return flatten(strip?.action).slice(1) as ReactElement<Record<string, unknown>>[];
}

function flatten(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    node.forEach((n) => flatten(n, out));
    return out;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return out;
  const element = node as ReactElement<{ children?: ReactNode }>;
  out.push(element);
  flatten(element.props.children, out);
  return out;
}

async function render(id = "e1", occurrence?: string, answer?: string, message?: string) {
  const element = await EventDetailPage({
    params: Promise.resolve({ groupId: "g1", id }),
    searchParams: Promise.resolve({ ...(occurrence && { occurrence }), ...(answer && { answer }), ...(message && { message }) }),
  });
  return flatten(element);
}

async function renderedTypes() {
  return (await render()).map((e) => e.type);
}

async function replyProps(id: string, occurrence?: string) {
  const control = (await render(id, occurrence)).find((e) => e.type === EventAnswer);
  return control?.props as { eventId: string; occurrenceDate: string } | undefined;
}

// A weekly series of Sunday mornings in New York, with the 8 days-out Sunday
// moved to Monday evening on its own.
const SERIES_START = new Date(Date.now() + 86400000);
const SUNDAY = addRecurrenceInterval(SERIES_START.toISOString(), "weekly", 1, "America/New_York");
const SERIES = {
  ...EVENT,
  id: "s1",
  start_time: SERIES_START.toISOString(),
  recurrence_frequency: "weekly",
};
const EDITED = {
  ...EVENT,
  id: "x1",
  start_time: new Date(Date.parse(SUNDAY) + 34 * 3600000).toISOString(),
  series_id: "s1",
  series_occurrence_date: SUNDAY,
};
const SUNDAY_DAY = dayKey(SUNDAY, "America/New_York");

const GOING = { event_id: "e1", user_id: "u2", status: "yes", occurrence_date: null };
const PERSON = { id: "u2", first_name: "Ruth", last_name: null, preferred_name: null, suffix: null, avatar_url: null, family_id: null };

beforeEach(() => {
  inChat = false;
  chatAsked = [];
  removals = [];
  restorable = [];
  answerNotices = null;
  answerNoticesAsked = [];
  there = null;
  thereAsked = [];
  events = { e1: EVENT, s1: SERIES, x1: EDITED };
  edited = { data: [], error: null };
  replyFilter = null;
  editedOrder = [];
  access = { canManage: false, canDelete: false };
  hosts = { maker: null, makerShown: true, coHosts: [] };
  rsvps = { data: [GOING], error: null };
  people = { data: [PERSON], error: null };
  profiles = { data: [], error: null };
  replyCounts = { data: { going: 0, maybe: 0 }, error: null };
  household = { data: ["u1"], error: null };
  totals = { data: [{ adults: 2, kids: 1, others: 1, childcare_kids: null }], error: null };
  ownSets = { data: [], error: null };
  hostSets = { data: [], error: null };
  kin = { data: [], error: null };
  countsKey = {};
  const none = { data: [], error: null };
  said = Object.fromEntries(
    [
      "event_questions",
      "event_answer_notes",
      "event_short_answers",
      "event_choice_answers",
      "event_answer_food_needs",
      "event_others_choices",
      "supper_party_notes",
      "event_series_notes",
      "event_series_short_answers",
      "event_series_food_needs",
      "event_series_choice_answers",
      "event_series_counts",
      "event_series_others_choices",
    ].map((table) => [table, none]),
  );
  saidKeys = {};
  spots = none;
  places = none;
  supperParties = none;
  supperPartiesAsked = null;
  hostNotes = none;
  hostReads = {
    my_household_every_date: none,
    event_choice_totals: none,
    event_food_needs: none,
    event_attendee_choices: none,
    event_messages_sent: none,
    event_messages_received: none,
    event_message_place: { data: null, error: null },
    event_items_list: { data: null, error: null },
  };
  permissions = [];
  rpcCalls = [];
  namesAsked = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("EventDetailPage replies", () => {
  it("asks for a reply and shows who's coming when both reads succeed", async () => {
    const types = await renderedTypes();
    expect(types).toContain(EventAnswer);
    expect(types).toContain(AttendeeStrip);
    expect(types).not.toContain(ErrorState);
  });

  it("shows the replies as unavailable, not as nobody coming, when the replies read fails", async () => {
    rsvps = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(EventAnswer);
    expect(types).not.toContain(AttendeeStrip);
  });

  it("shows the replies as unavailable when the read of who's coming fails", async () => {
    people = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(EventAnswer);
    expect(types).not.toContain(AttendeeStrip);
  });
});

describe("EventDetailPage every date", () => {
  type Every = { statuses: Record<string, string>; details: { note: string; foodNeeds: string | null }; counts: { others_adults: number }; prefill: string | null; goingPicked: boolean };
  const props = async (id: string, answer?: string) =>
    (await render(id, undefined, answer)).find((e) => e.type === EventAnswer)?.props as
      | { everyDate: Every | null; statuses: Record<string, string | null>; fromSeriesIds: string[] }
      | undefined;
  const answers = (...rows: [string, string][]) => ({
    data: rows.map(([profile_id, status]) => ({ event_id: "s1", profile_id, first_name: "Ann", status })),
    error: null,
  });

  it("hands over what the household said for every date, by the series for a moved date too", async () => {
    household = { data: ["u1", "u3"], error: null };
    kin = { data: [{ id: "u1", family_id: "f1", relationship: "head" }], error: null };
    hostReads.my_household_every_date = answers(["u3", "no"]);
    said.event_series_notes = { data: [{ note: "Bringing pie" }], error: null };
    said.event_series_counts = { data: [{ family_id: "f1", profile_id: null, others_adults: 2, others_kids: 0, childcare_kids: 0 }], error: null };
    for (const id of ["s1", "x1"]) {
      const everyDate = (await props(id))?.everyDate;
      expect(everyDate).toMatchObject({ statuses: { u3: "no" }, details: { note: "Bringing pie", foodNeeds: null }, counts: { others_adults: 2 }, goingPicked: false });
    }
    expect(rpcCalls).toContainEqual({ fn: "my_household_every_date", args: { _event_ids: ["s1"] } });
    // A host reads every writer's note.
    expect(saidKeys.event_series_notes).toEqual({ event_id: "s1", profile_id: "u1" });
  });

  it("leaves it out on a date that asks for RSVPs while its series doesn't", async () => {
    events.s1 = { ...SERIES, is_rsvp_enabled: false };
    expect((await props("x1"))?.everyDate).toBeNull();
    expect(rpcCalls.map((c) => c.fn)).not.toContain("my_household_every_date");
  });

  it("leaves it out for an event with one date", async () => {
    expect((await props("e1"))?.everyDate).toBeNull();
    expect(rpcCalls.map((c) => c.fn)).not.toContain("my_household_every_date");
  });

  it("marks a date filled from it, and shows it on a date with no row", async () => {
    household = { data: ["u1", "u3"], error: null };
    hostReads.my_household_every_date = answers(["u1", "yes"], ["u3", "yes"]);
    const day = dayKey(SERIES.start_time, "America/New_York");
    rsvps = { data: [{ event_id: "s1", user_id: "u3", status: "no", occurrence_date: day, waiting_order: null, from_series: false }], error: null };
    expect(await props("s1")).toMatchObject({ statuses: { u1: "yes", u3: "no" }, fromSeriesIds: ["u1"] });
  });

  it("doesn't say Going on a date with a spot limit until its own row says they have a spot", async () => {
    events.s1 = { ...SERIES, spot_limit: 5 };
    household = { data: ["u1"], error: null };
    hostReads.my_household_every_date = answers(["u1", "yes"]);
    rsvps = { data: [], error: null };
    expect(await props("s1")).toMatchObject({ statuses: { u1: null }, fromSeriesIds: [], everyDate: { statuses: { u1: "yes" } } });
  });

  it("picks Going to every date from the address, through the redirect to a moved date", async () => {
    expect((await props("s1", "every"))?.everyDate?.goingPicked).toBe(true);
    edited = { data: [{ id: "x1", series_occurrence_date: SERIES.start_time }], error: null };
    await expect(render("s1", undefined, "every")).rejects.toThrow("redirect /g/g1/calendar/x1?answer=every");
  });

  it("shows the replies as unavailable when it couldn't be read", async () => {
    said.event_series_counts = { data: null, error: FAILED };
    expect(await props("s1")).toBeUndefined();
  });
});

describe("EventDetailPage household", () => {
  const answerProps = async () =>
    (await render()).find((e) => e.type === EventAnswer)?.props as {
      userId: string;
      people: { id: string; first_name: string | null }[];
      statuses: Record<string, string | null>;
    };

  it("hands the answer block who the member can answer for and what each answered, Can't go included", async () => {
    household = { data: ["u1", "u3"], error: null };
    rsvps = { data: [GOING, { ...GOING, user_id: "u3", status: "no" }], error: null };
    people = {
      data: [PERSON, { ...PERSON, id: "u1", first_name: "Henry" }, { ...PERSON, id: "u3", first_name: "Chloe" }],
      error: null,
    };
    const props = await answerProps();
    expect(rpcCalls).toContainEqual({ fn: "my_household_profile_ids", args: { _group_id: "g1" } });
    expect(props.userId).toBe("u1");
    expect(props.people.map((p) => [p.id, p.first_name])).toEqual([["u1", "Henry"], ["u3", "Chloe"]]);
    expect(props.statuses).toEqual({ u1: null, u3: "no" });
  });

  it("shows the replies as unavailable, not as a household of one, when the household read fails", async () => {
    household = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(EventAnswer);
  });

  it("asks for no household once the event has ended, and still shows who came", async () => {
    events.e1 = { ...EVENT, start_time: new Date(Date.now() - 7 * 86400000).toISOString() };
    household = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(rpcCalls.map((call) => call.fn)).not.toContain("my_household_profile_ids");
    expect(types).not.toContain(EventAnswer);
    expect(types).toContain(AttendeeStrip);
  });
});

describe("EventDetailPage who's coming", () => {
  const person = (id: string, family_id: string | null = null) => ({ ...PERSON, id, first_name: id, last_name: id, family_id });
  const answer = (user_id: string, status: string) => ({ ...GOING, user_id, status });
  const strip = async (id?: string) =>
    (await render(id)).find((e) => e.type === AttendeeStrip)?.props as { lists: AttendeeLists; view: string } | undefined;
  const shown = (lists: AttendeeLists) =>
    Object.fromEntries(Object.entries(lists).map(([key, l]) => [key, [l.count, l.people.map((p) => p.id)]]));

  beforeEach(() => {
    household = { data: ["u1", "spouse"], error: null };
    people = { data: [person("u1"), person("spouse"), person("hidden"), person("quiet")], error: null };
    rsvps = { data: [answer("spouse", "yes"), answer("hidden", "maybe"), answer("left", "yes"), answer("u1", "no")], error: null };
  });

  it("gives a host every answer and who hasn't answered, whatever the setting", async () => {
    access = { canManage: true, canDelete: false };
    events.e1 = { ...EVENT, show_attendee_list: false };
    const props = (await strip())!;
    expect(props.view).toBe("host");
    expect(shown(props.lists)).toEqual({ going: [2, ["spouse"]], maybe: [1, ["hidden"]], no: [1, ["u1"]], noReply: [1, ["quiet"]] });
    expect(rpcCalls.map((call) => call.fn)).not.toContain("event_reply_counts");
  });

  it("shows a host the list before anyone has answered", async () => {
    access = { canManage: true, canDelete: false };
    rsvps = { data: [], error: null };
    expect((await strip())!.lists.noReply.count).toBe(4);
  });

  it("gives a member the names, and passes on no one who can't go or hasn't answered", async () => {
    const props = (await strip())!;
    expect(props.view).toBe("names");
    expect(shown(props.lists)).toEqual({ going: [2, ["spouse"]], maybe: [1, ["hidden"]], no: [0, []], noReply: [0, []] });
  });

  it("names someone who left only when the viewer can read them, and drops a hidden person's household", async () => {
    profiles = { data: [{ ...person("left", "f1"), is_unlisted: true }], error: null };
    const { lists } = (await strip())!;
    expect(namesAsked).toEqual(["left"]);
    expect(lists.going.people.map((p) => [p.id, p.family_id])).toEqual([["left", null], ["spouse", null]]);
  });

  it("hands on a signed photo for each person named, a hidden member and someone who left included", async () => {
    const pictured = (id: string) => ({ ...person(id), avatar_url: `o1/profiles/${id}/a.jpg` });
    people = { data: [person("u1"), person("spouse"), pictured("hidden"), pictured("quiet")], error: null };
    profiles = { data: [{ ...pictured("left"), is_unlisted: false }], error: null };
    const photos = (lists: AttendeeLists) =>
      Object.fromEntries(Object.values(lists).flatMap((l) => l.people.map((p) => [p.id, p.avatar_url])));
    const named = { spouse: null, hidden: "signed:o1/profiles/hidden/a.jpg", left: "signed:o1/profiles/left/a.jpg" };
    expect(photos((await strip())!.lists)).toEqual(named);
    access = { canManage: true, canDelete: false };
    expect(photos((await strip())!.lists)).toEqual({ ...named, u1: null, quiet: "signed:o1/profiles/quiet/a.jpg" });
  });

  it("shows the replies as unavailable, not a name short, when the people who left can't be read", async () => {
    profiles = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(namesAsked).toEqual(["left"]);
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(AttendeeStrip);
  });

  it("gives a member the event's counts alone with the setting off, and keeps the household's answers", async () => {
    events.e1 = { ...EVENT, show_attendee_list: false };
    rsvps = { data: [answer("spouse", "yes"), answer("u1", "no")], error: null };
    replyCounts = { data: { going: 5, maybe: 2 }, error: null };
    const elements = await render();
    const props = elements.find((e) => e.type === AttendeeStrip)!.props as { lists: AttendeeLists; view: string };
    expect(props.view).toBe("counts");
    expect(shown(props.lists)).toEqual({ going: [5, []], maybe: [2, []], no: [0, []], noReply: [0, []] });
    const own = elements.find((e) => e.type === EventAnswer)!.props as { statuses: Record<string, string | null> };
    expect(own.statuses).toEqual({ u1: "no", spouse: "yes" });
  });

  it("shows no Who's coming with the setting off and nobody coming, and an error when the counts fail", async () => {
    events.e1 = { ...EVENT, show_attendee_list: false };
    expect(await strip()).toBeUndefined();
    replyCounts = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(AttendeeStrip);
  });

  it("takes a moved date's setting from its series, and counts its answers there", async () => {
    events.s1 = { ...SERIES, show_attendee_list: false };
    replyCounts = { data: { going: 1, maybe: 0 }, error: null };
    expect((await strip("x1"))!.view).toBe("counts");
    expect(rpcCalls).toContainEqual({ fn: "event_reply_counts", args: { _event_id: "s1", _date: SUNDAY_DAY } });
  });

  it("trusts no setting of a moved date whose series can't be read", async () => {
    delete events.s1;
    const types = (await render("x1")).map((e) => e.type);
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(AttendeeStrip);
  });
});

describe("EventDetailPage hosts", () => {
  const ruth = { id: "u2", first_name: "Ruth", last_name: "Seedly", preferred_name: null, suffix: null, avatar_url: null };
  const isaac = { ...ruth, id: "u3", first_name: "Isaac" };
  const actions = async () =>
    ((await render()).find((e) => e.type === PageHeader)!.props as { actions: unknown }).actions;

  it("names the person who made the event, then its co-hosts", async () => {
    hosts = { maker: { id: "u2", person: ruth }, makerShown: true, coHosts: [{ id: "u3", person: isaac }] };
    const shown = (await render()).find((e) => e.type === HostedBy)!;
    expect(shown.props).toEqual({ hosts: [ruth, isaac] });
    expect(HostedBy({ hosts: [ruth, isaac] })).not.toBeNull();
  });

  it("shows no Hosted by when no one is on record", () => {
    expect(HostedBy({ hosts: [] })).toBeNull();
  });

  it("says the hosts couldn't be loaded rather than showing none", async () => {
    hosts = null;
    const elements = await render();
    expect(elements.map((e) => e.type)).not.toContain(HostedBy);
    expect(elements.find((e) => e.type === ErrorState)!.props).toMatchObject({ thing: "the hosts" });
  });

  it("gives a host when to be told about answers, after Hosted by, and asks nothing for anyone else", async () => {
    const isaac = { id: "u3", first_name: "Isaac", last_name: "Seed", preferred_name: null, suffix: null, avatar_url: null };
    hosts = { maker: { id: "u3", person: isaac }, makerShown: true, coHosts: [] };
    answerNotices = { choice: "each", push: true, email: false, repeats: false };
    expect(await renderedTypes()).not.toContain(AnswerNotices);
    access = "failed";
    expect(await renderedTypes()).not.toContain(AnswerNotices);
    expect(answerNoticesAsked).toEqual([]);

    access = { canManage: true, canDelete: false };
    const elements = await render();
    const types = elements.map((e) => e.type);
    expect(types.indexOf(AnswerNotices)).toBeGreaterThan(types.indexOf(HostedBy));
    expect(elements.find((e) => e.type === AnswerNotices)!.props).toEqual({ eventId: "e1", initial: answerNotices });
    expect(answerNoticesAsked).toEqual([[expect.objectContaining({ id: "e1" }), "u1", "America/New_York"]]);

    answerNotices = null;
    expect(await renderedTypes()).not.toContain(AnswerNotices);
  });

  it("offers Edit event to whoever can manage this event, and to no one when that can't be checked", async () => {
    expect(await actions()).toBeFalsy();
    access = { canManage: true, canDelete: false };
    expect(await actions()).toBeTruthy();
    access = "failed";
    expect(await actions()).toBeFalsy();
  });
});

describe("EventDetailPage dates that stayed when their event moved", () => {
  const MONDAY = new Date(Date.parse(SUNDAY) + 86400000);
  const stayed = {
    ...EDITED,
    start_time: MONDAY.toISOString(),
    series_occurrence_date: new Date(Date.parse(SUNDAY) + 28 * 365 * 86400000).toISOString(),
    series_home_date: dayKey(MONDAY.toISOString(), "America/New_York"),
  };

  it("opens one from a link to the day it stood on, unless it was deleted or the event has a date there", async () => {
    edited = { data: [stayed], error: null };
    await expect(render("s1", MONDAY.toISOString())).rejects.toThrow("redirect /g/g1/calendar/x1");
    edited = { data: [{ ...stayed, is_cancelled: true }], error: null };
    await expect(render("s1", MONDAY.toISOString())).rejects.toThrow("not found");
    edited = { data: [{ ...stayed, series_home_date: SUNDAY_DAY }], error: null };
    expect(await replyProps("s1", SUNDAY)).toMatchObject({ eventId: "s1", occurrenceDate: SUNDAY_DAY });
  });
});

describe("EventDetailPage notes from hosts", () => {
  const NOTE = { id: "n1", note: "Park behind", told_at: UPCOMING, first_name: "Ruth", last_name: null, preferred_name: null, suffix: null };
  const asked = () => rpcCalls.find(({ fn }) => fn === "event_notes")?.args;
  const notesIn = (elements: ReactElement[]) => elements.find((e) => e.type === HostNotes)?.props as { notes: unknown[] | null } | undefined;

  it("shows them with the details, above About, on a cancelled event too", async () => {
    hostNotes = { data: [NOTE], error: null };
    for (const over of [{}, { is_cancelled: true, date_cancelled_at: UPCOMING }]) {
      events.e1 = { ...EVENT, description: "Bring a dish", ...over };
      const elements = await render();
      const details = elements.find((e) => (e.props as { className?: string }).className?.includes("[grid-area:details]"))!;
      expect(notesIn(flatten(details))?.notes).toEqual([NOTE]);
      const about = elements.findIndex((e) => (e.props as { className?: string }).className?.includes("[grid-area:about]"));
      expect(elements.findIndex((e) => e.type === HostNotes)).toBeLessThan(about);
    }
  });

  it("asks for the date shown by its series' day, and for the whole event's when none is open", async () => {
    await render("e1");
    expect(asked()).toMatchObject({ _event_id: "e1", _whole: false });
    rpcCalls = [];
    await render("x1");
    expect(asked()).toEqual({ _event_id: "s1", _occurrence_date: SUNDAY_DAY, _whole: false });
    rpcCalls = [];
    await render("s1");
    expect(asked()).toMatchObject({ _event_id: "s1", _whole: true });
    rpcCalls = [];
    await render("s1", SUNDAY);
    expect(asked()).toEqual({ _event_id: "s1", _occurrence_date: SUNDAY_DAY, _whole: false });
  });

  it("says so when they can't be read, and shows the rest of the page", async () => {
    hostNotes = { data: null, error: FAILED };
    const elements = await render();
    expect(notesIn(elements)?.notes).toBeNull();
    expect(elements.map((e) => e.type)).toContain(EventAnswer);
  });
});

describe("EventDetailPage layout", () => {
  const FULL = { ...EVENT, description: "Bring a dish.", location: "100 Main Street" };
  const maker = { id: "u2", person: { ...PERSON } };
  const PARTS = [EventAnswer, AddToCalendarButton, ChatEntry, HostedBy, AttendeeStrip, EventMap];
  const areasOf = (elements: ReactElement[]) =>
    elements.flatMap((e) => (e.props as { style?: Record<string, string> }).style?.["--areas-three"] ?? [])[0];

  beforeEach(() => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "server-key");
    events.e1 = FULL;
    hosts = { maker, makerShown: true, coHosts: [] };
  });
  afterEach(() => vi.unstubAllEnvs());

  it("asks for no map, and leaves no room for one, when the server has no Google key", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "");
    const elements = await render();
    expect(elements.map((e) => e.type)).not.toContain(EventMap);
    expect(areasOf(elements)).not.toContain("map");
  });

  it("hands the map the location and nothing of the key", async () => {
    const elements = await render();
    expect(elements.find((e) => e.type === EventMap)!.props).toEqual({ location: "100 Main Street" });
  });

  it("keeps a phone's order in the page, with the chat directly above Hosted by", async () => {
    inChat = true;
    const elements = await render();
    expect(chatAsked).toEqual(["o1", "e1"]);
    expect(elements.map((e) => e.type).filter((type) => PARTS.includes(type as never))).toEqual(PARTS);
    const chat = elements.find((e) => e.type === ChatEntry)!;
    expect(chat.props).toMatchObject({ kind: "event", id: "e1" });
  });

  it("puts the answer beside the details, and the chat and hosts beside who's coming", async () => {
    inChat = true;
    expect(areasOf(await render())).toBe(
      '"details answer answer" "about answer answer" "map answer answer" "replies replies side"',
    );
  });

  it("shows no chat card to someone who isn't in the chat", async () => {
    const types = (await render()).map((e) => e.type);
    expect(types).not.toContain(ChatEntry);
    expect(types).toContain(HostedBy);
  });

  it("leaves out the map of an online event, and who's coming when there is nothing to show", async () => {
    events.e1 = { ...FULL, location: null };
    expect(areasOf(await render())).toBe('"details answer answer" "about answer answer" "replies replies side"');
    events.e1 = { ...FULL, location: null, description: null, is_rsvp_enabled: false };
    expect(areasOf(await render())).toBe('"details answer answer" "side side side"');
  });

  it("gives a host's own setting the side column even with nobody to name and no chat", async () => {
    hosts = { maker: null, makerShown: true, coHosts: [] };
    access = { canManage: true, canDelete: true };
    answerNotices = { choice: "daily", push: true, email: false, repeats: false };
    events.e1 = { ...FULL, location: null };
    expect(areasOf(await render())).toBe('"details answer answer" "about answer answer" "replies replies side"');
  });

  it("names only the co-hosts when the maker chose not to show", async () => {
    const teacher = { ...PERSON, id: "u3", first_name: "Isaac" };
    hosts = { maker, makerShown: false, coHosts: [{ id: "u3", person: teacher }] };
    const elements = await render();
    expect(elements.find((e) => e.type === HostedBy)!.props).toEqual({ hosts: [teacher] });
    expect(areasOf(elements)).toContain('"replies replies side"');
  });

  it("shows no Hosted by and leaves no column for it when the maker chose not to show and nobody co-hosts", async () => {
    hosts = { maker, makerShown: false, coHosts: [] };
    const elements = await render();
    expect(elements.map((e) => e.type)).not.toContain(HostedBy);
    expect(areasOf(elements)).toBe('"details answer answer" "about answer answer" "map answer answer" "replies replies replies"');
    events.e1 = { ...FULL, location: null, description: null, is_rsvp_enabled: false };
    expect(areasOf(await render())).not.toContain("side");
  });

  it("gives who's coming the whole row when nobody hosts and there is no chat", async () => {
    hosts = { maker: null, makerShown: true, coHosts: [] };
    const elements = await render();
    expect(areasOf(elements)).toContain('"replies replies replies"');
    expect(elements.map((e) => e.type)).not.toContain(HostedBy);
  });
});

describe("EventDetailPage getting there", () => {
  const FULL = { ...EVENT, description: "Bring a dish.", location: "100 Main Street" };
  const NOTHING: There = { parking: null, entrance: null, accessibility: null, contact: null, phone: null };
  const areasOf = (elements: ReactElement[]) =>
    elements.flatMap((e) => (e.props as { style?: Record<string, string> }).style?.["--areas-three"] ?? [])[0];
  const indexOfArea = (elements: ReactElement[], area: string) =>
    elements.findIndex((e) => (e.props as { className?: string }).className?.includes(`[grid-area:${area}]`));

  beforeEach(() => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "server-key");
    events.e1 = FULL;
    hosts = { maker: { id: "u2", person: { ...PERSON } }, makerShown: true, coHosts: [] };
  });
  afterEach(() => vi.unstubAllEnvs());

  it("asks for the date shown, by the event the replies are kept on", async () => {
    await render();
    expect(thereAsked).toEqual([
      [expect.objectContaining({ id: "g1" }), FULL, expect.objectContaining({ eventId: "e1", date: dayKey(UPCOMING, "America/New_York") })],
    ]);
    thereAsked = [];
    await render("x1");
    expect(thereAsked[0][2]).toMatchObject({ eventId: "s1", date: SUNDAY_DAY });
  });

  it("shows no section and keeps no row for it when no field has a value, or the read failed", async () => {
    for (const read of [null, NOTHING, { ...NOTHING, parking: " " }]) {
      there = read;
      const elements = await render();
      expect(elements.map((e) => e.type)).not.toContain(GettingThere);
      expect(areasOf(elements)).not.toContain("there");
    }
  });

  it("gives the section a full row below the map and the answer, and above who's coming", async () => {
    there = { ...NOTHING, parking: "Lot B", entrance: "Side door" };
    const elements = await render();
    expect(elements.find((e) => e.type === GettingThere)!.props).toEqual({ there });
    expect(areasOf(elements)).toBe(
      '"details answer answer" "about answer answer" "map answer answer" "there there there" "replies replies side"',
    );
  });

  it("keeps the row in the same place on an event with no map", async () => {
    there = { ...NOTHING, contact: { id: "u2", first_name: "Ruth", last_name: null, preferred_name: null, suffix: null } };
    events.e1 = { ...FULL, location: null };
    expect(areasOf(await render())).toBe(
      '"details answer answer" "about answer answer" "there there there" "replies replies side"',
    );
  });

  it("stands directly above the answer in a phone's order, after the details and About", async () => {
    there = { ...NOTHING, accessibility: "Ramp at the back" };
    const elements = await render();
    const at = indexOfArea(elements, "there");
    expect(at).toBeGreaterThan(indexOfArea(elements, "about"));
    expect(at).toBeLessThan(indexOfArea(elements, "answer"));
    const cells = elements.filter((e) => (e.props as { className?: string }).className?.includes("[grid-area:"));
    expect(cells.indexOf(elements[at]) + 1).toBe(cells.indexOf(elements[indexOfArea(elements, "answer")]));
  });

  it("keeps that place on an event that asks for no RSVPs", async () => {
    there = { ...NOTHING, parking: "Lot B" };
    events.e1 = { ...FULL, is_rsvp_enabled: false };
    const elements = await render();
    expect(elements.map((e) => e.type)).not.toContain(EventAnswer);
    expect(indexOfArea(elements, "there")).toBeGreaterThan(indexOfArea(elements, "about"));
    expect(areasOf(elements)).toContain('"there there there"');
  });
});

describe("EventDetailPage reply date", () => {
  it("answers a date edited on its own through its series and its series day", async () => {
    expect(await replyProps("x1")).toMatchObject({ eventId: "s1", occurrenceDate: SUNDAY_DAY });
    expect(replyFilter).toContain("event_id.eq.x1");
  });

  it("sends a series date that was edited on its own to the edited date's page", async () => {
    edited = { data: [{ id: "x1", series_occurrence_date: SUNDAY }], error: null };
    await expect(render("s1", SUNDAY)).rejects.toThrow("redirect /g/g1/calendar/x1");
    // Each page of the read is ordered the same way.
    expect(editedOrder.slice(0, 4)).toEqual(["is_cancelled", "date_cancelled_at", "created_at", "id"]);
  });

  it("sends a series link with no date to the first date's edited page", async () => {
    edited = { data: [{ id: "x1", series_occurrence_date: SERIES_START.toISOString() }], error: null };
    await expect(render("s1")).rejects.toThrow("redirect /g/g1/calendar/x1");
  });

  // 20:30 in New York is the next day in UTC, so only a match by the church's
  // day sends this date to its edited page and leaves the next day's alone.
  const LATE_EVENING = "2030-01-06T01:30:00.000Z";

  it("matches an edited late-evening date by its day in the church's zone", async () => {
    edited = { data: [{ id: "x1", series_occurrence_date: LATE_EVENING }], error: null };
    await expect(render("s1", LATE_EVENING)).rejects.toThrow("redirect /g/g1/calendar/x1");
  });

  it("leaves a late-evening date alone when the edited row is on the next day in the church's zone", async () => {
    events.s1 = { ...SERIES, start_time: LATE_EVENING };
    edited = { data: [{ id: "x1", series_occurrence_date: "2030-01-06T15:00:00.000Z" }], error: null };
    await expect(render("s1", LATE_EVENING)).resolves.toBeDefined();
  });

  it("answers a series date nobody edited through the series and that date's day", async () => {
    edited = { data: [{ id: "x1", series_occurrence_date: SERIES_START.toISOString() }], error: null };
    expect(await replyProps("s1", SUNDAY)).toMatchObject({ eventId: "s1", occurrenceDate: SUNDAY_DAY });
    expect(replyFilter).not.toContain("x1");
  });

  it("has no page for a date that was cancelled, or that the series no longer falls on", async () => {
    edited = { data: [{ id: "x1", series_occurrence_date: SUNDAY, is_cancelled: true }], error: null };
    await expect(render("s1", SUNDAY)).rejects.toThrow("not found");
    await expect(render("s1", addRecurrenceInterval(SUNDAY, "weekly", 1, "America/New_York"))).resolves.toBeDefined();
    edited = { data: [], error: null };
    await expect(render("s1", addRecurrenceInterval(SUNDAY, "daily", 1, "America/New_York"))).rejects.toThrow("not found");
  });

  it("shows an error, not a date that may be cancelled as on, when the series' edited dates can't be read", async () => {
    edited = { data: null, error: FAILED };
    for (const is_rsvp_enabled of [true, false]) {
      events.s1 = { ...SERIES, is_rsvp_enabled };
      const elements = await render("s1", SUNDAY);
      const types = elements.map((e) => e.type);
      expect(elements.find((e) => e.type === ErrorState)?.props).toEqual({ thing: "the event" });
      for (const gone of [EventAnswer, AttendeeStrip, AddToCalendarButton]) expect(types).not.toContain(gone);
    }
  });

  it("shows a date at the time the event has now, whatever time the link holds", async () => {
    const later = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
    events.s1 = { ...SERIES, end_time: later(SERIES_START.toISOString(), 3600000) };
    const link = later(SUNDAY, -60000);
    const elements = await render("s1", link);
    expect(elements.find((e) => e.type === AddToCalendarButton)?.props).toMatchObject({ startTime: SUNDAY, endTime: later(SUNDAY, 3600000) });
  });
});

describe("EventDetailPage head counts", () => {
  const ASKS = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true };
  const home = { family_id: "f1", profile_id: null, others_adults: 1, others_kids: 0, childcare_kids: 1 };
  const other = { family_id: "f2", profile_id: null, others_adults: 0, others_kids: 2, childcare_kids: 0 };
  const answer = (elements: ReactElement[]) => elements.find((e) => e.type === EventAnswer)?.props as Record<string, unknown>;
  const strip = (elements: ReactElement[]) => elements.find((e) => e.type === AttendeeStrip)?.props as Record<string, unknown>;

  beforeEach(() => {
    events.e1 = { ...EVENT, ...ASKS };
    household = { data: ["u1", "kit"], error: null };
    people = {
      data: [
        { ...PERSON, id: "u1", first_name: "Henry", family_id: "f1" },
        { ...PERSON, id: "kit", first_name: "Kit", family_id: "f1" },
        { ...PERSON, family_id: "f2" },
      ],
      error: null,
    };
    kin = {
      data: [
        { id: "u1", family_id: "f1", relationship: "primary" },
        { id: "kit", family_id: "f1", relationship: "child" },
      ],
      error: null,
    };
    rsvps = { data: [GOING, { ...GOING, user_id: "u1" }, { ...GOING, user_id: "kit" }], error: null };
    ownSets = { data: [other, home], error: null };
    hostSets = { data: [other, home], error: null };
  });

  it("hands the answer the event's settings, the household's own counts and who is a kid", async () => {
    expect(answer(await render())).toMatchObject({ settings: ASKS, counts: home, kidIds: ["kit"] });
  });

  it("finds a hidden member's own counts, whose household the group's names leave out", async () => {
    people = { data: (people.data as object[]).map((p) => ({ ...p, family_id: null })), error: null };
    expect(answer(await render())).toMatchObject({ counts: home, kidIds: ["kit"] });
  });

  it("shows a member the totals and no household's counts", async () => {
    expect(strip(await render())).toMatchObject({ totals: { adults: 2, kids: 1, others: 1 }, householdCounts: [] });
    expect(rpcCalls.map((c) => c.fn)).not.toContain("event_attendee_counts");
  });

  it("still shows the totals to a member the event keeps the names from", async () => {
    events.e1 = { ...EVENT, ...ASKS, show_attendee_list: false };
    replyCounts = { data: { going: 3, maybe: 0 }, error: null };
    expect(strip(await render())).toMatchObject({ view: "counts", totals: { adults: 2, kids: 1, others: 1 } });
  });

  it("shows a host of this event each household's counts as the database hands them over", async () => {
    access = { canManage: true, canDelete: false };
    hostSets = { data: [{ ...home, family_id: null, profile_id: "u1" }], error: null };
    expect(strip(await render()).householdCounts).toEqual(hostSets.data);
    expect(rpcCalls.find((c) => c.fn === "event_attendee_counts")!.args).toMatchObject({ _event_id: "e1" });
  });

  it("asks for a moved date's household counts by the series and the series day", async () => {
    events.s1 = { ...SERIES, ...ASKS };
    access = { canManage: true, canDelete: false };
    expect(strip(await render("x1")).householdCounts).toEqual(hostSets.data);
    expect(rpcCalls).toContainEqual({
      fn: "event_attendee_counts",
      args: { _event_id: "s1", _occurrence_date: SUNDAY_DAY },
    });
  });

  it("shows no household's counts when who can manage the event can't be checked", async () => {
    access = "failed";
    expect(strip(await render()).householdCounts).toEqual([]);
  });

  it("reads a moved date's settings from its series, and its counts by the series day", async () => {
    events.s1 = { ...SERIES, ...ASKS };
    expect(answer(await render("x1")).settings).toMatchObject(ASKS);
    expect(countsKey).toEqual({ event_id: "s1", occurrence_date: SUNDAY_DAY });
    expect(rpcCalls).toContainEqual({
      fn: "event_head_count_totals",
      args: { _event_id: "s1", _occurrence_date: SUNDAY_DAY },
    });
  });

  it("reads no counts for an event that doesn't ask", async () => {
    events.e1 = EVENT;
    expect(strip(await render()).totals).toBeNull();
    expect(new Set(rpcCalls.map((c) => c.fn))).toEqual(new Set(["event_messages_received", "event_items_list", "my_household_profile_ids", "event_group_people", "event_notes"]));
    expect(countsKey).toEqual({});
  });

  it("shows the replies as unavailable when the counts, the totals or the series can't be read", async () => {
    const failing = async (id = "e1") => {
      const types = (await render(id)).map((e) => e.type);
      expect(types).toContain(ErrorState);
      expect(types).not.toContain(EventAnswer);
    };
    ownSets = { data: null, error: FAILED };
    await failing();
    ownSets = { data: [], error: null };
    kin = { data: null, error: FAILED };
    await failing();
    kin = { data: [], error: null };
    access = { canManage: true, canDelete: false };
    hostSets = { data: null, error: FAILED };
    await failing();
    hostSets = { data: [], error: null };
    totals = { data: null, error: FAILED };
    await failing();
    delete events.s1;
    await failing("x1");
  });
});

describe("EventDetailPage what people say with an answer", () => {
  const MEAL = {
    id: "q1",
    kind: "choice",
    prompt: "Meal",
    is_required: true,
    position: 1,
    event_question_choices: [
      { id: "veg", label: "Vegetarian", position: 2 },
      { id: "chi", label: "Chicken", position: 1 },
    ],
  };
  const answer = (elements: ReactElement[]) => elements.find((e) => e.type === EventAnswer)?.props as Record<string, unknown>;
  const hostView = (elements: ReactElement[]) =>
    elements.find((e) => e.type === NotesAndAnswers)?.props as { details: Record<string, unknown>; everyone: { id: string }[] } | undefined;

  beforeEach(() => {
    events.e1 = { ...EVENT, ask_food_needs: true };
    said.event_questions = { data: [MEAL], error: null };
    said.event_answer_notes = { data: [{ profile_id: "u2", note: "Theirs" }, { profile_id: "u1", note: "Mine" }], error: null };
    said.event_short_answers = {
      data: [{ profile_id: "u2", question_id: "q2", answer: "Theirs" }, { profile_id: "u1", question_id: "q2", answer: "Mine" }],
      error: null,
    };
    said.event_choice_answers = {
      data: [{ profile_id: "u2", question_id: "q1", choice_id: "veg" }, { profile_id: "u1", question_id: "q1", choice_id: "chi" }],
      error: null,
    };
    said.event_answer_food_needs = { data: [{ profile_id: "u2", food_needs: "Theirs" }], error: null };
    supperParties = { data: ["p1"], error: null };
    said.supper_party_notes = { data: [{ food_notes: "No nuts" }], error: null };
  });

  it("hands the form only the viewer's own words, to a host as well", async () => {
    for (const canManage of [false, true]) {
      access = { canManage, canDelete: false };
      const props = answer(await render());
      expect(props.asks).toEqual({
        foodNeeds: true,
        questions: [
          {
            id: "q1",
            kind: "choice",
            prompt: "Meal",
            is_required: true,
            choices: [{ id: "chi", label: "Chicken" }, { id: "veg", label: "Vegetarian" }],
          },
        ],
      });
      expect(props.details).toEqual({ note: "Mine", shortAnswers: { q2: "Mine" }, foodNeeds: null, choices: { q1: "chi" }, others: {} });
    }
  });

  it("hands the form the household's saved choices for others coming", async () => {
    events.e1 = { ...EVENT, ask_head_counts: true, allow_others: true, others_limit: 3 };
    said.event_others_choices = { data: [{ choice_id: "veg", people: 2 }], error: null };
    expect(answer(await render()).details).toMatchObject({ others: { veg: 2 } });
  });

  it("starts food needs from the note of the viewer's own Supper club parties, and from no other's", async () => {
    expect(answer(await render()).prefill).toBe("No nuts");
    expect(supperPartiesAsked).toEqual(["p1"]);
    expect(notesOrder).toEqual(["updated_at", { ascending: false }]);
    supperParties = { data: [], error: null };
    supperPartiesAsked = null;
    expect(answer(await render()).prefill).toBeNull();
    expect(supperPartiesAsked).toBeNull();
  });

  it("reads no Supper club note once food needs are saved here, empty included, or when the event doesn't ask", async () => {
    said.event_answer_food_needs = { data: [{ profile_id: "u1", food_needs: null }], error: null };
    const saved = answer(await render());
    expect(saved.prefill).toBeNull();
    expect(saved.details).toMatchObject({ foodNeeds: "" });
    said.event_answer_food_needs = { data: [], error: null };
    events.e1 = EVENT;
    expect(answer(await render()).prefill).toBeNull();
    expect(supperPartiesAsked).toBeNull();
  });

  it("leaves the field empty, not the replies unavailable, when Supper club can't be read", async () => {
    supperParties = { data: null, error: FAILED };
    const elements = await render();
    expect(answer(elements).prefill).toBeNull();
    expect(elements.map((e) => e.type)).not.toContain(ErrorState);
  });

  it("reads a moved date's words and settings by its series and its series day", async () => {
    events.s1 = { ...SERIES, ask_food_needs: true, ask_head_counts: true, allow_others: true, others_limit: 3 };
    expect(answer(await render("x1")).asks).toMatchObject({ foodNeeds: true });
    expect(saidKeys.event_questions).toEqual({ event_id: "s1" });
    for (const table of ["event_answer_notes", "event_short_answers", "event_choice_answers", "event_answer_food_needs"]) {
      expect(saidKeys[table], table).toEqual({ event_id: "s1", occurrence_date: SUNDAY_DAY });
    }
    expect(saidKeys.event_others_choices).toEqual({
      "event_answer_counts.event_id": "s1",
      "event_answer_counts.occurrence_date": SUNDAY_DAY,
    });
  });

  it("shows notes and answers to hosts alone, naming a writer who left the group", async () => {
    expect(hostView(await render())).toBeUndefined();
    expect(rpcCalls.map((c) => c.fn)).not.toContain("event_food_needs");
    access = { canManage: true, canDelete: false };
    said.event_answer_notes = { data: [{ profile_id: "gone", note: "Bringing chairs" }], error: null };
    profiles = { data: [{ ...PERSON, id: "gone", is_unlisted: false }], error: null };
    hostReads.event_choice_totals = { data: [{ choice_id: "chi", people: 2 }], error: null };
    const props = hostView(await render())!;
    expect(props.details).toMatchObject({
      notes: [{ profile_id: "gone", note: "Bringing chairs" }],
      totals: [{ choice_id: "chi", people: 2 }],
    });
    expect(props.everyone.map((p) => p.id)).toContain("gone");
  });

  it("opens with Going picked from a quick Going, and keeps that on the way to an edited date", async () => {
    expect(answer(await render()).goingPicked).toBe(false);
    expect(answer(await render("e1", undefined, "yes")).goingPicked).toBe(true);
    edited = { data: [{ id: "x1", series_occurrence_date: SUNDAY }], error: null };
    await expect(render("s1", SUNDAY, "yes")).rejects.toThrow("redirect /g/g1/calendar/x1?answer=yes");
  });

  describe("from an emailed link", () => {
    const SAM = "a0000000-0000-4000-8000-000000000001";
    const opened = async (id: string, params: Record<string, string>) =>
      flatten(
        await EventDetailPage({
          params: Promise.resolve({ groupId: "g1", id }),
          searchParams: Promise.resolve(params),
        }),
      );

    it("hands on the answer and the people it names, and nothing made up", async () => {
      expect(answer(await opened("e1", { reply: "maybe" }))).toMatchObject({ linkReply: "maybe", linkFor: [], goingPicked: false });
      expect(answer(await opened("e1", { for: `${SAM},x` }))).toMatchObject({ linkReply: null, linkFor: [SAM] });
      expect(answer(await opened("e1", { reply: "always" }))).toMatchObject({ linkReply: null });
    });

    it("keeps both on the way to an edited date", async () => {
      edited = { data: [{ id: "x1", series_occurrence_date: SUNDAY }], error: null };
      await expect(opened("s1", { occurrence: SUNDAY, reply: "no" })).rejects.toThrow("redirect /g/g1/calendar/x1?reply=no");
      await expect(opened("s1", { occurrence: SUNDAY, for: SAM })).rejects.toThrow(`redirect /g/g1/calendar/x1?for=${SAM}`);
    });

    it("gives no answer block to save in on a date cancelled or moved off the schedule since", async () => {
      edited = { data: [{ id: "x1", series_occurrence_date: SUNDAY, is_cancelled: true }], error: null };
      await expect(opened("s1", { occurrence: SUNDAY, reply: "yes" })).rejects.toThrow("not found");
      edited = { data: [], error: null };
      const monday = addRecurrenceInterval(SUNDAY, "daily", 1, "America/New_York");
      await expect(opened("s1", { occurrence: monday, reply: "yes" })).rejects.toThrow("not found");
      expect(answer(await opened("s1", { occurrence: SUNDAY, reply: "yes" }))).toMatchObject({ linkReply: "yes" });
    });

    it("drops the answer when a series opens on its first date and that one is cancelled", async () => {
      edited = { data: [{ id: "x1", series_occurrence_date: SERIES.start_time, is_cancelled: true }], error: null };
      expect(answer(await opened("s1", { reply: "yes" }))).toMatchObject({ linkReply: null });
    });

    it("saves nothing itself, and gives no answer block on a date that takes none", async () => {
      events.e1 = { ...EVENT, is_rsvp_enabled: false };
      expect((await opened("e1", { reply: "yes" })).map((e) => e.type)).not.toContain(EventAnswer);
      expect(rpcCalls.some(({ fn }) => fn.startsWith("rsvp_"))).toBe(false);
    });
  });

  // A form opened without what was saved would delete it on Save.
  it.each([
    "event_questions",
    "event_answer_notes",
    "event_short_answers",
    "event_choice_answers",
    "event_answer_food_needs",
    "event_others_choices",
  ])("shows the replies as unavailable, not an empty form, when %s can't be read", async (table) => {
    events.e1 = { ...EVENT, ask_food_needs: true, ask_head_counts: true, allow_others: true, others_limit: 3 };
    expect(await renderedTypes()).toContain(EventAnswer);
    said[table] = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(EventAnswer);
  });
});

describe("EventDetailPage spots", () => {
  const LIMITED = { ...EVENT, spot_limit: 2, reply_by: null };
  const waits = (user_id: string, waiting_order: number | null) => ({ ...GOING, user_id, waiting_order });
  const props = async (type: unknown, id?: string) =>
    (await render(id)).find((e) => e.type === type)?.props as Record<string, never> | undefined;
  const day = dayKey(UPCOMING, "America/New_York");
  const place = { event_id: "e1", occurrence_date: day, profile_id: "u1", first_name: "Henry", position: 2, from_series: false };

  beforeEach(() => {
    events.e1 = LIMITED;
    people = { data: [PERSON, { ...PERSON, id: "u1", first_name: "Henry" }, { ...PERSON, id: "u3", first_name: "Ann" }], error: null };
    rsvps = { data: [waits("u2", null), waits("u3", 4), waits("u1", 6)], error: null };
    spots = { data: [{ event_id: "e1", occurrence_date: day, taken: 2, waiting: 2 }], error: null };
    places = { data: [place], error: null };
  });

  it("gives the member their place, and Who's coming the list in order", async () => {
    const answer = (await props(EventAnswer))!;
    expect(answer.spots).toMatchObject({ limited: true, left: 0, positions: [place] });
    expect(answer.waitingIds).toEqual(["u1"]);
    const strip = (await props(AttendeeStrip))! as unknown as { lists: AttendeeLists; waiting: { size: number; entries: { people: { id: string }[] }[] } };
    expect(strip.lists.going.count).toBe(1);
    expect(strip.waiting.size).toBe(2);
    expect(strip.waiting.entries.map((e) => e.people.map((p) => p.id))).toEqual([["u3"], ["u1"]]);
  });

  it("names nobody on the list while the setting is off, and still shows its size", async () => {
    events.e1 = { ...LIMITED, show_attendee_list: false };
    rsvps = { data: [waits("u1", 6)], error: null };
    expect((await props(AttendeeStrip))!.waiting).toEqual({ size: 2, entries: [] });
  });

  it("takes the limit of the series for a date edited on its own", async () => {
    events.s1 = { ...SERIES, spot_limit: 5 };
    events.x1 = { ...EDITED, spot_limit: null };
    rsvps = { data: [], error: null };
    spots = { data: [{ event_id: "s1", occurrence_date: SUNDAY_DAY, taken: 1, waiting: 0 }], error: null };
    places = { data: [], error: null };
    expect((await props(EventAnswer, "x1"))!.spots).toMatchObject({ left: 4 });
    expect(rpcCalls.find((c) => c.fn === "event_spots")?.args).toEqual({ _event_ids: ["s1"], _from: SUNDAY_DAY, _to: SUNDAY_DAY });
  });

  it("keeps the page when the spots can't be read, and claims none", async () => {
    spots = { data: null, error: FAILED };
    expect((await props(EventAnswer))!.spots).toMatchObject({ limited: true, left: null });
  });

  it("lets only a host answer once replies are closed", async () => {
    events.e1 = { ...EVENT, reply_by: new Date(Date.now() - 1000).toISOString() };
    expect((await props(EventAnswer))!.spots).toMatchObject({ closed: true, isHost: false });
    access = "failed";
    expect((await props(EventAnswer))!.spots).toMatchObject({ closed: true, isHost: false });
    access = { canManage: true, canDelete: false };
    expect((await props(EventAnswer))!.spots).toMatchObject({ closed: true, isHost: true });
  });
});

describe("EventDetailPage messages from hosts", () => {
  const MESSAGE = "33333333-3333-4333-8333-333333333333";
  const ROW = { id: "m1", body: "Hi", sent_at: UPCOMING };
  /** The button, which goes above the lists of who's coming. */
  const action = (els: ReactElement[]) => hostActions(els)[0];

  it("gives only a host the button, above who's coming", async () => {
    expect(action(await render())).toBeUndefined();
    access = { canManage: true, canDelete: false };
    const button = action(await render());
    expect(button.type).toBe(SendMessage);
    expect(button.props).toMatchObject({ eventId: "e1", title: "Supper", date: dayKey(UPCOMING, "America/New_York"), hasWaitingList: false });
  });

  it("keeps the button when the replies can't be loaded", async () => {
    access = { canManage: true, canDelete: false };
    rsvps = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(SendMessage);
    expect(types.indexOf(SendMessage)).toBeLessThan(types.indexOf(ErrorState));
  });

  it("has no button once the event stops taking RSVPs, and keeps what was sent", async () => {
    access = { canManage: true, canDelete: false };
    events.e1 = { ...EVENT, is_rsvp_enabled: false };
    hostReads.event_messages_sent = { data: [ROW], error: null };
    const types = await renderedTypes();
    expect(types).not.toContain(SendMessage);
    expect(types).toContain(HostMessages);
  });

  it("keeps the button after the date", async () => {
    access = { canManage: true, canDelete: false };
    events.e1 = { ...EVENT, start_time: new Date(Date.now() - 86400000).toISOString() };
    expect(action(await render()).type).toBe(SendMessage);
  });

  it("has no button on a repeating event whose first date is gone", async () => {
    access = { canManage: true, canDelete: false };
    expect(action(await render("s1"))).toMatchObject({ type: SendMessage });
    edited = { data: [{ id: "x1", series_occurrence_date: SERIES.start_time, is_cancelled: true }], error: null };
    expect(action(await render("s1"))).toBeUndefined();
  });

  it("asks about the date the page shows, a moved one under its own id", async () => {
    access = { canManage: true, canDelete: false };
    expect(action(await render("s1", SUNDAY))).toMatchObject({ props: { eventId: "s1", date: SUNDAY_DAY } });
    expect(rpcCalls).toContainEqual({ fn: "event_messages_sent", args: { _event_id: "s1", _date: SUNDAY_DAY } });
    expect(action(await render("x1"))).toMatchObject({ props: { eventId: "x1" } });
  });

  it("shows a member only the messages sent to them, under who's coming", async () => {
    hostReads.event_messages_received = { data: [ROW], error: null };
    const types = await renderedTypes();
    expect(types.indexOf(HostMessages)).toBeGreaterThan(types.indexOf(AttendeeStrip));
    expect(rpcCalls.map((c) => c.fn)).not.toContain("event_messages_sent");
  });

  it("shows no messages card without a message, and one that says so when they can't be loaded", async () => {
    expect(await renderedTypes()).not.toContain(HostMessages);
    hostReads.event_messages_received = { data: null, error: FAILED };
    expect(await renderedTypes()).toContain(HostMessages);
  });

  it("opens a message's date where it is now", async () => {
    hostReads.event_message_place = { data: { event_id: "s1", occurrence: SUNDAY }, error: null };
    const at = encodeURIComponent(new Date(SUNDAY).toISOString());
    await expect(render("e1", undefined, undefined, MESSAGE)).rejects.toThrow(`redirect /g/g1/calendar/s1?occurrence=${at}`);
    hostReads.event_message_place = { data: { event_id: "x1", occurrence: null }, error: null };
    await expect(render("s1", SUNDAY, undefined, MESSAGE)).rejects.toThrow(/redirect \/g\/g1\/calendar\/x1$/);
  });

  it("is not found when the message's date is gone, and opens as linked when the message isn't theirs", async () => {
    hostReads.event_message_place = { data: { event_id: null, occurrence: null }, error: null };
    await expect(render("e1", undefined, undefined, MESSAGE)).rejects.toThrow("not found");
    hostReads.event_message_place = { data: null, error: null };
    expect((await render("e1", undefined, undefined, MESSAGE)).map((e) => e.type)).toContain(EventAnswer);
    expect((await render("e1", undefined, undefined, "nonsense")).map((e) => e.type)).toContain(EventAnswer);
  });
});

describe("EventDetailPage what's needed", () => {
  const ITEM = { id: "i1", name: "Dessert", needed: 2, taken: 0, is_every_date: false, is_own_date: false, is_member_added: false, can_edit: false };
  const LIST = {
    can_change: true,
    is_host: false,
    repeats: false,
    members_add_items: false,
    sees_names: true,
    my_household: null,
    items: [ITEM],
    signups: [],
  };
  const listed = (data: object | null) => {
    hostReads.event_items_list = { data, error: null };
  };
  const areasOf = (elements: ReactElement[]) =>
    elements.flatMap((e) => (e.props as { style?: Record<string, string> }).style?.["--areas-three"] ?? [])[0];
  const wide = (elements: ReactElement[]) =>
    elements.find((e) => (e.props as { className?: string }).className?.includes("[grid-area:replies]"));
  const side = (elements: ReactElement[]) =>
    elements.find((e) => (e.props as { className?: string }).className?.includes("[grid-area:side]"));

  it("puts the list in the wide area, after who's coming and before the messages, and never in the side column", async () => {
    listed(LIST);
    hostReads.event_messages_received = { data: [{ id: "m1", body: "Hi", sent_at: UPCOMING }], error: null };
    hosts = { maker: { id: "u2", person: { ...PERSON } }, makerShown: true, coHosts: [] };
    const elements = await render();
    const inWide = flatten(wide(elements)).map((e) => e.type).filter((type) => [AttendeeStrip, WhatsNeeded, HostMessages].includes(type as never));
    expect(inWide).toEqual([AttendeeStrip, WhatsNeeded, HostMessages]);
    expect(flatten(side(elements)).map((e) => e.type)).not.toContain(WhatsNeeded);
    expect(areasOf(elements)).toBe('"details answer answer" "replies replies side"');
  });

  it("asks for the list of the date the page shows, by its series and its series day", async () => {
    listed(LIST);
    const elements = await render("x1");
    expect(rpcCalls).toContainEqual({ fn: "event_items_list", args: { _event_id: "s1", _date: SUNDAY_DAY } });
    expect(elements.find((e) => e.type === WhatsNeeded)?.props).toMatchObject({ list: LIST, eventId: "s1", date: SUNDAY_DAY });
  });

  it("shows the list on an event that asks for no RSVPs, in an area of its own", async () => {
    listed(LIST);
    events.e1 = { ...EVENT, is_rsvp_enabled: false };
    const elements = await render();
    const types = elements.map((e) => e.type);
    expect(types).toContain(WhatsNeeded);
    expect(types).not.toContain(AttendeeStrip);
    expect(areasOf(elements)).toBe('"details answer answer" "replies replies replies"');
  });

  it("shows a member no section for a list with no items that they can't add to, and no area for it", async () => {
    listed({ ...LIST, items: [] });
    events.e1 = { ...EVENT, is_rsvp_enabled: false };
    const elements = await render();
    expect(elements.map((e) => e.type)).not.toContain(WhatsNeeded);
    expect(areasOf(elements)).toBe('"details answer answer"');
    listed(null);
    expect((await render()).map((e) => e.type)).not.toContain(WhatsNeeded);
  });

  it("shows an empty list to someone who can add to it", async () => {
    listed({ ...LIST, items: [], members_add_items: true });
    expect((await render()).map((e) => e.type)).toContain(WhatsNeeded);
    listed({ ...LIST, items: [], is_host: true });
    expect((await render()).map((e) => e.type)).toContain(WhatsNeeded);
  });

  it("says the list couldn't be loaded rather than showing none, and keeps the rest of the page", async () => {
    hostReads.event_items_list = { data: null, error: FAILED };
    const elements = await render();
    expect(elements.find((e) => e.type === WhatsNeeded)?.props).toMatchObject({ list: "failed" });
    expect(elements.map((e) => e.type)).toEqual(expect.arrayContaining([EventAnswer, AttendeeStrip]));
  });

  it("names the date as the page does, for the question about which dates", async () => {
    listed(LIST);
    const props = (await render()).find((e) => e.type === WhatsNeeded)?.props as { dateLabel: string };
    expect(props.dateLabel).toBe(
      new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" }).format(new Date(UPCOMING)),
    );
  });
});

describe("EventDetailPage of a cancelled event", () => {
  const DAY = 86400000;
  const ago = new Date(Date.now() - DAY).toISOString();
  const WHOLE = { event_cancelled_at: ago, event_cancel_shown_until: new Date(Date.now() + 27 * DAY).toISOString() };
  const MEETING = { meeting_url: "https://example.com/room", meeting_lead_minutes: 15 };
  const row = (over: Partial<CancelledEventRow>): CancelledEventRow => ({
    event_id: "s1", occurrence_date: SUNDAY_DAY, group_id: "g1", title: "Supper", starts_at: SUNDAY, is_every_date: false, ...over,
  });
  const cancelled = { is_cancelled: true, date_cancelled_at: ago };
  const placeholder = { ...EDITED, ...cancelled, start_time: SUNDAY, cancel_placeholder: true };
  type Block = { subject: object; canRestore: boolean; isRemoved: boolean; deleting: { occurrenceISO: string | null; cancelledRowId: string | null } | null };
  const blockOf = (elements: ReactElement[]) => elements.find((e) => e.type === CancelledEvent)?.props as Block | undefined;
  const editOf = (elements: ReactElement[]) => (elements.find((e) => e.type === PageHeader)?.props as { actions: ReactNode }).actions;

  it("keeps who's coming and the subscribe button, and drops the answer, Join, Add to calendar and Edit", async () => {
    events.e1 = { ...EVENT, ...MEETING, event_cancelled_at: ago };
    access = { canManage: true, canDelete: true };
    const elements = await render();
    const types = elements.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining([CancelledEvent, AttendeeStrip, SubscribeToEventButton]));
    for (const gone of [EventAnswer, JoinMeetingBlock, AddToCalendarButton]) expect(types).not.toContain(gone);
    expect(editOf(elements)).toBeFalsy();
  });

  it("keeps the button and the messages, for a whole event and for one date", async () => {
    const MESSAGE_ROW = { id: "m1", body: "Hi", sent_at: UPCOMING };
    const messageButton = (elements: ReactElement[]) => hostActions(elements)[0];
    const types = (elements: ReactElement[]) => elements.map((e) => e.type);
    events.e1 = { ...EVENT, event_cancelled_at: ago };
    edited = { data: [placeholder], error: null };
    hostReads.event_messages_received = { data: [MESSAGE_ROW], error: null };
    for (const read of [await render(), await render("s1", SUNDAY)]) {
      expect(messageButton(read)).toBeFalsy();
      expect(types(read)).toEqual(expect.arrayContaining([CancelledEvent, HostMessages]));
    }
    access = { canManage: true, canDelete: false };
    hostReads.event_messages_sent = { data: [MESSAGE_ROW], error: null };
    const [whole, date] = [await render(), await render("s1", SUNDAY)];
    expect(messageButton(whole)).toMatchObject({ type: SendMessage, props: { eventId: "e1" } });
    expect(messageButton(date)).toMatchObject({ type: SendMessage, props: { eventId: "s1", date: SUNDAY_DAY } });
    for (const read of [whole, date]) expect(types(read)).toEqual(expect.arrayContaining([CancelledEvent, HostMessages]));
    expect(rpcCalls).toContainEqual({ fn: "event_messages_sent", args: { _event_id: "s1", _date: SUNDAY_DAY } });
  });

  it("keeps the button on a repeating event whose first date is cancelled", async () => {
    access = { canManage: true, canDelete: false };
    edited = { data: [{ ...placeholder, series_occurrence_date: SERIES.start_time, start_time: SERIES.start_time }], error: null };
    expect(hostActions(await render("s1"))[0]).toMatchObject({ type: SendMessage });
  });

  it("shows a member the removal alone, and a host what the database still lets them restore", async () => {
    events.e1 = { ...EVENT, event_cancelled_at: ago };
    expect(blockOf(await render())).toMatchObject({ subject: { eventId: "e1", target: "event" }, canRestore: false, deleting: null, isRemoved: false });
    access = { canManage: true, canDelete: false };
    restorable = [row({ event_id: "e1", occurrence_date: null })];
    expect(blockOf(await render())).toMatchObject({ canRestore: true, deleting: null });
    restorable = [];
    expect(blockOf(await render())?.canRestore).toBe(false);
    restorable = null;
    expect(blockOf(await render())?.canRestore).toBe(true);
  });

  it("opens one cancelled date by its series, on its own day", async () => {
    events.x1 = placeholder;
    edited = { data: [placeholder], error: null };
    await expect(render("x1")).rejects.toThrow(`redirect /g/g1/calendar/s1?occurrence=${encodeURIComponent(SUNDAY)}`);
    access = { canManage: true, canDelete: true };
    restorable = [row({})];
    expect(blockOf(await render("s1", SUNDAY))).toMatchObject({
      subject: { eventId: "s1", date: SUNDAY_DAY, target: "date" },
      canRestore: true,
      deleting: { occurrenceISO: SUNDAY, cancelledRowId: "x1" },
    });
    expect(blockOf(await render("s1", new Date(Date.parse(SUNDAY) + 7 * DAY).toISOString()))).toBeUndefined();
  });

  it("keeps an edited date on its own page", async () => {
    events.x1 = { ...EDITED, ...cancelled };
    expect(blockOf(await render("x1"))?.subject).toEqual({ eventId: "s1", date: SUNDAY_DAY, target: "date" });
    events.x1 = { ...EDITED, ...cancelled, ...WHOLE };
    restorable = [row({ is_every_date: true, occurrence_date: "2031-01-01" })];
    expect(blockOf(await render("x1"))).toMatchObject({ subject: { target: "series" }, canRestore: true });
  });

  it("says a date after the four weeks is cancelled too", async () => {
    events.s1 = { ...SERIES, ...WHOLE };
    expect(blockOf(await render("s1", addRecurrenceInterval(SUNDAY, "weekly", 10, "America/New_York")))).toMatchObject({ subject: { target: "series" } });
  });

  it("leaves a date that started before the cancel as it was, without Edit or every date", async () => {
    const start = new Date(Date.now() - 2 * 3600000).toISOString();
    events.s1 = { ...SERIES, start_time: start, end_time: new Date(Date.now() + 3600000).toISOString(), ...WHOLE, event_cancelled_at: new Date(Date.now() - 3600000).toISOString() };
    access = { canManage: true, canDelete: true };
    const elements = await render("s1", start);
    expect(blockOf(elements)).toBeUndefined();
    expect(elements.find((e) => e.type === EventAnswer)?.props).toMatchObject({ everyDate: null });
    expect(editOf(elements)).toBeFalsy();
    await expect(render("s1")).rejects.toThrow("redirect /g/g1/calendar/s1?occurrence=");
  });

  it("opens the next date from a link that names none, once a first date that was cancelled too has passed", async () => {
    const first = new Date(Date.now() - 2 * DAY).toISOString();
    events.s1 = { ...SERIES, start_time: first, ...WHOLE, event_cancelled_at: new Date(Date.now() - 3 * DAY).toISOString() };
    const next = addRecurrenceInterval(first, "weekly", 1, "America/New_York");
    await expect(render("s1")).rejects.toThrow(`redirect /g/g1/calendar/s1?occurrence=${encodeURIComponent(next)}`);
  });

  it("goes by the date's own start, not the time in a link made before the event moved", async () => {
    // Cancelled an hour before it starts, and the link is from when it started two hours before that.
    const day = dayKey(new Date(Date.now() - 2 * DAY).toISOString(), "America/New_York");
    const noon = Date.parse(`${day}T17:00:00.000Z`);
    events.s1 = { ...SERIES, start_time: new Date(noon).toISOString(), ...WHOLE, event_cancelled_at: new Date(noon - 3600000).toISOString() };
    expect(blockOf(await render("s1", new Date(noon - 3 * 3600000).toISOString()))).toMatchObject({ subject: { target: "series" } });
  });

  it("tells someone who removed it, by the event or by the date", async () => {
    events.x1 = { ...EDITED, ...cancelled };
    removals = [{ event_id: "s1", occurrence_date: SUNDAY_DAY }];
    expect(blockOf(await render("x1"))?.isRemoved).toBe(true);
    removals = [{ event_id: "s1", occurrence_date: "2031-01-01" }];
    expect(blockOf(await render("x1"))?.isRemoved).toBe(false);
  });

  it("does not find a deleted date, by its own link or its series'", async () => {
    events.x1 = { ...EDITED, is_cancelled: true };
    edited = { data: [events.x1], error: null };
    await expect(render("x1")).rejects.toThrow("not found");
    await expect(render("s1", SUNDAY)).rejects.toThrow("not found");
  });
});

describe("EventDetailPage attendee list to download and print", () => {
  const FIRST_DAY = dayKey(SERIES.start_time, "America/New_York");
  const actionOf = async (id = "e1", occurrence?: string) => hostActions(await render(id, occurrence))[1];

  beforeEach(() => {
    access = { canManage: true, canDelete: false };
  });

  it("gives a host the actions after Send a message, for the date the page shows", async () => {
    expect(await actionOf()).toMatchObject({ type: AttendeeListActions, props: { groupId: "g1", eventId: "e1", date: dayKey(UPCOMING, "America/New_York") } });
    expect((await actionOf("s1"))?.props).toMatchObject({ eventId: "s1", date: FIRST_DAY });
    expect((await actionOf("s1", SUNDAY))?.props).toMatchObject({ eventId: "s1", date: SUNDAY_DAY });
    expect((await actionOf("x1"))?.props).toMatchObject({ eventId: "x1", date: SUNDAY_DAY });
  });

  it("gives a member who is not a host none", async () => {
    access = { canManage: false, canDelete: false };
    expect(await actionOf()).toBeUndefined();
  });

  it("has none when the replies can't be read, though Send a message stays", async () => {
    rsvps = { data: null, error: FAILED };
    const types = await renderedTypes();
    expect(types).toContain(SendMessage);
    expect(types).not.toContain(AttendeeListActions);
  });

  it("has none on an event that takes no RSVPs, or one whose first date is deleted", async () => {
    events.e1 = { ...EVENT, is_rsvp_enabled: false };
    expect(await renderedTypes()).not.toContain(AttendeeListActions);
    edited = { data: [{ id: "x1", series_occurrence_date: SERIES.start_time, is_cancelled: true }], error: null };
    expect(await actionOf("s1")).toBeUndefined();
  });

  it("stays on a date that has ended", async () => {
    events.e1 = { ...EVENT, start_time: new Date(Date.now() - 86400000).toISOString() };
    expect((await actionOf())?.type).toBe(AttendeeListActions);
  });

  // The page and the lists read the same answers here, each its own way.
  it.each([
    ["an event with one date", "e1", "e1", dayKey(UPCOMING, "America/New_York")],
    ["one date of a repeating event", "s1", "s1", FIRST_DAY],
    ["a date edited on its own", "x1", "s1", SUNDAY_DAY],
  ])("holds the people the page shows under each answer, for %s", async (_what, id, root, day) => {
    const { readAttendeeList } = await import("@/lib/events/attendeeList/read");
    const who = (name: string, family_id: string | null = null) => ({ ...PERSON, id: name, first_name: name, last_name: name, family_id });
    const said = (user_id: string, status: string, waiting_order: number | null = null) => ({
      event_id: root, user_id, status, occurrence_date: day, waiting_order, from_series: false,
    });
    people = { data: ["ann", "bob", "cat", "dan", "eve", "fay", "gus"].map((n) => who(n, "bob dan".includes(n) ? "f1" : null)), error: null };
    profiles = { data: [{ ...who("left", "f2"), is_unlisted: false }], error: null };
    household = { data: ["u1", "gus"], error: null };
    hostReads.my_household_every_date = { data: [{ event_id: "s1", profile_id: "gus", first_name: "gus", status: "yes" }], error: null };
    hostReads.event_items_list = { data: { items: [], signups: [] }, error: null };
    rsvps = {
      data: [said("ann", "yes"), said("bob", "yes"), said("cat", "maybe"), said("dan", "yes"), said("eve", "yes", 3), said("left", "no"), said("ghost", "yes")],
      error: null,
    };
    const strip = (await render(id)).find((e) => e.type === AttendeeStrip)?.props as {
      lists: AttendeeLists;
      waiting: { size: number; entries: { people: { id: string }[] }[] };
    };
    const made = await readAttendeeList({ orgId: "o1", event: events[id] as never, date: day, viewerId: "u1" });
    if (made === "gone" || made === "failed") throw new Error(made);
    const inFile = (list: string) => made.listing.entries.filter((e) => e.list === list).flatMap((e) => e.people.map((p) => p.id)).sort();
    for (const [list, { count, people: named }] of Object.entries(strip.lists)) {
      expect([list, inFile(list)]).toEqual([list, named.map((p) => p.id).sort()]);
      expect(made.read.lists[list as keyof AttendeeLists].count).toBe(count);
    }
    expect(inFile("waiting")).toEqual(strip.waiting.entries.flatMap((e) => e.people.map((p) => p.id)));
    expect(made.read.waiting.size).toBe(strip.waiting.size);
    // Someone the nightly fill has not reached is Going by their answer for every date.
    expect(inFile("going").includes("gus")).toBe(id !== "e1");
  });
});

describe("the cover photo", () => {
  const WIDE = { cover_photo_url: "w.jpg", cover_photo_shape: "wide", cover_photo_description: "A field" };
  const CARD = { cover_photo_url: "c.jpg", cover_photo_shape: "card", cover_photo_description: null };
  const classOf = (e?: ReactElement) => (e?.props as { className?: string } | undefined)?.className ?? "";
  const cells = (elements: ReactElement[]) => elements.filter((e) => classOf(e).includes("[grid-area:"));
  const photoOf = (elements: ReactElement[]) => elements.find((e) => e.type === CoverPhoto);
  const gridOf = (elements: ReactElement[]) =>
    (elements.find((e) => "--areas-three" in ((e.props as { style?: object }).style ?? {}))!.props as { style: Record<string, string> }).style;

  it("puts a Wide photo first, in the left column with the answer beside it", async () => {
    events.e1 = { ...EVENT, ...WIDE };
    const elements = await render();
    expect(photoOf(elements)!.props).toMatchObject({ title: "Supper", cover: { src: "signed:w.jpg", shape: "wide", description: "A field" } });
    expect(cells(elements)[0]).toBe(photoOf(elements));
    expect(classOf(photoOf(elements))).toContain("md:[grid-area:photo]");
    expect(gridOf(elements)["--areas-three"]).toMatch(/^"photo answer answer" "details answer answer"/);
  });

  it("puts a Card at the left of the details, first on a phone, with no row of its own", async () => {
    events.e1 = { ...EVENT, ...CARD };
    const elements = await render();
    const [details] = cells(elements);
    expect(classOf(details)).toMatch(/flex-col.*\[grid-area:details\].*@3xl:flex-row/);
    const children = (details.props as { children: ReactElement[] }).children;
    expect(children[0]).toBe(photoOf(elements));
    expect(classOf(photoOf(elements))).toBe("shrink-0 @3xl:w-56");
    expect(gridOf(elements)["--areas-three"]).not.toContain("photo");
  });

  it("leaves the page as it is without one", async () => {
    const elements = await render();
    expect(photoOf(elements)).toBeUndefined();
    expect(classOf(cells(elements)[0])).toBe("min-w-0 md:[grid-area:details]");
    expect(gridOf(elements)["--areas-three"]).not.toContain("photo");
  });

  it("shows the event's photo on every date, one saved on its own too", async () => {
    events.s1 = { ...SERIES, ...WIDE };
    expect(photoOf(await render("s1", SUNDAY))!.props).toMatchObject({ cover: { src: "signed:w.jpg" } });
    expect(photoOf(await render("x1"))!.props).toMatchObject({ cover: { src: "signed:w.jpg" } });
  });

  it("shows it on a cancelled event, which has no way to Edit", async () => {
    access = { canManage: true, canDelete: true };
    events.e1 = { ...EVENT, ...WIDE, is_cancelled: false, event_cancelled_at: new Date().toISOString() };
    const elements = await render();
    expect(photoOf(elements)).toBeDefined();
    expect((elements.find((e) => e.type === PageHeader)!.props as { actions: unknown }).actions).toBeFalsy();
  });
});

describe("Make a copy", () => {
  const flatText = (node: ReactNode): string =>
    Array.isArray(node)
      ? node.map(flatText).join("")
      : typeof node === "string"
        ? node
        : node && typeof node === "object" && "props" in node
          ? flatText((node as ReactElement<{ children?: ReactNode }>).props.children)
          : "";
  /** The buttons in the page's header, each with where it goes. */
  const actions = (elements: ReactElement[]) => {
    const header = elements.find((e) => e.type === PageHeader)!.props as { actions?: ReactNode };
    return flatten(header.actions)
      .map((e) => e as ReactElement<{ render?: ReactElement<{ href: string }>; children?: ReactNode }>)
      .filter((e) => e.props.render)
      .map((e) => [flatText(e.props.children), e.props.render!.props.href]);
  };
  const manager = () => {
    permissions = ["calendar"];
    access = { canManage: true, canDelete: true };
  };
  const COPY = ["Make a copy", "/g/g1/calendar/new?copy=e1"];

  it("comes after Edit event for a person who can add events", async () => {
    manager();
    expect(actions(await render())).toEqual([["Edit event", "/g/g1/calendar/e1/edit"], COPY]);
  });

  it("isn't there for a co-host who can't add events, or a member", async () => {
    access = { canManage: true, canDelete: false };
    expect(actions(await render()).map(([name]) => name)).toEqual(["Edit event"]);
    access = { canManage: false, canDelete: false };
    expect(actions(await render())).toEqual([]);
  });

  it("stays on a past event, and stands alone on a cancelled one", async () => {
    manager();
    events.e1 = { ...EVENT, start_time: "2020-01-01T15:00:00.000Z" };
    expect(actions(await render())).toContainEqual(COPY);
    events.e1 = { ...EVENT, event_cancelled_at: "2026-01-01T00:00:00.000Z" };
    expect(actions(await render())).toEqual([COPY]);
  });

  it("names the date shown of a repeating event, and a saved date's own page", async () => {
    manager();
    const copyOf = async (...args: Parameters<typeof render>) => actions(await render(...args)).at(-1)![1];
    expect(await copyOf("s1", SUNDAY)).toBe(`/g/g1/calendar/new?copy=s1&occurrence=${encodeURIComponent(SUNDAY)}`);
    expect(await copyOf("s1")).toBe(`/g/g1/calendar/new?copy=s1&occurrence=${encodeURIComponent(SERIES.start_time)}`);
    expect(await copyOf("x1")).toBe("/g/g1/calendar/new?copy=x1");
  });

  it("isn't there when the page shows a deleted first date, and is on a later one", async () => {
    manager();
    edited = {
      data: [{ ...EVENT, id: "x0", series_id: "s1", start_time: SERIES.start_time, series_occurrence_date: SERIES.start_time, is_cancelled: true }],
      error: null,
    };
    expect(actions(await render("s1")).map(([name]) => name)).not.toContain("Make a copy");
    expect(actions(await render("s1", SUNDAY)).map(([name]) => name)).toContain("Make a copy");
  });
});
