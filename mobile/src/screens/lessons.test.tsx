import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { Linking } from "react-native";

import Lessons from "@/app/(member)/g/[groupId]/group/lessons/index";
import LessonScreen from "@/app/(member)/g/[groupId]/group/lessons/[id]";
import HomeLesson from "@/app/(member)/g/[groupId]/(home)/lessons/[id]";
import HomeLessons from "@/app/(member)/g/[groupId]/(home)/lessons/index";
import HomeManageSeries from "@/app/(member)/g/[groupId]/(home)/lessons/series/index";
import HomeSeries from "@/app/(member)/g/[groupId]/(home)/lessons/series/[id]";
import SeriesScreen from "@/app/(member)/g/[groupId]/group/lessons/series/[id]";
import { ReadError } from "@/data/backend";
import type { Lesson, LessonRead, LessonSeries } from "@/data/lessons";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

const mockPush = jest.fn();
let mockWidth = 390;

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  const Item = (props: { children?: string; onPress?: () => void; accessibilityLabel?: string }) => (
    <Pressable accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.children} onPress={props.onPress}>
      <Text>{props.children ?? ""}</Text>
    </Pressable>
  );
  Toolbar.Button = Item;
  Toolbar.Menu = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.MenuAction = Item;
  return {
    useFocusEffect: () => {},
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush }),
    useIsFocused: () => true,
    useLocalSearchParams: () => ({ id: "x1" }),
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "opened" })) }));
jest.mock("@/services", () => ({ backend: { lessons: jest.fn(), lesson: jest.fn(), lessonSeries: jest.fn(), manageSeries: jest.fn() } }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 844, scale: 3, fontScale: 1 }),
}));

const viewer = { userId: "u1", orgId: "o1", role: "member" } as Viewer;
const group = (over: Partial<GroupMembership> = {}): GroupMembership => ({
  groupId: "g1",
  name: "Group A",
  isLeader: false,
  permissions: [],
  color: "#B85C38",
  ...over,
});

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
const romans: LessonSeries = { id: "s1", name: "Romans", teacher: "Ada Teacher", is_archived: false };
const psalms: LessonSeries = { id: "s2", name: "Psalms", teacher: "Ben Elder", is_archived: true };
const lessons = [
  lesson("l2", { lecture_date: "2026-06-07", series_id: "s1", description: "Second week.", summary: "What we covered." }),
  lesson("l1", { lecture_date: "2026-05-31", series_id: "s1" }),
  lesson("alone", { lecture_date: "2026-05-20" }),
  lesson("old", { lecture_date: "2026-01-11", series_id: "s2" }),
];

async function show(screenUnderTest: React.ReactElement, membership = group()) {
  await render(<GroupContext.Provider value={{ viewer, group: membership }}>{screenUnderTest}</GroupContext.Provider>);
  await act(async () => {});
}

const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);

beforeEach(() => {
  jest.clearAllMocks();
  mockWidth = 390;
  jest.mocked(backend.lessons).mockResolvedValue({ lessons, series: [romans, psalms] });
});

describe("the Lessons list", () => {
  it("shows the most recent lesson, then lessons by series, other lessons and past series", async () => {
    await show(<Lessons />);
    expect(backend.lessons).toHaveBeenCalledWith(viewer, "g1");
    expect(screen.getByText("Recordings and lesson summaries from Group A.")).toBeTruthy();
    expect(screen.getByText("MOST RECENT")).toBeTruthy();
    expect(screen.getByText("Romans · Part 2 · Jun 7, 2026")).toBeTruthy();
    expect(screen.getByText("What we covered.")).toBeTruthy();
    expect(screen.getByText("Taught by Ada Teacher · 2 lessons")).toBeTruthy();
    expect(screen.getByLabelText("Lesson l1, Part 1 · May 31, 2026")).toBeTruthy();
    expect(screen.getByText("Other lessons")).toBeTruthy();
    expect(screen.getByLabelText("Lesson alone, May 20, 2026")).toBeTruthy();
    expect(screen.getByText("Past series")).toBeTruthy();
    expect(screen.getByLabelText("Psalms, Taught by Ben Elder")).toBeTruthy();
    // A past series' lessons are on its own page, not in this list.
    expect(screen.queryByLabelText(/^Lesson old/)).toBeNull();
  });

  it("lists every lesson with its series, part and date under All lessons", async () => {
    await show(<Lessons />);
    await fireEvent.press(screen.getByText("All lessons"));
    expect(screen.getByLabelText("Lesson old, Psalms · Part 1 · Jan 11, 2026")).toBeTruthy();
    expect(screen.getByLabelText("Lesson l2, Romans · Part 2 · Jun 7, 2026")).toBeTruthy();
    expect(screen.queryByText("Other lessons")).toBeNull();
  });

  it("opens a lesson and a series on their own pages", async () => {
    await show(<Lessons />);
    await fireEvent.press(screen.getByLabelText("View lesson Lesson l2"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/l2");
    await fireEvent.press(screen.getByLabelText("Lesson alone, May 20, 2026"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/alone");
    await fireEvent.press(screen.getByLabelText("View series Romans"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/series/s1");
    await fireEvent.press(screen.getByLabelText("Psalms, Taught by Ben Elder"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/series/s2");
  });

  it("opens a lesson beside the list on a wide window", async () => {
    mockWidth = 820;
    jest.mocked(backend.lesson).mockResolvedValue({ lesson: lessons[2], series: null, inSeries: [] });
    await show(<Lessons />);
    expect(screen.getByText("Choose a lesson to see it here.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Lesson alone, May 20, 2026"));
    await act(async () => {});
    expect(mockPush).not.toHaveBeenCalled();
    expect(backend.lesson).toHaveBeenCalledWith(viewer, "g1", "alone");
    expect(screen.getByText("Watch on YouTube")).toBeTruthy();
  });

  it("refreshes the lesson open beside the list on a pull to refresh", async () => {
    mockWidth = 820;
    jest.mocked(backend.lesson).mockResolvedValue({ lesson: lessons[2], series: null, inSeries: [] });
    await show(<Lessons />);
    await fireEvent.press(screen.getByLabelText("Lesson alone, May 20, 2026"));
    await act(async () => {});
    expect(screen.getByText("No lesson summary yet.")).toBeTruthy();
    jest.mocked(backend.lesson).mockResolvedValue({
      lesson: { ...lessons[2], summary: "Added since." },
      series: null,
      inSeries: [],
    });
    await act(async () => screen.root!.props.refreshControl.props.onRefresh());
    expect(backend.lessons).toHaveBeenCalledTimes(2);
    expect(backend.lesson).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Added since.")).toBeTruthy();
  });

  it("offers a member no way to add, edit or manage lessons", async () => {
    await show(<Lessons />);
    for (const label of [/Add lesson/, /Add series/, /^Series$/, /^Edit$/, /Needs summary/]) expect(screen.queryByText(label)).toBeNull();
  });

  it("gives whoever manages lessons Add lesson, Add series, Series, Edit and Needs summary", async () => {
    await show(<Lessons />, group({ permissions: ["lessons"] }));
    await fireEvent.press(screen.getByText("Add lesson"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/lesson-form");
    await fireEvent.press(screen.getByText("Add series"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/series-form");
    await fireEvent.press(screen.getByTestId("lessons-manage-series"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/series");
    await fireEvent.press(screen.getByLabelText("Edit Lesson l2"));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/g/g1/group/lessons/lesson-form", params: { id: "l2" } });
    await fireEvent.press(screen.getByText("Needs summary (3)"));
    expect(screen.getByLabelText("Lesson l1, Romans · Part 1 · May 31, 2026")).toBeTruthy();
    expect(screen.queryByLabelText(/^Lesson l2/)).toBeNull();
  });

  it("gives a lesson's creator Edit on it, and nothing else", async () => {
    jest.mocked(backend.lessons).mockResolvedValue({
      lessons: [{ ...lessons[0], created_by: "u1" }, ...lessons.slice(1)],
      series: [romans, psalms],
    });
    await show(<Lessons />);
    expect(screen.getByLabelText("Edit Lesson l2")).toBeTruthy();
    for (const label of [/Add lesson/, /Add series/, /Needs summary/]) expect(screen.queryByText(label)).toBeNull();
  });

  it("says every lesson has a summary when none is waiting", async () => {
    jest.mocked(backend.lessons).mockResolvedValue({ lessons: [lessons[0]], series: [romans] });
    await show(<Lessons />, group({ isLeader: true }));
    await fireEvent.press(screen.getByText("Needs summary (0)"));
    expect(screen.getByText("Every lesson has a summary.")).toBeTruthy();
  });

  it("carries Add lesson in the empty state for whoever manages lessons", async () => {
    jest.mocked(backend.lessons).mockResolvedValue({ lessons: [], series: [] });
    await show(<Lessons />, group({ isLeader: true }));
    expect(screen.getByText("No lessons yet.")).toBeTruthy();
    expect(screen.getAllByText("Add lesson").length).toBe(2);
  });

  it("says so when the group has no lessons, even with a series", async () => {
    jest.mocked(backend.lessons).mockResolvedValue({ lessons: [], series: [romans] });
    await show(<Lessons />);
    expect(screen.getByText("No lessons yet.")).toBeTruthy();
    expect(screen.queryByText("By series")).toBeNull();
  });

  it("shows loading until the lessons arrive", async () => {
    let arrive!: (value: { lessons: Lesson[]; series: LessonSeries[] }) => void;
    jest.mocked(backend.lessons).mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    await show(<Lessons />);
    expect(screen.getByLabelText("Loading lessons")).toBeTruthy();
    await act(async () => arrive({ lessons, series: [romans, psalms] }));
    expect(screen.queryByLabelText("Loading lessons")).toBeNull();
    expect(screen.getByText("MOST RECENT")).toBeTruthy();
  });

  it("shows a failure with its reference, and loads again on Try again", async () => {
    jest.mocked(backend.lessons).mockRejectedValue(new ReadError("REF12345"));
    await show(<Lessons />);
    expect(screen.getByText("Couldn’t load lessons.")).toBeTruthy();
    expect(screen.getByText("Reference: REF12345")).toBeTruthy();
    jest.mocked(backend.lessons).mockResolvedValue({ lessons, series: [romans, psalms] });
    await fireEvent.press(screen.getByText("Try again"));
    await act(async () => {});
    expect(screen.getByText("MOST RECENT")).toBeTruthy();
  });
});

describe("a lesson's page", () => {
  const read = (over: Partial<Lesson> = {}, rest: Partial<LessonRead> = {}): LessonRead => ({
    lesson: lesson("x1", { lecture_date: "2026-06-07", ...over }),
    series: null,
    inSeries: [],
    ...rest,
  });
  const showLesson = async (value: LessonRead | null) => {
    jest.mocked(backend.lesson).mockResolvedValue(value);
    await show(<LessonScreen />);
  };

  it("opens a YouTube recording on YouTube, at the address the web would", async () => {
    await showLesson(read({ video_url: "https://www.youtube.com/embed/abc123?start=90", summary: "The summary." }));
    expect(backend.lesson).toHaveBeenCalledWith(viewer, "g1", "x1");
    expect(screen.getByText("June 7, 2026")).toBeTruthy();
    expect(screen.getByText("The summary.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Watch on YouTube"));
    expect(openURL).toHaveBeenCalledWith("https://www.youtube.com/watch?v=abc123&t=90s");
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
  });

  it("opens any other recording in the in-app browser", async () => {
    await showLesson(read({ video_url: "http://example.test/recording" }));
    await fireEvent.press(screen.getByText("Watch recording"));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith("http://example.test/recording", expect.anything());
    expect(openURL).not.toHaveBeenCalled();
    expect(screen.queryByText("Watch on YouTube")).toBeNull();
  });

  it("plays from the picture as well as the button", async () => {
    await showLesson(read());
    await fireEvent.press(screen.getByTestId("lesson-poster", { includeHiddenElements: true }));
    expect(openURL).toHaveBeenCalledWith("https://youtu.be/abc123");
  });

  it("shows the book in place of a picture YouTube has replaced with its grey card", async () => {
    await showLesson(read());
    await fireEvent(screen.getByTestId("lesson-thumbnail", { includeHiddenElements: true }), "load", {
      nativeEvent: { source: { width: 120, height: 90 } },
    });
    expect(screen.queryByTestId("lesson-thumbnail", { includeHiddenElements: true })).toBeNull();
  });

  it("says the recording is unavailable for a link that is not http or https, and that there is no summary", async () => {
    await showLesson(read({ video_url: "javascript:alert(1)" }));
    expect(screen.getByText("Recording unavailable.")).toBeTruthy();
    expect(screen.queryByTestId("watch-lesson")).toBeNull();
    expect(screen.getByText("No lesson summary yet.")).toBeTruthy();
  });

  it("names the series and teacher, and lists more from the series with View series", async () => {
    await showLesson(
      read(
        { series_id: "s1" },
        {
          series: { id: "s1", name: "Romans", teacher: "Ada Teacher" },
          inSeries: [
            { id: "x1", title: "Lesson x1", lecture_date: "2026-06-07", series_id: "s1" },
            { id: "x0", title: "The week before", lecture_date: "2026-05-31", series_id: "s1" },
          ],
        },
      ),
    );
    expect(screen.getByText("Part 2 · June 7, 2026 · Taught by Ada Teacher")).toBeTruthy();
    expect(screen.getByText("More from Romans")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("The week before, Part 1 · May 31, 2026"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/x0");
    await fireEvent.press(screen.getByText("View series"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/series/s1");
    await fireEvent.press(screen.getByLabelText("Romans"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/lessons/series/s1");
  });

  it("says a missing lesson isn't available", async () => {
    await showLesson(null);
    expect(screen.getByText("This lesson isn’t available. It may have been deleted.")).toBeTruthy();
  });

  it("says a lesson that failed to load couldn't load", async () => {
    jest.mocked(backend.lesson).mockRejectedValue(new ReadError("REF12345"));
    await show(<LessonScreen />);
    expect(screen.getByText("Couldn’t load this lesson.")).toBeTruthy();
  });
});

describe("a series' page", () => {
  const seriesLessons = [
    { id: "l1", title: "First", description: null, lecture_date: "2026-05-31", series_id: "s1" },
    { id: "l2", title: "Second", description: "Second week.", lecture_date: "2026-06-07", series_id: "s1" },
  ];

  it("lists the series' lessons newest first under its teacher and dates", async () => {
    jest.mocked(backend.lessonSeries).mockResolvedValue({ series: romans, lessons: seriesLessons, lessonsReference: null });
    await show(<SeriesScreen />);
    expect(backend.lessonSeries).toHaveBeenCalledWith(viewer, "g1", "x1");
    expect(screen.getByText("Taught by Ada Teacher")).toBeTruthy();
    expect(screen.getByText("Current series · 2 lessons · May 2026 – present")).toBeTruthy();
    expect(screen.getAllByRole("button").map((row) => row.props.accessibilityLabel)).toEqual([
      "Second, Part 2 · Jun 7, 2026",
      "First, Part 1 · May 31, 2026",
    ]);
    await fireEvent.press(screen.getByLabelText("First, Part 1 · May 31, 2026"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/lessons/l1");
  });

  it("says a series has no lessons yet", async () => {
    jest.mocked(backend.lessonSeries).mockResolvedValue({ series: psalms, lessons: [], lessonsReference: null });
    await show(<SeriesScreen />);
    expect(screen.getByText("Past series · 0 lessons")).toBeTruthy();
    expect(screen.getByText("No lessons in this series yet.")).toBeTruthy();
  });

  it("keeps the series on screen when only its lessons couldn't be read", async () => {
    jest.mocked(backend.lessonSeries).mockResolvedValue({ series: romans, lessons: null, lessonsReference: "REF12345" });
    await show(<SeriesScreen />);
    expect(screen.getByText("Current series")).toBeTruthy();
    expect(screen.getByText("Couldn’t load the lessons in this series.")).toBeTruthy();
    expect(screen.getByText("Reference: REF12345")).toBeTruthy();
  });

  it("says a missing series isn't available", async () => {
    jest.mocked(backend.lessonSeries).mockResolvedValue(null);
    await show(<SeriesScreen />);
    expect(screen.getByText("This series isn’t available. It may have been deleted.")).toBeTruthy();
  });

  it("says a series that failed to load couldn't load", async () => {
    jest.mocked(backend.lessonSeries).mockRejectedValue(new ReadError("REF12345"));
    await show(<SeriesScreen />);
    expect(screen.getByText("Couldn’t load this series.")).toBeTruthy();
  });
});

describe("lessons opened from Home", () => {
  it("open their lessons, series and forms in Home's own stack", async () => {
    const manager = { ...group(), permissions: ["lessons"] };
    const opened = () => {
      const href = mockPush.mock.calls.at(-1)![0] as string | { pathname: string };
      return typeof href === "string" ? href : href.pathname;
    };
    await show(<HomeLessons />, manager);
    await fireEvent.press(screen.getByLabelText("View lesson Lesson l2"));
    expect(opened()).toBe("/g/g1/lessons/l2");
    await fireEvent.press(screen.getByLabelText("View series Romans"));
    expect(opened()).toBe("/g/g1/lessons/series/s1");
    await fireEvent.press(screen.getByTestId("edit-latest-lesson"));
    expect(opened()).toBe("/g/g1/lessons/lesson-form");
    await fireEvent.press(screen.getByTestId("lessons-manage-series"));
    expect(opened()).toBe("/g/g1/lessons/series");
    await screen.unmount();

    jest.mocked(backend.lesson).mockResolvedValue({ lesson: lessons[0], series: romans, inSeries: [lessons[0], lessons[1]] });
    await show(<HomeLesson />, manager);
    await fireEvent.press(screen.getByTestId("view-series"));
    expect(opened()).toBe("/g/g1/lessons/series/s1");
    await fireEvent.press(screen.getByLabelText("Edit lesson"));
    expect(opened()).toBe("/g/g1/lessons/lesson-form");
    await screen.unmount();

    jest.mocked(backend.lessonSeries).mockResolvedValue({ series: romans, lessons: [lessons[0], lessons[1]], lessonsReference: null });
    await show(<HomeSeries />, manager);
    await fireEvent.press(screen.getByLabelText(/^Lesson l1/));
    expect(opened()).toBe("/g/g1/lessons/l1");
    await screen.unmount();

    jest.mocked(backend.manageSeries).mockResolvedValue([{ ...romans, lessonCount: 2 }]);
    await show(<HomeManageSeries />, manager);
    await fireEvent.press(screen.getByTestId("manage-series-s1"));
    expect(opened()).toBe("/g/g1/lessons/series-form");
  });
});
