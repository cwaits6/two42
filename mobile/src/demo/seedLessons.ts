import type { Backend } from "@/data/backend";
import type { Lesson, LessonLibrary, LessonRead, LessonSeries, SeriesRead } from "@/data/lessons";
import type { LessonWritesBackend } from "@/data/lessonWrites";
import { failureMessage } from "@/shared/errorCopy";
import { lessonColumns, seriesColumns } from "@/shared/lessonDraft";

import type { DemoDeletions } from "./deletion";
import { DEMO_GROUPS } from "./seedPeople";

// supabase/seed.sql has no lessons, so these are the demo build's own. The first group has a
// current series, a lesson outside a series and a past series; the second, which the simulator's
// leader opens on, has one current series; the third has none.
const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);

const LEADER_A = "a0000000-0000-0000-0000-000000000001";
const LEADER_B = "a0000000-0000-0000-0000-000000000116";
// A member of the second group without the lessons permission, who may still edit the lesson they added.
const HENRY = "a0000000-0000-0000-0000-000000000111";

const CURRENT = "5e000000-0000-0000-0000-000000000001";
const PAST = "5e000000-0000-0000-0000-000000000002";
const GROUP_B_CURRENT = "5e000000-0000-0000-0000-000000000003";

// Newest first, as the lecture_series read orders them.
const SERIES: (LessonSeries & { group_id: string })[] = [
  { id: GROUP_B_CURRENT, group_id: GROUP_B, name: "Learning to Pray", teacher: "Zoe Dummyfield", is_archived: false },
  { id: CURRENT, group_id: GROUP_A, name: "The Sermon on the Mount", teacher: "Noah Sampleton", is_archived: false },
  { id: PAST, group_id: GROUP_A, name: "Psalms for the Road", teacher: "Ava Sampleton", is_archived: true },
];

// The video ids are made up, so no real video's picture is ever shown: the poster falls back to the book.
const LESSONS: (Lesson & { group_id: string })[] = [
  {
    id: "1e000000-0000-0000-0000-000000000008",
    group_id: GROUP_B,
    title: "Praying for Each Other",
    description: "Asking, listening and following up through the week.",
    video_url: "https://www.youtube.com/watch?v=two42demo08",
    lecture_date: "2026-05-19",
    summary: "We paired up and traded one request each. Check in with your partner before Tuesday.",
    series_id: GROUP_B_CURRENT,
    created_by: LEADER_B,
  },
  {
    id: "1e000000-0000-0000-0000-000000000007",
    group_id: GROUP_B,
    title: "Where to Begin",
    description: "A simple pattern for a few minutes of prayer each morning.",
    video_url: "https://www.youtube.com/watch?v=two42demo07",
    lecture_date: "2026-05-12",
    summary: null,
    series_id: GROUP_B_CURRENT,
    created_by: HENRY,
  },
  {
    id: "1e000000-0000-0000-0000-000000000003",
    group_id: GROUP_A,
    title: "Salt and Light",
    description: "What it means to be seen, and why that is not the same as showing off.",
    video_url: "https://www.youtube.com/watch?v=two42demo03",
    lecture_date: "2026-05-17",
    summary:
      "We read Matthew 5:13-16 and asked where each of us is already salt at work and at home.\n\nFor next week: read to the end of chapter 5 and pick one verse to talk about.",
    series_id: CURRENT,
    created_by: LEADER_A,
  },
  {
    id: "1e000000-0000-0000-0000-000000000002",
    group_id: GROUP_A,
    title: "The Beatitudes",
    description: "Eight blessings that turn the usual order upside down.",
    video_url: "https://youtu.be/two42demo02",
    lecture_date: "2026-05-10",
    summary: "A walk through Matthew 5:1-12, one blessing at a time, with a question for each.",
    series_id: CURRENT,
    created_by: LEADER_A,
  },
  {
    id: "1e000000-0000-0000-0000-000000000001",
    group_id: GROUP_A,
    title: "Who Was Listening",
    description: "The crowd on the hillside and why it matters who the sermon was for.",
    video_url: "https://www.youtube.com/embed/two42demo01?start=90",
    lecture_date: "2026-05-03",
    summary: null,
    series_id: CURRENT,
    created_by: LEADER_A,
  },
  {
    id: "1e000000-0000-0000-0000-000000000004",
    group_id: GROUP_A,
    title: "A Visit from the Food Pantry",
    description: "How the pantry runs week to week and where the group can help.",
    video_url: "https://example.test/recordings/food-pantry",
    lecture_date: "2026-04-19",
    summary: "The pantry needs drivers on Thursdays and shelf-stockers on Saturdays. Sign up with a leader.",
    series_id: null,
    created_by: LEADER_A,
  },
  {
    id: "1e000000-0000-0000-0000-000000000006",
    group_id: GROUP_A,
    title: "Psalm 121",
    description: "Where help comes from.",
    video_url: "https://www.youtube.com/watch?v=two42demo06",
    lecture_date: "2026-03-08",
    summary: "The second of two evenings in the psalms pilgrims sang on the way up to Jerusalem.",
    series_id: PAST,
    created_by: LEADER_A,
  },
  {
    id: "1e000000-0000-0000-0000-000000000005",
    group_id: GROUP_A,
    title: "Psalm 120",
    description: null,
    video_url: "https://www.youtube.com/watch?v=two42demo05",
    lecture_date: "2026-02-22",
    summary: null,
    series_id: PAST,
    created_by: LEADER_A,
  },
];

const withoutGroup = <T extends { group_id: string }>({ group_id: _group, ...row }: T): Omit<T, "group_id"> => row;

type Store = { lessons: (Lesson & { group_id: string })[]; series: (LessonSeries & { group_id: string })[] };

function libraryOf(store: Store, groupId: string): LessonLibrary {
  return {
    lessons: store.lessons.filter((l) => l.group_id === groupId).map(withoutGroup),
    series: store.series.filter((s) => s.group_id === groupId).map(withoutGroup),
  };
}

function lessonOf(store: Store, groupId: string, id: string): LessonRead | null {
  const { lessons, series } = libraryOf(store, groupId);
  const lesson = lessons.find((l) => l.id === id);
  if (!lesson) return null;
  const inSeries = series.find((s) => s.id === lesson.series_id);
  return {
    lesson,
    series: inSeries ? { id: inSeries.id, name: inSeries.name, teacher: inSeries.teacher } : null,
    inSeries: inSeries
      ? lessons
          .filter((l) => l.series_id === inSeries.id)
          .map((l) => ({ id: l.id, title: l.title, lecture_date: l.lecture_date, series_id: l.series_id }))
      : [],
  };
}

function seriesOf(store: Store, groupId: string, id: string): SeriesRead | null {
  const { lessons, series } = libraryOf(store, groupId);
  const found = series.find((s) => s.id === id);
  if (!found) return null;
  return {
    series: found,
    lessons: lessons
      .filter((l) => l.series_id === id)
      .map((l) => ({
        id: l.id,
        title: l.title,
        description: l.description,
        lecture_date: l.lecture_date,
        series_id: l.series_id,
      })),
    lessonsReference: null,
  };
}

/** Newest first with undated ones last, as the lectures read orders them. */
const byDate = (a: Lesson, b: Lesson) =>
  a.lecture_date === b.lecture_date ? 0 : !a.lecture_date ? 1 : !b.lecture_date ? -1 : b.lecture_date.localeCompare(a.lecture_date);

type LessonDeps = {
  me: () => string;
  /** Whether the signed-in person leads the group or holds this permission in it. */
  manages: (groupId: string, permission: "lessons") => boolean;
  deletions?: DemoDeletions;
};

/** The demo lessons and series, read and written by the web's rules for who may do what. */
export function createDemoLessons(deps: LessonDeps): Pick<Backend, "lessons" | "lesson" | "lessonSeries"> & LessonWritesBackend {
  const store: Store = { lessons: LESSONS.map((l) => ({ ...l })), series: SERIES.map((s) => ({ ...s })) };
  let serial = 100;
  const nextId = (prefix: string) => `${prefix}000000-0000-0000-0000-${String((serial += 1)).padStart(12, "0")}`;
  const lessonIn = (groupId: string, id: string) => store.lessons.find((l) => l.group_id === groupId && l.id === id);
  const seriesIn = (groupId: string, id: string) => store.series.find((s) => s.group_id === groupId && s.id === id);
  const refuse = (action: string) => ({ ok: false as const, message: failureMessage(action) });
  // A deleted author's lessons stay, without their name.
  deps.deletions?.onDelete((profileId) => {
    for (const lesson of store.lessons) if (lesson.created_by === profileId) lesson.created_by = null;
  });

  return {
    lessons: async (_viewer, groupId) => libraryOf(store, groupId),
    lesson: async (_viewer, groupId, id) => lessonOf(store, groupId, id),
    lessonSeries: async (_viewer, groupId, id) => seriesOf(store, groupId, id),

    async lessonForm(_viewer, groupId, id) {
      const found = id ? lessonIn(groupId, id) : undefined;
      return {
        series: store.series.filter((s) => s.group_id === groupId).map(({ id: sid, name, teacher }) => ({ id: sid, name, teacher })),
        lesson: found
          ? {
              id: found.id,
              series_id: found.series_id,
              title: found.title,
              video_url: found.video_url,
              lecture_date: found.lecture_date,
              description: found.description,
              summary: found.summary,
              created_by: found.created_by,
            }
          : null,
      };
    },

    async addLesson(_viewer, groupId, draft) {
      if (!deps.manages(groupId, "lessons")) return refuse("add the lesson");
      store.lessons.push({ id: nextId("1e"), group_id: groupId, ...lessonColumns(draft), created_by: deps.me() });
      store.lessons.sort(byDate);
      return { ok: true };
    },

    async saveLesson(_viewer, groupId, id, draft) {
      const found = lessonIn(groupId, id);
      if (!found || !(deps.manages(groupId, "lessons") || found.created_by === deps.me())) return refuse("save the lesson");
      Object.assign(found, lessonColumns(draft));
      store.lessons.sort(byDate);
      return { ok: true };
    },

    async deleteLesson(_viewer, groupId, id) {
      const found = lessonIn(groupId, id);
      if (!found || !deps.manages(groupId, "lessons")) return refuse("delete the lesson");
      store.lessons.splice(store.lessons.indexOf(found), 1);
      return { ok: true };
    },

    async manageSeries(_viewer, groupId) {
      return store.series
        .filter((s) => s.group_id === groupId)
        .map(({ group_id: _g, ...s }) => ({ ...s, lessonCount: store.lessons.filter((l) => l.series_id === s.id).length }));
    },

    async seriesForEdit(_viewer, groupId, id) {
      const found = seriesIn(groupId, id);
      return found ? withoutGroup(found) : null;
    },

    async addSeries(_viewer, groupId, draft) {
      if (!deps.manages(groupId, "lessons")) return refuse("add the series");
      const added = { id: nextId("5e"), ...seriesColumns(draft) };
      store.series.unshift({ ...added, group_id: groupId, is_archived: false });
      return { ok: true, series: added };
    },

    async saveSeries(_viewer, groupId, id, draft, isPast) {
      const found = seriesIn(groupId, id);
      if (!found || !deps.manages(groupId, "lessons")) return refuse("save the series");
      Object.assign(found, seriesColumns(draft), { is_archived: isPast });
      return { ok: true };
    },

    async deleteSeries(_viewer, groupId, id) {
      const found = seriesIn(groupId, id);
      if (!found || !deps.manages(groupId, "lessons")) return refuse("delete the series");
      store.series.splice(store.series.indexOf(found), 1);
      // The lessons stay, outside any series, as the foreign key's on delete set null leaves them.
      for (const lesson of store.lessons) if (lesson.series_id === id) lesson.series_id = null;
      return { ok: true };
    },
  };
}
