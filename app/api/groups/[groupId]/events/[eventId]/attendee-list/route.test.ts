import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostRead, listed, person } from "@/lib/events/attendeeList/fixtures";
import type { PaperList } from "@/lib/events/attendeeList/paper";

const GROUP = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const DOWN = { data: null, error: { code: "57014" } };
const ok = (data: unknown) => ({ data, error: null });

let user: { id: string } | null;
let answers: Record<string, { data: unknown; error: unknown }[]>;
let event: { data: unknown; error: unknown };
let made: unknown;
let asked: string[];
let filters: Record<string, unknown>;
const readArgs = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    // The last answer stands for every later ask.
    rpc: async (name: string) => {
      asked.push(name);
      return answers[name].length > 1 ? answers[name].shift() : answers[name][0];
    },
    from: () => {
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        maybeSingle: async () => event,
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => user }));
vi.mock("@/lib/events/attendeeList/read", () => ({
  readAttendeeList: async (args: unknown) => {
    readArgs(args);
    asked.push("read");
    if (made instanceof Error) throw made;
    return made;
  },
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

const { logError } = await import("@/lib/log");
const { GET } = await import("./route");

const get = (query = "?date=2026-10-04", eventId = EVENT) =>
  GET(new Request(`https://two42.example/x${query}`), { params: Promise.resolve({ groupId: GROUP, eventId }) });

/** A refusal that names nobody and is kept nowhere. */
async function expectRefused(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("Content-Disposition")).toBeNull();
  expect(await response.text()).not.toMatch(/Zoë|Picnic/);
}

beforeEach(() => {
  user = { id: "viewer" };
  answers = { is_group_member: [ok(true)], app_request_org_id: [ok("o1")], can_manage_event: [ok(true)] };
  event = ok({ id: EVENT, title: "Fall Picnic" });
  const read = hostRead({ group: [person("z", "Zoë", "Smith", "f1")], answers: { z: "yes" }, details: { notes: [{ profile_id: "z", note: "Private note" }], shortAnswers: [], choices: [], foodNeeds: [], totals: [], others: [] } });
  made = { read, ...listed(read, { f1: "Smith Family" }) };
  asked = [];
  filters = {};
  readArgs.mockClear();
  vi.mocked(logError).mockClear();
});

describe("GET attendee-list", () => {
  it("sends a host the file, with its name, its accents' mark and no copy kept", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="attendee-list-fall-picnic-2026-10-04.csv"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe("Name,Household,Answer,Note to the hosts\r\nZoë Smith,Smith Family,Going,Private note");
    expect(readArgs).toHaveBeenCalledWith({ orgId: "o1", event: event.data, date: "2026-10-04", viewerId: "viewer" });
    expect(filters).toEqual({ id: EVENT, group_id: GROUP, org_id: "o1" });
  });

  it("sends the print only what the paper shows", async () => {
    const response = await get("?date=2026-10-04&as=print");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const { list } = (await response.json()) as { list: PaperList };
    expect(list.lists).toEqual([{ heading: "Going · 1", entries: [{ number: null, household: "Smith Family", people: ["Zoë Smith"], lines: [] }] }]);
    expect(list.printed).toMatch(/^Printed \w+ \d+, \d{4}$/);
    expect(JSON.stringify(list)).not.toContain("Private note");
  });

  it("refuses someone signed out before asking anything", async () => {
    user = null;
    await expectRefused(await get(), 401);
    expect(asked).toEqual([]);
  });

  it("refuses someone who is pending, in another church, or has left the group", async () => {
    answers.is_group_member = [ok(false)];
    await expectRefused(await get(), 403);
    expect(asked).toEqual(["is_group_member"]);
  });

  it("refuses a member who is not a host, a church admin included, before reading an answer", async () => {
    answers.can_manage_event = [ok(false)];
    await expectRefused(await get(), 403);
    expect(asked).not.toContain("read");
  });

  it("refuses a host removed while the list was read, whatever the read gave", async () => {
    for (const answer of [made, "failed", "gone"]) {
      made = answer;
      answers.can_manage_event = [ok(true), ok(false)];
      await expectRefused(await get(), 403);
    }
    expect(asked.slice(-2)).toEqual(["read", "can_manage_event"]);
  });

  it("answers 404 for a deleted event, a date that is gone and one that takes no RSVPs", async () => {
    made = "gone";
    await expectRefused(await get(), 404);
    event = ok(null);
    await expectRefused(await get(), 404);
  });

  it.each([["?date=2026-13-01"], ["?date=2026-02-30"], ["?date=today"], [""], ["?date=2026-10-04&as=json"]])("answers 400 for %j", async (query) => {
    await expectRefused(await get(query), 400);
  });

  it("answers 400 for an id that isn't one", async () => {
    await expectRefused(await get("?date=2026-10-04", "e1"), 400);
  });

  it.each([
    ["the membership check", () => (answers.is_group_member = [DOWN])],
    ["the church", () => (answers.app_request_org_id = [DOWN])],
    ["a church that isn't there", () => (answers.app_request_org_id = [ok(null)])],
    ["the event", () => (event = DOWN)],
    ["the host check", () => (answers.can_manage_event = [DOWN])],
    ["the second host check", () => (answers.can_manage_event = [ok(true), DOWN])],
    ["the lists", () => (made = "failed")],
    ["the file", () => (made = new Error("Zoë Smith"))],
  ])("answers 500 and no part of a list when it can't read %s", async (_what, broken) => {
    broken();
    await expectRefused(await get(), 500);
    for (const [what, , context] of vi.mocked(logError).mock.calls) {
      expect(JSON.stringify([what, context])).not.toMatch(/Zoë|Picnic/);
      expect(context?.route).toBe("/api/groups/[groupId]/events/[eventId]/attendee-list");
    }
  });
});
