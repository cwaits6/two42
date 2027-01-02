import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { lessonColumns, seriesColumns, type LessonDraft, type SeriesDraft, type SeriesOption } from "@/shared/lessonDraft";

import { ReadError, type WriteResult } from "./backend";
import type { LessonSeries } from "./lessons";
import type { Viewer } from "./types";

/** A lesson as the edit form reads it. */
export type EditableLesson = {
  id: string;
  series_id: string | null;
  title: string;
  video_url: string;
  lecture_date: string | null;
  description: string | null;
  summary: string | null;
  created_by: string | null;
};

/** The series to choose from, newest first, and the lesson being edited; `lesson` is null when adding, or when the group has no such lesson. */
export type LessonFormRead = { series: SeriesOption[]; lesson: EditableLesson | null };

/** A row of the Series page. */
export type ManagedSeries = LessonSeries & { lessonCount: number };

export type SeriesAdded = { ok: true; series: SeriesOption } | { ok: false; message: string };

export type LessonWritesBackend = {
  /** The lesson form's series list, and the lesson when `id` is given. */
  lessonForm(viewer: Viewer, groupId: string, id: string | null): Promise<LessonFormRead>;
  addLesson(viewer: Viewer, groupId: string, draft: LessonDraft): Promise<WriteResult>;
  saveLesson(viewer: Viewer, groupId: string, id: string, draft: LessonDraft): Promise<WriteResult>;
  deleteLesson(viewer: Viewer, groupId: string, id: string): Promise<WriteResult>;
  /** Every series in the group with its number of lessons, newest first, for whoever manages lessons. */
  manageSeries(viewer: Viewer, groupId: string): Promise<ManagedSeries[]>;
  /** One series for its edit form; null when the group has no such series. */
  seriesForEdit(viewer: Viewer, groupId: string, id: string): Promise<LessonSeries | null>;
  addSeries(viewer: Viewer, groupId: string, draft: SeriesDraft): Promise<SeriesAdded>;
  saveSeries(viewer: Viewer, groupId: string, id: string, draft: SeriesDraft, isPast: boolean): Promise<WriteResult>;
  deleteSeries(viewer: Viewer, groupId: string, id: string): Promise<WriteResult>;
};

const LESSON_ROUTE = "/g/[groupId]/lessons/[id]/edit";
const NEW_LESSON_ROUTE = "/g/[groupId]/lessons/new";
const SERIES_ROUTE = "/g/[groupId]/lessons/series";

const EDITABLE_COLUMNS = "id, series_id, title, video_url, lecture_date, description, summary, created_by";

function failed(what: string, action: string, route: string, step: string, error: unknown): { ok: false; message: string } {
  logError(what, error, { route, step });
  return { ok: false, message: failureMessage(action) };
}

/** A write the row-level security policy filters out matches no rows and reports no error. */
const changedRow = (result: { data: unknown; error: unknown }) =>
  !result.error && Array.isArray(result.data) && result.data.length > 0;

export async function readLessonForm(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string | null,
): Promise<LessonFormRead> {
  const route = id ? LESSON_ROUTE : NEW_LESSON_ROUTE;
  const [series, lesson] = await Promise.all([
    client
      .from("lecture_series")
      .select("id, name, teacher")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("created_at", { ascending: false }),
    id
      ? client
          .from("lectures")
          .select(EDITABLE_COLUMNS)
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .eq("id", id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (lesson.error) throw new ReadError(logError("Lesson read failed", lesson.error, { route, step: "lectures" }), lesson.error);
  if (series.error) throw new ReadError(logError("Lesson series read failed", series.error, { route, step: "lecture_series" }), series.error);
  return { series: (series.data ?? []) as SeriesOption[], lesson: (lesson.data as EditableLesson | null) ?? null };
}

export async function addLesson(client: SupabaseClient, viewer: Viewer, groupId: string, draft: LessonDraft): Promise<WriteResult> {
  try {
    const { error } = await client.from("lectures").insert({ ...lessonColumns(draft), group_id: groupId, created_by: viewer.userId });
    if (error) return failed("Lesson add failed", "add the lesson", NEW_LESSON_ROUTE, "lectures_insert", error);
    return { ok: true };
  } catch (error) {
    return failed("Lesson add failed", "add the lesson", NEW_LESSON_ROUTE, "lectures_insert", error);
  }
}

export async function saveLesson(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
  draft: LessonDraft,
): Promise<WriteResult> {
  try {
    const result = await client
      .from("lectures")
      .update(lessonColumns(draft))
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .select("id");
    if (!changedRow(result)) {
      return failed("Lesson save failed", "save the lesson", LESSON_ROUTE, "lectures_update", result.error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Lesson save failed", "save the lesson", LESSON_ROUTE, "lectures_update", error);
  }
}

export async function deleteLesson(client: SupabaseClient, viewer: Viewer, groupId: string, id: string): Promise<WriteResult> {
  try {
    const result = await client
      .from("lectures")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .select("id");
    if (!changedRow(result)) {
      return failed("Lesson delete failed", "delete the lesson", LESSON_ROUTE, "lectures_delete", result.error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Lesson delete failed", "delete the lesson", LESSON_ROUTE, "lectures_delete", error);
  }
}

type SeriesCountRow = LessonSeries & { lectures: { count: number }[] | null };

export async function readManagedSeries(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<ManagedSeries[]> {
  const { data, error } = await client
    .from("lecture_series")
    .select("id, name, teacher, is_archived, lectures(count)")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .order("created_at", { ascending: false });
  if (error) throw new ReadError(logError("Lesson series read failed", error, { route: SERIES_ROUTE, step: "lecture_series" }), error);
  return ((data ?? []) as SeriesCountRow[]).map(({ lectures, ...series }) => ({
    ...series,
    lessonCount: lectures?.[0]?.count ?? 0,
  }));
}

export async function readSeriesForEdit(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
): Promise<LessonSeries | null> {
  const { data, error } = await client
    .from("lecture_series")
    .select("id, name, teacher, is_archived")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    throw new ReadError(logError("Series read failed", error, { route: `${SERIES_ROUTE}/[id]/edit`, step: "lecture_series" }), error);
  }
  return (data as LessonSeries | null) ?? null;
}

export async function addSeries(client: SupabaseClient, viewer: Viewer, groupId: string, draft: SeriesDraft): Promise<SeriesAdded> {
  try {
    const { data, error } = await client
      .from("lecture_series")
      .insert({ group_id: groupId, ...seriesColumns(draft) })
      .select("id, name, teacher")
      .single();
    if (error || !data) {
      return failed("Series add failed", "add the series", `${SERIES_ROUTE}/new`, "lecture_series_insert", error ?? { code: "no_rows" });
    }
    return { ok: true, series: data as SeriesOption };
  } catch (error) {
    return failed("Series add failed", "add the series", `${SERIES_ROUTE}/new`, "lecture_series_insert", error);
  }
}

export async function saveSeries(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
  draft: SeriesDraft,
  isPast: boolean,
): Promise<WriteResult> {
  const route = `${SERIES_ROUTE}/[id]/edit`;
  try {
    const result = await client
      .from("lecture_series")
      .update({ ...seriesColumns(draft), is_archived: isPast })
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .select("id");
    if (!changedRow(result)) {
      return failed("Series save failed", "save the series", route, "lecture_series_update", result.error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Series save failed", "save the series", route, "lecture_series_update", error);
  }
}

export async function deleteSeries(client: SupabaseClient, viewer: Viewer, groupId: string, id: string): Promise<WriteResult> {
  const route = `${SERIES_ROUTE}/[id]/edit`;
  try {
    const result = await client
      .from("lecture_series")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .select("id");
    if (!changedRow(result)) {
      return failed("Series delete failed", "delete the series", route, "lecture_series_delete", result.error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Series delete failed", "delete the series", route, "lecture_series_delete", error);
  }
}

export function createSupabaseLessonWrites(client: SupabaseClient): LessonWritesBackend {
  return {
    lessonForm: (viewer, groupId, id) => readLessonForm(client, viewer, groupId, id),
    addLesson: (viewer, groupId, draft) => addLesson(client, viewer, groupId, draft),
    saveLesson: (viewer, groupId, id, draft) => saveLesson(client, viewer, groupId, id, draft),
    deleteLesson: (viewer, groupId, id) => deleteLesson(client, viewer, groupId, id),
    manageSeries: (viewer, groupId) => readManagedSeries(client, viewer, groupId),
    seriesForEdit: (viewer, groupId, id) => readSeriesForEdit(client, viewer, groupId, id),
    addSeries: (viewer, groupId, draft) => addSeries(client, viewer, groupId, draft),
    saveSeries: (viewer, groupId, id, draft, isPast) => saveSeries(client, viewer, groupId, id, draft, isPast),
    deleteSeries: (viewer, groupId, id) => deleteSeries(client, viewer, groupId, id),
  };
}
