import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { hasEq, orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";
import { hiddenPerson } from "@/lib/people/testPeople";
import { encryptBody, type PrayerKeys } from "@/lib/prayer/crypto";
import { testKeys } from "@/lib/prayer/testKeys";
import { EVENTS_LOOKBACK_MS } from "./groupHome";
import { loadGroupHomeReads } from "./groupHomeReads";

vi.mock("@/lib/log", () => ({ logError: vi.fn(), stepOf: (what: string) => what }));
let keys: PrayerKeys | null = null;
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => keys }));

describe("loadGroupHomeReads", () => {
  it("reads the whole roster and every upcoming serving date past one page, each page for the caller's org", async () => {
    const fake = pagedTestClient({
      tables: {
        group_members: rowsOf(1001, (i) => ({ profile_id: `p${i}`, joined_at: "2026-01-01T00:00:00Z" })),
        serving_signups: rowsOf(1001, (i) => ({ team_id: "team", service_date: `date-${i}`, serving_signup_attendees: [] })),
      },
    });

    const reads = await loadGroupHomeReads(fake.client as unknown as SupabaseClient<Database>, {
      orgId: "org",
      groupId: "group",
      isLeader: false,
      userId: "me",
      timeZone: "America/New_York",
      now: new Date("2026-06-01T12:00:00Z"),
      hiddenPeople: [],
    });

    expect(reads.roster).toHaveLength(1001);
    expect(reads.roster?.at(-1)?.profile_id).toBe("p1000");
    expect(reads.signups).toHaveLength(1001);
    expect(reads.signups?.at(-1)?.service_date).toBe("date-1000");
    const pages = [...fake.readsOf("group_members"), ...fake.readsOf("serving_signups")];
    expect(pages).toHaveLength(6);
    for (const page of pages) expect(hasEq(page, "org_id", "org")).toBe(true);
    for (const page of fake.readsOf("group_members")) expect(orderOf(page)).toEqual(["profile_id"]);
    for (const page of fake.readsOf("serving_signups")) expect(orderOf(page)).toEqual(["service_date", "id"]);
  });

  it("reads a date moved into the past by the day it stood on", async () => {
    const fake = pagedTestClient({ tables: {} });
    await loadGroupHomeReads(fake.client as unknown as SupabaseClient<Database>, {
      orgId: "org",
      groupId: "group",
      isLeader: false,
      userId: "me",
      timeZone: "America/New_York",
      now: new Date("2026-06-01T12:00:00Z"),
      hiddenPeople: [],
    });
    const [read] = fake.readsOf("events");
    const filter = read.calls.find(([method]) => method === "or")?.[1] as string;
    expect(filter.split(",").at(-1)).toBe(`series_occurrence_date.gte.${new Date(Date.parse("2026-06-01T12:00:00Z") - EVENTS_LOOKBACK_MS).toISOString()}`);
  });

  const homeEvents = async (tables: Parameters<typeof pagedTestClient>[0] = {}) => {
    const fake = pagedTestClient(tables);
    const { events } = await loadGroupHomeReads(fake.client as unknown as SupabaseClient<Database>, {
      orgId: "org",
      groupId: "group",
      isLeader: false,
      userId: "me",
      timeZone: "America/New_York",
      now: new Date("2026-06-01T12:00:00Z"),
      hiddenPeople: [],
    });
    return { events, eventReads: fake.readsOf("events") };
  };
  const dates = [
    { id: "live", series_id: null },
    { id: "d1", series_id: "live" },
    { id: "d2", series_id: "ended" },
    { id: "d3", series_id: "ended" },
  ];
  const byId = (series: unknown[] | { error: { code: string; message: string } }) => ({
    tables: { events: (calls: [string, ...unknown[]][]) => (calls.some(([method]) => method === "in") ? series : dates) },
  });

  it("reads the series of a date moved past its end, for the caller's org and group", async () => {
    const ended = { id: "ended", series_id: null };
    const { events, eventReads } = await homeEvents(byId([ended]));
    expect(events).toEqual([...dates, ended]);
    expect(eventReads).toHaveLength(2);
    expect(eventReads[1].calls).toContainEqual(["in", "id", ["ended"]]);
    expect(hasEq(eventReads[1], "org_id", "org") && hasEq(eventReads[1], "group_id", "group")).toBe(true);
  });

  it("fails the events with the read of their series", async () => {
    expect((await homeEvents(byId({ error: { code: "57014", message: "timeout" } }))).events).toBeNull();
  });

  it("names a hidden person on their open and answered prayer requests, and hands them on for who joined", async () => {
    const serverKeys = testKeys();
    keys = serverKeys;
    const wall = (answered: boolean) => ({
      id: answered ? "answered" : "open",
      org_id: "org",
      group_id: "group",
      body: null,
      body_ciphertext: encryptBody(serverKeys, "org", answered ? "answered" : "open", "Pray with me."),
      is_anonymous: false,
      is_answered: answered,
      created_at: "2026-05-31T12:00:00Z",
      updated_at: "2026-05-31T12:00:00Z",
      mine: false,
      i_am_praying: false,
      first_name: null,
      last_name: null,
      hidden_author_id: "hana",
    });
    const fake = pagedTestClient({
      tables: { prayer_wall: (calls) => [wall(calls.some(([m, c, v]) => m === "eq" && c === "is_answered" && v === true))] },
    });
    const reads = await loadGroupHomeReads(fake.client as unknown as SupabaseClient<Database>, {
      orgId: "org",
      groupId: "group",
      isLeader: false,
      userId: "me",
      timeZone: "America/New_York",
      now: new Date("2026-06-01T12:00:00Z"),
      hiddenPeople: [hiddenPerson("hana")],
    });
    keys = null;
    expect(reads.hiddenPeople).toEqual([hiddenPerson("hana")]);
    for (const rows of [reads.openPrayers, reads.answeredPrayers]) {
      expect(rows).toEqual([expect.objectContaining({ first_name: "Hana", last_name: "Hidden" })]);
    }
  });
});
