import type { Lesson, LessonSeries } from "@/data/lessons";

import { lessonPage, library, metaLine, recording, seriesPage } from "./lessonLibrary";

const lesson = (id: string, over: Partial<Lesson> = {}): Lesson => ({
  id,
  title: `Lesson ${id}`,
  description: null,
  video_url: "https://youtu.be/abc123",
  lecture_date: null,
  summary: null,
  series_id: null,
  created_by: null,
  ...over,
});

const series = (id: string, over: Partial<LessonSeries> = {}): LessonSeries => ({
  id,
  name: `Series ${id}`,
  teacher: null,
  is_archived: false,
  ...over,
});

describe("metaLine", () => {
  it("joins the parts that are present and leaves no stray separator", () => {
    expect(metaLine(["Romans", null, "Part 2", undefined, false, "", "Jun 7, 2026"])).toBe("Romans · Part 2 · Jun 7, 2026");
    expect(metaLine([null, false])).toBeNull();
  });
});

describe("library", () => {
  // As the read orders them: newest first, undated last.
  const lessons = [
    lesson("past2", { lecture_date: "2026-06-14", series_id: "old" }),
    lesson("alone", { lecture_date: "2026-06-10", description: "A one-off." }),
    lesson("b", { lecture_date: "2026-06-07", series_id: "now", description: "Second." }),
    lesson("a", { lecture_date: "2026-05-31", series_id: "now" }),
    lesson("undated"),
  ];
  const all = [series("now", { teacher: "Ada Teacher" }), series("empty"), series("old", { is_archived: true, teacher: "Ben Elder" })];

  it("picks the newest lesson of a current series as the most recent, over a newer one elsewhere", () => {
    const { latest } = library(lessons, all);
    expect(latest?.lesson.id).toBe("b");
    expect(latest?.meta).toBe("Series now · Part 2 · Jun 7, 2026");
    expect(latest?.thumbnail).toBe("https://img.youtube.com/vi/abc123/hqdefault.jpg");
  });

  it("falls back to the newest lesson outside a series, and to none", () => {
    expect(library(lessons, [series("old", { is_archived: true })]).latest?.lesson.id).toBe("alone");
    expect(library([lesson("x", { series_id: "old" })], [series("old", { is_archived: true })]).latest).toBeNull();
  });

  it("lists each current series that has lessons, with its teacher, count and numbered parts", () => {
    const { currentSeries } = library(lessons, all);
    expect(currentSeries.map((s) => [s.series.id, s.detail])).toEqual([["now", "Taught by Ada Teacher · 2 lessons"]]);
    expect(currentSeries[0].lessons).toEqual([
      { id: "b", title: "Lesson b", description: "Second.", meta: "Part 2 · Jun 7, 2026" },
      { id: "a", title: "Lesson a", description: null, meta: "Part 1 · May 31, 2026" },
    ]);
  });

  it("says 1 lesson for a series of one, and leaves out a missing teacher", () => {
    expect(library([lesson("a", { series_id: "now" })], [series("now")]).currentSeries[0].detail).toBe("1 lesson");
  });

  it("lists lessons outside a series under Other lessons, undated ones without a line", () => {
    expect(library(lessons, all).standalone).toEqual([
      { id: "alone", title: "Lesson alone", description: "A one-off.", meta: "Jun 10, 2026" },
      { id: "undated", title: "Lesson undated", description: null, meta: null },
    ]);
  });

  it("keeps past series apart, and lists every lesson with its series, part and date under All lessons", () => {
    const page = library(lessons, all);
    expect(page.pastSeries.map((s) => s.id)).toEqual(["old"]);
    expect(page.all.map((l) => [l.id, l.meta])).toEqual([
      ["past2", "Series old · Part 1 · Jun 14, 2026"],
      ["alone", "Jun 10, 2026"],
      ["b", "Series now · Part 2 · Jun 7, 2026"],
      ["a", "Series now · Part 1 · May 31, 2026"],
      ["undated", null],
    ]);
  });
});

describe("recording", () => {
  it("opens a YouTube link as stored, with its picture", () => {
    expect(recording({ video_url: "https://www.youtube.com/watch?v=abc123&t=30s" })).toEqual({
      kind: "youtube",
      url: "https://www.youtube.com/watch?v=abc123&t=30s",
      thumbnail: "https://img.youtube.com/vi/abc123/hqdefault.jpg",
    });
  });

  it("turns a YouTube embed address into its watch page, keeping the start time", () => {
    expect(recording({ video_url: "https://www.youtube.com/embed/abc123?start=90" })).toMatchObject({
      kind: "youtube",
      url: "https://www.youtube.com/watch?v=abc123&t=90s",
    });
  });

  it("opens any other http or https link as a recording", () => {
    expect(recording({ video_url: "http://example.test/recording" })).toEqual({ kind: "link", url: "http://example.test/recording" });
    expect(recording({ video_url: "https://notyoutube.example/watch?v=abc123" }).kind).toBe("link");
  });

  it.each(["javascript:alert(1)", "tel:5551234", "not a link", ""])("has no recording for %p", (video_url) => {
    expect(recording({ video_url })).toEqual({ kind: "none" });
  });
});

describe("lessonPage", () => {
  const inSeries = Array.from({ length: 7 }, (_, i) => ({
    id: `l${i + 1}`,
    title: `Lesson ${i + 1}`,
    lecture_date: `2026-06-0${i + 1}`,
    series_id: "s1",
  }));

  it("gives the part, the long date and the teacher, and up to five other lessons of the series by part", () => {
    const page = lessonPage({
      lesson: lesson("l3", { lecture_date: "2026-06-03", series_id: "s1" }),
      series: { id: "s1", name: "Romans", teacher: "Ada Teacher" },
      inSeries: [...inSeries].reverse(),
    });
    expect(page.meta).toBe("Part 3 · June 3, 2026 · Taught by Ada Teacher");
    expect(page.more.map((l) => [l.id, l.meta])).toEqual([
      ["l1", "Part 1 · Jun 1, 2026"],
      ["l2", "Part 2 · Jun 2, 2026"],
      ["l4", "Part 4 · Jun 4, 2026"],
      ["l5", "Part 5 · Jun 5, 2026"],
      ["l6", "Part 6 · Jun 6, 2026"],
    ]);
  });

  it("has only the date, and nothing more to list, for a lesson whose series is missing", () => {
    const page = lessonPage({ lesson: lesson("l1", { lecture_date: "2026-06-01", series_id: "s1" }), series: null, inSeries: [] });
    expect(page.meta).toBe("June 1, 2026");
    expect(page.more).toEqual([]);
    expect(lessonPage({ lesson: lesson("l1"), series: null, inSeries: [] }).meta).toBeNull();
  });
});

describe("seriesPage", () => {
  const lessons = [
    { id: "a", title: "First", description: null, lecture_date: "2026-05-03", series_id: "s1" },
    { id: "b", title: "Second", description: "More.", lecture_date: "2026-06-07", series_id: "s1" },
  ];

  it("lists a current series newest first with its parts, count and the months it has run", () => {
    const page = seriesPage({ series: series("s1", { teacher: "Ada Teacher" }), lessons, lessonsReference: null });
    expect(page.taughtBy).toBe("Taught by Ada Teacher");
    expect(page.meta).toBe("Current series · 2 lessons · May 2026 – present");
    expect(page.lessons).toEqual([
      { id: "b", title: "Second", description: "More.", meta: "Part 2 · Jun 7, 2026" },
      { id: "a", title: "First", description: null, meta: "Part 1 · May 3, 2026" },
    ]);
  });

  it("gives a past series its first to last month, and an empty one only its count", () => {
    expect(seriesPage({ series: series("s1", { is_archived: true }), lessons, lessonsReference: null }).meta).toBe(
      "Past series · 2 lessons · May 2026 – Jun 2026",
    );
    const empty = seriesPage({ series: series("s1"), lessons: [], lessonsReference: null });
    expect([empty.taughtBy, empty.meta, empty.lessons]).toEqual([null, "Current series · 0 lessons", []]);
  });

  it("drops the count and the months when the lessons couldn't be read", () => {
    const page = seriesPage({ series: series("s1"), lessons: null, lessonsReference: "REF" });
    expect([page.meta, page.lessons]).toEqual(["Current series", null]);
  });
});
