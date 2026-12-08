import { logError } from "@/log";
import type { LessonDraft } from "@/shared/lessonDraft";

import { ReadError } from "./backend";
import {
  addLesson,
  addSeries,
  deleteLesson,
  deleteSeries,
  readLessonForm,
  readManagedSeries,
  readSeriesForEdit,
  saveLesson,
  saveSeries,
} from "./lessonWrites";
import { failed, has, ok, recordingClient } from "./recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const DRAFT: LessonDraft = {
  series_id: "none",
  title: "  Salt and Light ",
  video_url: " https://youtu.be/abc ",
  lecture_date: "",
  description: "  ",
  summary: "What we covered.",
};
const COLUMNS = {
  series_id: null,
  title: "Salt and Light",
  video_url: "https://youtu.be/abc",
  lecture_date: null,
  description: null,
  summary: "What we covered.",
};

beforeEach(() => jest.mocked(logError).mockClear());

describe("readLessonForm", () => {
  it("reads the group's series newest first and the lesson with who added it", async () => {
    const { client, statements } = recordingClient((s) =>
      s.table === "lecture_series" ? ok([{ id: "s1", name: "Romans", teacher: null }]) : ok({ id: "l1", created_by: "u2" }),
    );
    await expect(readLessonForm(client, viewer, "g1", "l1")).resolves.toEqual({
      series: [{ id: "s1", name: "Romans", teacher: null }],
      lesson: { id: "l1", created_by: "u2" },
    });
    const series = statements.find((s) => s.table === "lecture_series")!;
    expect(series.columns).toBe("id, name, teacher");
    expect(has(series, "eq", "org_id", "o1")).toBe(true);
    expect(has(series, "order", "created_at", { ascending: false })).toBe(true);
    const lesson = statements.find((s) => s.table === "lectures")!;
    expect(lesson.columns).toContain("created_by");
    expect(has(lesson, "eq", "id", "l1")).toBe(true);
    expect(has(lesson, "eq", "group_id", "g1")).toBe(true);
  });

  it("reads no lesson when adding", async () => {
    const { client, statements } = recordingClient(() => ok([]));
    await expect(readLessonForm(client, viewer, "g1", null)).resolves.toEqual({ series: [], lesson: null });
    expect(statements.map((s) => s.table)).toEqual(["lecture_series"]);
  });

  it.each(["lecture_series", "lectures"])("throws a logged read error when %s fails", async (table) => {
    const { client } = recordingClient((s) => (s.table === table ? failed() : ok(s.table === "lectures" ? null : [])));
    await expect(readLessonForm(client, viewer, "g1", "l1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("addLesson", () => {
  it("inserts the web form's columns with the group and the signed-in member as its creator", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(addLesson(client, viewer, "g1", DRAFT)).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({ table: "lectures", op: "insert" });
    expect(statements[0].values).toEqual({ ...COLUMNS, group_id: "g1", created_by: "u1" });
  });

  it("refuses with copy when the insert fails", async () => {
    const { client } = recordingClient(() => failed("42501"));
    await expect(addLesson(client, viewer, "g1", DRAFT)).resolves.toEqual({ ok: false, message: "Couldn't add the lesson. Try again." });
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

describe.each([
  ["saveLesson", (c: Parameters<typeof saveLesson>[0]) => saveLesson(c, viewer, "g1", "l1", DRAFT), "lectures", "update", "save the lesson"],
  ["deleteLesson", (c: Parameters<typeof deleteLesson>[0]) => deleteLesson(c, viewer, "g1", "l1"), "lectures", "delete", "delete the lesson"],
  [
    "saveSeries",
    (c: Parameters<typeof saveSeries>[0]) => saveSeries(c, viewer, "g1", "l1", { name: " Romans ", teacher: "" }, true),
    "lecture_series",
    "update",
    "save the series",
  ],
  ["deleteSeries", (c: Parameters<typeof deleteSeries>[0]) => deleteSeries(c, viewer, "g1", "l1"), "lecture_series", "delete", "delete the series"],
] as const)("%s", (_name, write, table, op, action) => {
  it("writes the one row, scoped to the org and the group, and asks for it back", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "l1" }]));
    await expect(write(client)).resolves.toEqual({ ok: true });
    const [statement] = statements;
    expect(statement).toMatchObject({ table, op, columns: "id" });
    expect(has(statement, "eq", "org_id", "o1")).toBe(true);
    expect(has(statement, "eq", "group_id", "g1")).toBe(true);
    expect(has(statement, "eq", "id", "l1")).toBe(true);
  });

  it.each([
    ["an error", failed()],
    ["no row matched", ok([])],
  ])("refuses when %s", async (_why, result) => {
    const { client } = recordingClient(() => result);
    await expect(write(client)).resolves.toEqual({ ok: false, message: `Couldn't ${action}. Try again.` });
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

it("saves a lesson's columns as the web form does", async () => {
  const { client, statements } = recordingClient(() => ok([{ id: "l1" }]));
  await saveLesson(client, viewer, "g1", "l1", DRAFT);
  expect(statements[0].values).toEqual(COLUMNS);
});

it("saves a series' name, teacher and whether it is past", async () => {
  const { client, statements } = recordingClient(() => ok([{ id: "s1" }]));
  await saveSeries(client, viewer, "g1", "s1", { name: " Romans ", teacher: "" }, true);
  expect(statements[0].values).toEqual({ name: "Romans", teacher: null, is_archived: true });
});

describe("addSeries", () => {
  it("inserts the series in the group and returns it for the lesson form to choose", async () => {
    const { client, statements } = recordingClient(() => ok({ id: "s9", name: "Romans", teacher: "Ada" }));
    await expect(addSeries(client, viewer, "g1", { name: " Romans", teacher: " Ada " })).resolves.toEqual({
      ok: true,
      series: { id: "s9", name: "Romans", teacher: "Ada" },
    });
    expect(statements[0]).toMatchObject({ table: "lecture_series", op: "insert", columns: "id, name, teacher" });
    expect(statements[0].values).toEqual({ group_id: "g1", name: "Romans", teacher: "Ada" });
  });

  it("refuses with copy when nothing comes back", async () => {
    const { client } = recordingClient(() => ok(null));
    await expect(addSeries(client, viewer, "g1", { name: "Romans", teacher: "" })).resolves.toEqual({
      ok: false,
      message: "Couldn't add the series. Try again.",
    });
  });
});

describe("readManagedSeries", () => {
  it("reads every series with its count of lessons, newest first", async () => {
    const { client, statements } = recordingClient(() =>
      ok([
        { id: "s1", name: "Romans", teacher: null, is_archived: false, lectures: [{ count: 3 }] },
        { id: "s2", name: "Psalms", teacher: "Ben", is_archived: true, lectures: [] },
      ]),
    );
    await expect(readManagedSeries(client, viewer, "g1")).resolves.toEqual([
      { id: "s1", name: "Romans", teacher: null, is_archived: false, lessonCount: 3 },
      { id: "s2", name: "Psalms", teacher: "Ben", is_archived: true, lessonCount: 0 },
    ]);
    expect(statements[0].columns).toBe("id, name, teacher, is_archived, lectures(count)");
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });

  it("throws a logged read error", async () => {
    const { client } = recordingClient(() => failed());
    await expect(readManagedSeries(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });
});

it("reads one series for its edit form, or null", async () => {
  const { client } = recordingClient(() => ok(null));
  await expect(readSeriesForEdit(client, viewer, "g1", "s1")).resolves.toBeNull();
});
