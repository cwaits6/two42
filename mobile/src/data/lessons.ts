import type { SupabaseClient } from "@supabase/supabase-js";
import type { PartRead } from "@/shared/unreadParts";

import { logError, logWarn } from "@/log";

import { ReadError, unreadParts } from "./backend";
import type { Viewer } from "./types";

// The rows the web's lesson pages read. Tables say "lectures"; the product word is lesson.

export type Lesson = {
  id: string;
  title: string;
  description: string | null;
  video_url: string;
  lecture_date: string | null;
  summary: string | null;
  series_id: string | null;
  /** Whoever added it; they may edit it without the lessons permission. */
  created_by: string | null;
};

export type LessonSeries = {
  id: string;
  name: string;
  teacher: string | null;
  is_archived: boolean;
};

/** Lessons newest first, undated last; series newest first. */
export type LessonLibrary = { lessons: Lesson[]; series: LessonSeries[] };

export type SeriesSibling = { id: string; title: string; lecture_date: string | null; series_id: string | null };

/** `series` is null and `inSeries` empty for a lesson in no series, or when the series couldn't be read. */
export type LessonRead = {
  lesson: Lesson;
  series: Pick<LessonSeries, "id" | "name" | "teacher"> | null;
  inSeries: SeriesSibling[];
} & PartRead;

export type SeriesLesson = {
  id: string;
  title: string;
  description: string | null;
  lecture_date: string | null;
  series_id: string | null;
};

/** `lessons` is null when the series was read and its lessons couldn't be; `lessonsReference` is what that failure was logged under. */
export type SeriesRead = { series: LessonSeries; lessons: SeriesLesson[] | null; lessonsReference: string | null } & PartRead;

const LESSON_COLUMNS = "id, title, description, video_url, lecture_date, summary, series_id, created_by";
const SERIES_COLUMNS = "id, name, teacher, is_archived";

const LIST_ROUTE = "/g/[groupId]/lessons";
const LESSON_ROUTE = "/g/[groupId]/lessons/[id]";
const SERIES_ROUTE = "/g/[groupId]/lessons/series/[id]";

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

export async function readLessons(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<LessonLibrary> {
  const [lessons, series] = await Promise.all([
    client
      .from("lectures")
      .select(LESSON_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      // Undated lessons last, so one never shows as the most recent.
      .order("lecture_date", { ascending: false, nullsFirst: false }),
    client
      .from("lecture_series")
      .select(SERIES_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("created_at", { ascending: false }),
  ]);
  if (lessons.error) fail("Lessons read failed", lessons.error, LIST_ROUTE, "lectures");
  if (series.error) fail("Lesson series read failed", series.error, LIST_ROUTE, "lecture_series");
  return { lessons: (lessons.data ?? []) as Lesson[], series: (series.data ?? []) as LessonSeries[] };
}

export async function readLesson(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
): Promise<LessonRead | null> {
  const { data, error } = await client
    .from("lectures")
    .select(LESSON_COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", id)
    .maybeSingle();
  if (error) fail("Lesson read failed", error, LESSON_ROUTE, "lectures");
  if (!data) return null;
  const lesson = data as Lesson;
  if (!lesson.series_id) return { lesson, series: null, inSeries: [] };

  // A failed series read only drops the series line, the part number and the
  // rest of the series; the lesson itself still shows.
  const [series, inSeries] = await Promise.all([
    client
      .from("lecture_series")
      .select("id, name, teacher")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", lesson.series_id)
      .maybeSingle(),
    client
      .from("lectures")
      .select("id, title, lecture_date, series_id")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("series_id", lesson.series_id),
  ]);
  if (series.error) logWarn("Lesson series read failed", series.error, { route: LESSON_ROUTE, step: "lecture_series" });
  if (inSeries.error) logWarn("Lessons in series read failed", inSeries.error, { route: LESSON_ROUTE, step: "series_lectures" });
  return {
    lesson,
    series: series.error ? null : ((series.data as LessonRead["series"]) ?? null),
    inSeries: inSeries.error ? [] : ((inSeries.data ?? []) as SeriesSibling[]),
    ...unreadParts([series.error, "series"], [inSeries.error, "inSeries"]),
  };
}

export async function readSeries(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
): Promise<SeriesRead | null> {
  const [series, lessons] = await Promise.all([
    client
      .from("lecture_series")
      .select(SERIES_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .maybeSingle(),
    client
      .from("lectures")
      .select("id, title, description, lecture_date, series_id")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("series_id", id),
  ]);
  if (series.error) fail("Series read failed", series.error, SERIES_ROUTE, "lecture_series");
  if (!series.data) return null;
  const found = series.data as LessonSeries;
  if (lessons.error) {
    const lessonsReference = logError("Lessons in series read failed", lessons.error, { route: SERIES_ROUTE, step: "lectures" });
    return { series: found, lessons: null, lessonsReference, ...unreadParts([lessons.error, "lessons", "lessonsReference"]) };
  }
  return { series: found, lessons: (lessons.data ?? []) as SeriesLesson[], lessonsReference: null };
}
