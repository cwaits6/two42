import type { Lesson, LessonRead, LessonSeries, SeriesRead } from "@/data/lessons";
import {
  formatLessonDate,
  lessonsInOrder,
  lessonThumbnail,
  lessonWatchUrl,
  needsSummary,
  partNumbers,
  safeHttpUrl,
  seriesDateRange,
} from "@/shared/lessons";

// What the web's lesson pages work out before they draw: which lesson is most
// recent, how lessons group under series, and each line's words.

type Part = string | null | undefined | false;

/** The parts that are present joined with " · ", or null when there are none. */
export function metaLine(parts: Part[]): string | null {
  const present = parts.filter((part): part is string => typeof part === "string" && part !== "");
  return present.length > 0 ? present.join(" · ") : null;
}

/** One line of a lesson list. */
export type LessonItem = { id: string; title: string; description: string | null; meta: string | null };

export type SeriesSection = { series: LessonSeries; detail: string; lessons: LessonItem[] };

export type Library = {
  /** The first lesson in a current series, else the first outside any series. */
  latest: { lesson: Lesson; meta: string | null; thumbnail: string | null } | null;
  /** Current series that have lessons. */
  currentSeries: SeriesSection[];
  standalone: LessonItem[];
  pastSeries: LessonSeries[];
  all: LessonItem[];
  /** Lessons with no summary yet, for the Needs summary view whoever manages lessons gets. */
  awaiting: LessonItem[];
};

const lessonCount = (count: number) => `${count} ${count === 1 ? "lesson" : "lessons"}`;

const taughtBy = (teacher: string | null | undefined) => (teacher ? `Taught by ${teacher}` : null);

const dateLabel = (lesson: { lecture_date: string | null }) =>
  lesson.lecture_date ? formatLessonDate(lesson.lecture_date) : null;

/** The Lessons page, from lessons ordered newest first with undated ones last. */
export function library(lessons: Lesson[], series: LessonSeries[]): Library {
  const parts = partNumbers(lessons);
  const partLabel = (id: string) => (parts.has(id) ? `Part ${parts.get(id)}` : null);
  const seriesName = (lesson: Lesson) => series.find((s) => s.id === lesson.series_id)?.name;

  const current = series.filter((s) => !s.is_archived);
  const currentIds = new Set(current.map((s) => s.id));
  const standalone = lessons.filter((l) => !l.series_id);
  const latest = lessons.find((l) => l.series_id && currentIds.has(l.series_id)) ?? standalone[0] ?? null;
  const fullMeta = (l: Lesson) => metaLine([seriesName(l), partLabel(l.id), dateLabel(l)]);

  return {
    latest: latest ? { lesson: latest, meta: fullMeta(latest), thumbnail: lessonThumbnail(latest) } : null,
    currentSeries: current.flatMap((s) => {
      const inSeries = lessons.filter((l) => l.series_id === s.id);
      if (inSeries.length === 0) return [];
      return [
        {
          series: s,
          detail: metaLine([taughtBy(s.teacher), lessonCount(inSeries.length)])!,
          lessons: inSeries.map((l) => ({
            id: l.id,
            title: l.title,
            description: l.description,
            meta: metaLine([partLabel(l.id), dateLabel(l)]),
          })),
        },
      ];
    }),
    standalone: standalone.map((l) => ({
      id: l.id,
      title: l.title,
      description: l.description,
      meta: metaLine([dateLabel(l)]),
    })),
    pastSeries: series.filter((s) => s.is_archived),
    all: lessons.map((l) => ({ id: l.id, title: l.title, description: null, meta: fullMeta(l) })),
    awaiting: lessons
      .filter((l) => needsSummary(l.summary))
      .map((l) => ({ id: l.id, title: l.title, description: null, meta: fullMeta(l) })),
  };
}

/** How a lesson's recording is watched, by the web's rule. */
export type Recording =
  | { kind: "youtube"; url: string; thumbnail: string | null }
  | { kind: "link"; url: string }
  | { kind: "none" };

export function recording(lesson: { video_url: string }): Recording {
  const watch = lessonWatchUrl(lesson);
  if (watch) return { kind: "youtube", url: watch, thumbnail: lessonThumbnail(lesson) };
  const link = safeHttpUrl(lesson.video_url);
  return link ? { kind: "link", url: link } : { kind: "none" };
}

const MORE_FROM_SERIES = 5;

export type LessonPage = {
  /** The parts after the series name: part, long date and teacher. */
  meta: string | null;
  recording: Recording;
  /** Up to five other lessons of the series, by part. */
  more: LessonItem[];
};

export function lessonPage({ lesson, series, inSeries }: LessonRead): LessonPage {
  const parts = partNumbers(inSeries);
  const part = parts.get(lesson.id);
  return {
    meta: metaLine([
      part ? `Part ${part}` : null,
      lesson.lecture_date && formatLessonDate(lesson.lecture_date, "long"),
      taughtBy(series?.teacher),
    ]),
    recording: recording(lesson),
    more: series
      ? inSeries
          .filter((l) => l.id !== lesson.id)
          .sort((a, b) => (parts.get(a.id) ?? 0) - (parts.get(b.id) ?? 0))
          .slice(0, MORE_FROM_SERIES)
          .map((l) => ({
            id: l.id,
            title: l.title,
            description: null,
            meta: metaLine([parts.has(l.id) && `Part ${parts.get(l.id)}`, dateLabel(l)]),
          }))
      : [],
  };
}

export type SeriesPage = {
  taughtBy: string | null;
  meta: string;
  /** Newest first; null when the lessons couldn't be read. */
  lessons: LessonItem[] | null;
};

export function seriesPage({ series, lessons }: SeriesRead): SeriesPage {
  const parts = lessons ? partNumbers(lessons) : new Map<string, number>();
  return {
    taughtBy: taughtBy(series.teacher),
    meta: metaLine([
      series.is_archived ? "Past series" : "Current series",
      lessons && lessonCount(lessons.length),
      lessons && seriesDateRange(lessons, series.is_archived),
    ])!,
    lessons:
      lessons &&
      lessonsInOrder(lessons)
        .reverse()
        .map((l) => ({
          id: l.id,
          title: l.title,
          description: l.description,
          meta: metaLine([`Part ${parts.get(l.id)}`, dateLabel(l)]),
        })),
  };
}
