import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";

import { ReadError } from "./backend";
import { readLesson, readLessons, readSeries } from "./lessons";
import type { Viewer } from "./types";

type Result = { data: unknown; error: unknown };

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const ok = (data: unknown): Result => ({ data, error: null });
const failed: Result = { data: null, error: { message: "boom" } };

/** A client that answers each table's queries in turn and records every call made on each query. */
function stubClient(results: Record<string, Result[]>) {
  const queries: unknown[][][] = [];
  const next: Record<string, number> = {};
  const client = {
    from(table: string) {
      const calls: unknown[][] = [["from", table]];
      queries.push(calls);
      const at = (next[table] = (next[table] ?? 0) + 1) - 1;
      const query: Record<string, unknown> = {
        then: (resolve: (r: Result) => void) => resolve(results[table][at]),
      };
      for (const method of ["select", "eq", "order", "maybeSingle"])
        query[method] = (...args: unknown[]) => (calls.push([method, ...args]), query);
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, queries };
}

const lesson = { id: "l1", title: "Salt and Light", series_id: "s1" };

describe("readLessons", () => {
  it("reads the group's lessons newest first with undated ones last, and its series, in the member's church", async () => {
    const { client, queries } = stubClient({ lectures: [ok([lesson])], lecture_series: [ok([{ id: "s1" }])] });
    expect(await readLessons(client, viewer, "g1")).toEqual({ lessons: [lesson], series: [{ id: "s1" }] });
    expect(queries).toEqual([
      [
        ["from", "lectures"],
        ["select", "id, title, description, video_url, lecture_date, summary, series_id, created_by"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["order", "lecture_date", { ascending: false, nullsFirst: false }],
      ],
      [
        ["from", "lecture_series"],
        ["select", "id, name, teacher, is_archived"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["order", "created_at", { ascending: false }],
      ],
    ]);
  });

  it.each([
    ["lessons", { lectures: [failed], lecture_series: [ok([])] }],
    ["series", { lectures: [ok([])], lecture_series: [failed] }],
  ])("fails the page when the %s can't be read", async (_what, results) => {
    await expect(readLessons(stubClient(results).client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    expect(logError).toHaveBeenCalledWith(expect.any(String), failed.error, expect.objectContaining({ route: "/g/[groupId]/lessons" }));
  });
});

describe("readLesson", () => {
  it("reads one lesson of the group with its series and the series' lessons, each in the member's church and group", async () => {
    const series = { id: "s1", name: "Series", teacher: null };
    const siblings = [{ id: "l1" }, { id: "l2" }];
    const { client, queries } = stubClient({ lectures: [ok(lesson), ok(siblings)], lecture_series: [ok(series)] });
    expect(await readLesson(client, viewer, "g1", "l1")).toEqual({ lesson, series, inSeries: siblings });
    expect(queries).toEqual([
      [
        ["from", "lectures"],
        ["select", "id, title, description, video_url, lecture_date, summary, series_id, created_by"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["eq", "id", "l1"],
        ["maybeSingle"],
      ],
      [
        ["from", "lecture_series"],
        ["select", "id, name, teacher"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["eq", "id", "s1"],
        ["maybeSingle"],
      ],
      [
        ["from", "lectures"],
        ["select", "id, title, lecture_date, series_id"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["eq", "series_id", "s1"],
      ],
    ]);
  });

  it("reads nothing more for a lesson in no series", async () => {
    const alone = { ...lesson, series_id: null };
    const { client, queries } = stubClient({ lectures: [ok(alone)] });
    expect(await readLesson(client, viewer, "g1", "l1")).toEqual({ lesson: alone, series: null, inSeries: [] });
    expect(queries).toHaveLength(1);
  });

  it("is null when the group has no such lesson", async () => {
    expect(await readLesson(stubClient({ lectures: [ok(null)] }).client, viewer, "g1", "l1")).toBeNull();
  });

  it("fails when the lesson can't be read", async () => {
    await expect(readLesson(stubClient({ lectures: [failed] }).client, viewer, "g1", "l1")).rejects.toBeInstanceOf(ReadError);
  });

  it("still shows the lesson when its series can't be read", async () => {
    const { client } = stubClient({ lectures: [ok(lesson), failed], lecture_series: [failed] });
    expect(await readLesson(client, viewer, "g1", "l1")).toEqual({ lesson, series: null, inSeries: [], unreadParts: ["series", "inSeries"] });
    expect(logWarn).toHaveBeenCalledTimes(2);
  });
});

describe("readSeries", () => {
  const series = { id: "s1", name: "Series", teacher: null, is_archived: false };

  it("reads one series of the group and its lessons, each in the member's church and group", async () => {
    const { client, queries } = stubClient({ lecture_series: [ok(series)], lectures: [ok([lesson])] });
    expect(await readSeries(client, viewer, "g1", "s1")).toEqual({ series, lessons: [lesson], lessonsReference: null });
    expect(queries).toEqual([
      [
        ["from", "lecture_series"],
        ["select", "id, name, teacher, is_archived"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["eq", "id", "s1"],
        ["maybeSingle"],
      ],
      [
        ["from", "lectures"],
        ["select", "id, title, description, lecture_date, series_id"],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["eq", "series_id", "s1"],
      ],
    ]);
  });

  it("is null when the group has no such series", async () => {
    expect(await readSeries(stubClient({ lecture_series: [ok(null)], lectures: [ok([])] }).client, viewer, "g1", "s1")).toBeNull();
  });

  it("fails when the series can't be read", async () => {
    const { client } = stubClient({ lecture_series: [failed], lectures: [ok([])] });
    await expect(readSeries(client, viewer, "g1", "s1")).rejects.toBeInstanceOf(ReadError);
  });

  it("keeps the series, with the reference to show, when only its lessons can't be read", async () => {
    const { client } = stubClient({ lecture_series: [ok(series)], lectures: [failed] });
    expect(await readSeries(client, viewer, "g1", "s1")).toEqual({ series, lessons: null, lessonsReference: "TESTREF1", unreadParts: ["lessons", "lessonsReference"] });
  });
});
