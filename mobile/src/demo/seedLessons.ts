import type { Lesson, LessonLibrary, LessonRead, LessonSeries, SeriesRead } from "@/data/lessons";

import { DEMO_GROUPS } from "./seedPeople";

// supabase/seed.sql has no lessons, so these are the demo build's own. The first group has a
// current series, a lesson outside a series and a past series; the second, which the simulator's
// leader opens on, has one current series; the third has none.
const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);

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
  },
];

const withoutGroup = <T extends { group_id: string }>({ group_id: _group, ...row }: T): Omit<T, "group_id"> => row;

export function demoLessons(groupId: string): LessonLibrary {
  return {
    lessons: LESSONS.filter((l) => l.group_id === groupId).map(withoutGroup),
    series: SERIES.filter((s) => s.group_id === groupId).map(withoutGroup),
  };
}

export function demoLesson(groupId: string, id: string): LessonRead | null {
  const { lessons, series } = demoLessons(groupId);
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

export function demoSeries(groupId: string, id: string): SeriesRead | null {
  const { lessons, series } = demoLessons(groupId);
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
