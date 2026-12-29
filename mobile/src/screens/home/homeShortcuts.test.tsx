import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { renderRouter, screen } from "expo-router/testing-library";
import type { ReactNode } from "react";
import { Alert, Text } from "react-native";

import * as HomeLayout from "@/app/(member)/g/[groupId]/(home)/_layout";
import AddEvent from "@/app/(member)/g/[groupId]/(home)/add-event";
import EditAnnouncement from "@/app/(member)/g/[groupId]/(home)/announcements/edit/[id]";
import HomeLessonForm from "@/app/(member)/g/[groupId]/(home)/lessons/lesson-form";
import HomeSeriesForm from "@/app/(member)/g/[groupId]/(home)/lessons/series-form";
import type { GroupHomeReads } from "@/data/homeReads";
import { lessonSession } from "@/screens/lessons/lessonSession";
import { backend } from "@/services";
import { NO_SPOTS_READ } from "@/shared/spots";

import { buildGroupHome } from "./groupHome";
import { toDoTarget } from "./toDoRows";

jest.mock("@/ui/stackOptions", () => ({ useStackOptions: () => ({}) }));
jest.mock("@/ui/Screen", () => ({ Screen: ({ children }: { children: ReactNode }) => children }));
jest.mock("@/ui/DatePicker", () => ({ __esModule: true, default: () => null }));
jest.mock("@/screens/calendar/EventForm", () => ({
  EventFormScreen: ({ groupId, date }: { groupId: string; date: string | null }) => <MockText>{`Add event ${groupId} ${date}`}</MockText>,
}));
jest.mock("@/services", () => ({
  backend: {
    managedAnnouncement: jest.fn(),
    deleteAnnouncement: jest.fn(async () => ({ ok: true })),
    lessonForm: jest.fn(),
    deleteLesson: jest.fn(async () => ({ ok: true })),
    seriesForEdit: jest.fn(),
    deleteSeries: jest.fn(async () => ({ ok: true })),
  },
}));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({
    viewer: { userId: "u1", orgId: "o1", timeZone: "America/New_York" },
    group: { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "" },
  }),
}));

const api = jest.mocked(backend);
const HOME = "/g/g1";
const MockText = Text;
/** A page that shows only which one it is. */
const page = (name: string) =>
  function Page() {
    const { id } = useLocalSearchParams<{ id?: string }>();
    return <MockText>{id ? `${name} ${id}` : name}</MockText>;
  };

const routes = {
  "g/[groupId]/(home)/_layout": HomeLayout,
  "g/[groupId]/(home)/index": page("Home"),
  "g/[groupId]/(home)/add-event": AddEvent,
  "g/[groupId]/(home)/announcements/index": page("Announcements"),
  "g/[groupId]/(home)/announcements/new": page("Add announcement"),
  "g/[groupId]/(home)/announcements/drafts": page("Drafts"),
  "g/[groupId]/(home)/announcements/[id]": page("Announcement"),
  "g/[groupId]/(home)/announcements/edit/[id]": EditAnnouncement,
  "g/[groupId]/(home)/lessons/index": page("Lessons"),
  "g/[groupId]/(home)/lessons/[id]": page("Lesson"),
  "g/[groupId]/(home)/lessons/series/index": page("Manage series"),
  "g/[groupId]/(home)/lessons/series/[id]": page("Series"),
  "g/[groupId]/(home)/lessons/lesson-form": HomeLessonForm,
  "g/[groupId]/(home)/lessons/series-form": HomeSeriesForm,
};

const open = (initialUrl = HOME) => renderRouter(routes, { initialUrl });
const go = (href: string) => act(async () => router.push(href as Href));
const back = () => act(async () => router.back());

const draft = { id: "d1", group_id: "g1", title: "Picnic", content: "", is_published: false, published_at: null, created_at: "2026-11-01T00:00:00Z" };
const lesson = { id: "l1", series_id: "s1", title: "Grace", video_url: "https://youtu.be/abc", lecture_date: null, description: null, summary: null, created_by: "u1" };

/** Presses the alert's destructive button. */
async function confirm() {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
  await act(async () => buttons.find((b) => b.style === "destructive")!.onPress!());
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  api.managedAnnouncement.mockResolvedValue(draft);
  api.lessonForm.mockResolvedValue({ series: [], lesson });
  api.seriesForEdit.mockResolvedValue({ id: "s1", name: "Romans", teacher: null, is_archived: false });
});

/** What the lesson tile and Watch the recording open. */
function lessonTargets() {
  const now = new Date("2026-11-02T15:00:00Z");
  const reads: GroupHomeReads = {
    events: [
      {
        id: "call", group_id: "g1", title: "Call", start_time: "2026-11-02T13:00:00Z", end_time: "2026-11-02T14:00:00Z",
        meeting_url: "https://zoom.us/j/1", meeting_show_on_dashboard: true, meeting_lead_minutes: 15, recurrence_frequency: null,
      } as NonNullable<GroupHomeReads["events"]>[number],
    ],
    removals: [], rsvps: [], formEventIds: [], spots: NO_SPOTS_READ, lessonCount: 1, people: [], households: [], roster: [], signups: [],
    lessons: [{ id: "l1", title: "Grace", video_url: "https://youtu.be/abc", lecture_date: null, scripture_reference: null, created_at: "2026-11-01T00:00:00Z" }] as GroupHomeReads["lessons"],
    announcements: [], answeredPrayers: [], hasOpenPrayer: false, openPrayers: [], failed: {},
  };
  const home = buildGroupHome(reads, { groupId: "g1", userId: "u1", timeZone: "America/New_York", now });
  return { lesson: home.newTiles![0].open.app, recordings: home.startingNow!.recordings!.app };
}

const toPublish = { kind: "announcement" as const, key: "announcement", title: "", detail: "", href: "" };

describe("Home's shortcuts", () => {
  it("each open above Home, and one Back returns there", async () => {
    const targets: [string, string][] = [
      [`${HOME}/add-event`, "Add event g1 null"],
      [`${HOME}/announcements/new`, "Add announcement"],
      [lessonTargets().lesson, "Lesson l1"],
      [lessonTargets().recordings, "Lessons"],
      [toDoTarget({ ...toPublish, draftId: "d1" }, "g1").app, "Posting to Group A"],
      [toDoTarget(toPublish, "g1").app, "Drafts"],
    ];
    await open();
    for (const [href, text] of targets) {
      // Home opens its rows with navigate and its buttons with push.
      for (const how of ["push", "navigate"] as const) {
        await act(async () => router[how](href as Href));
        await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
        await back();
        expect(screen).toHavePathname(HOME);
        expect(router.canGoBack()).toBe(false);
      }
    }
  });

  it("put Home beneath a page opened cold", async () => {
    await open(`${HOME}/add-event`);
    await back();
    expect(screen).toHavePathname(HOME);
  });

  it("return to Home when the draft opened there is deleted, and to the list when it was opened from the list", async () => {
    await open();
    await go(`${HOME}/announcements/edit/d1`);
    await fireEvent.press(await screen.findByTestId("announcement-delete"));
    await confirm();
    expect(screen).toHavePathname(HOME);
    expect(router.canGoBack()).toBe(false);

    await go(`${HOME}/announcements/drafts`);
    await go(`${HOME}/announcements/edit/d1`);
    await fireEvent.press(await screen.findByTestId("announcement-delete"));
    await confirm();
    expect(screen).toHavePathname(`${HOME}/announcements/drafts`);
  });

  it("go back past a published announcement's own page when it is deleted", async () => {
    api.managedAnnouncement.mockResolvedValue({ ...draft, is_published: true, published_at: "2026-11-01T00:00:00Z" });
    await open();
    await go(`${HOME}/announcements`);
    await go(`${HOME}/announcements/d1`);
    await go(`${HOME}/announcements/edit/d1`);
    await fireEvent.press(await screen.findByTestId("announcement-delete"));
    await confirm();
    expect(screen).toHavePathname(`${HOME}/announcements`);
  });

  it("return to Home when a lesson opened from its tile is deleted, with nothing left to go back to", async () => {
    await open();
    await go(`${HOME}/lessons/l1`);
    await go(`${HOME}/lessons/lesson-form?id=l1`);
    await fireEvent.press(await screen.findByTestId("lesson-delete"));
    await confirm();
    expect(screen).toHavePathname(HOME);
    expect(router.canGoBack()).toBe(false);
    expect(lessonSession.get()).toMatchObject({ notice: { text: "Lesson deleted." }, landsOn: HOME });
  });

  it("return to Home when a series reached from a lesson's tile is deleted", async () => {
    await open();
    await go(`${HOME}/lessons/l1`);
    await go(`${HOME}/lessons/series/s1`);
    await go(`${HOME}/lessons/series-form?id=s1&from=series`);
    await fireEvent.press(await screen.findByTestId("series-delete"));
    await confirm();
    expect(screen).toHavePathname(HOME);
    expect(router.canGoBack()).toBe(false);
    expect(lessonSession.get()).toMatchObject({ notice: { text: "Series deleted." }, landsOn: HOME });
  });

  it("return to Lessons when it is beneath the lesson or series deleted, and then to Home", async () => {
    await open();
    await go(`${HOME}/lessons`);
    await go(`${HOME}/lessons/l1`);
    await go(`${HOME}/lessons/lesson-form?id=l1`);
    await fireEvent.press(await screen.findByTestId("lesson-delete"));
    await confirm();
    expect(screen).toHavePathname(`${HOME}/lessons`);

    await go(`${HOME}/lessons/series/s1`);
    await go(`${HOME}/lessons/series-form?id=s1&from=series`);
    await fireEvent.press(await screen.findByTestId("series-delete"));
    await confirm();
    expect(screen).toHavePathname(`${HOME}/lessons`);
    await back();
    expect(screen).toHavePathname(HOME);
  });
});
