import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { LessonFormRead } from "@/data/lessonWrites";
import { backend } from "@/services";

import { LessonForm } from "./LessonForm";
import { lessonSession } from "./lessonSession";
import { ManageSeries, seriesMeta } from "./ManageSeries";
import { SeriesForm } from "./SeriesForm";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockGroup = { groupId: "g1", name: "Group B", isLeader: false, permissions: [] as string[], color: "" };

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.Button = function ToolbarButton(props: { children?: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.children}
        disabled={props.disabled}
        onPress={props.onPress}
      >
        <Text>{props.children ?? ""}</Text>
      </Pressable>
    );
  };
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo }),
    useIsFocused: () => true,
    useFocusEffect: () => undefined,
    useNavigation: () => ({ getState: () => ({ routes: [] }) }),
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});
jest.mock("@/services", () => ({
  backend: {
    lessonForm: jest.fn(),
    addLesson: jest.fn(),
    saveLesson: jest.fn(),
    deleteLesson: jest.fn(),
    manageSeries: jest.fn(),
    seriesForEdit: jest.fn(),
    addSeries: jest.fn(),
    saveSeries: jest.fn(),
    deleteSeries: jest.fn(),
  },
}));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({ viewer: { userId: "u1", orgId: "o1", timeZone: "America/Chicago" }, group: mockGroup }),
}));

const api = jest.mocked(backend);
const romans = { id: "s1", name: "Romans", teacher: "Ada" };
const lesson = {
  id: "l1",
  series_id: "s1",
  title: "Grace",
  video_url: "https://youtu.be/abc",
  lecture_date: "2026-06-07",
  description: null,
  summary: null,
  created_by: "u2",
};
const formRead = (over: Partial<LessonFormRead> = {}): LessonFormRead => ({ series: [romans], lesson: null, ...over });

async function show(element: React.ReactElement) {
  await render(element);
  await act(async () => {});
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGroup.isLeader = false;
  mockGroup.permissions = [];
  lessonSession.say(null);
});

describe("LessonForm", () => {
  it("adds a lesson in the series it was opened for, with the web's columns", async () => {
    mockGroup.permissions = ["lessons"];
    api.lessonForm.mockResolvedValue(formRead());
    api.addLesson.mockResolvedValue({ ok: true });
    await show(<LessonForm series="s1" />);
    expect(api.lessonForm).toHaveBeenCalledWith(expect.anything(), "g1", null);
    expect(screen.getByText("Posting to Group B")).toBeTruthy();
    expect(screen.getByLabelText("Romans · Ada").props.accessibilityState.selected).toBe(true);
    await fireEvent.changeText(screen.getByTestId("lesson-title"), "Grace");
    await fireEvent.changeText(screen.getByTestId("lesson-video-url"), "https://youtu.be/abc");
    await fireEvent.press(screen.getByLabelText("Save lesson"));
    await act(async () => {});
    expect(api.addLesson).toHaveBeenCalledWith(
      expect.anything(),
      "g1",
      expect.objectContaining({ series_id: "s1", title: "Grace", video_url: "https://youtu.be/abc", lecture_date: "" }),
    );
    expect(lessonSession.get().notice).toEqual({ kind: "success", text: "Lesson added." });
    expect(mockBack).toHaveBeenCalled();
  });

  it("shows the web's messages beside the fields and saves nothing", async () => {
    mockGroup.isLeader = true;
    api.lessonForm.mockResolvedValue(formRead());
    await show(<LessonForm />);
    await fireEvent.press(screen.getByLabelText("Save lesson"));
    expect(screen.getByText("Enter a title.")).toBeTruthy();
    expect(screen.getByText("Enter a link to the recording.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("lesson-video-url"), "youtube.com/x");
    await fireEvent.press(screen.getByLabelText("Save lesson"));
    expect(screen.getByText("Enter a link that starts with http:// or https://")).toBeTruthy();
    expect(api.addLesson).not.toHaveBeenCalled();
  });

  it("adds a series from the form, then chooses it", async () => {
    mockGroup.isLeader = true;
    api.lessonForm.mockResolvedValue(formRead({ series: [] }));
    api.addSeries.mockResolvedValue({ ok: true, series: { id: "s9", name: "Acts", teacher: null } });
    await show(<LessonForm />);
    await fireEvent.press(screen.getByTestId("lesson-open-add-series"));
    await fireEvent.press(screen.getByTestId("lesson-new-series-add"));
    expect(screen.getByText("Enter a series name.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("lesson-new-series-name"), "Acts");
    await fireEvent.press(screen.getByTestId("lesson-new-series-add"));
    await act(async () => {});
    expect(screen.getByLabelText("Acts").props.accessibilityState.selected).toBe(true);
  });

  it("gives whoever manages lessons Delete lesson, confirmed in an alert", async () => {
    mockGroup.permissions = ["lessons"];
    api.lessonForm.mockResolvedValue(formRead({ lesson }));
    api.deleteLesson.mockResolvedValue({ ok: true });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await show(<LessonForm id="l1" />);
    await fireEvent.press(screen.getByTestId("lesson-delete"));
    const [title, message, buttons] = alert.mock.calls[0];
    expect([title, message]).toEqual(["Delete Grace?", "Its recording link and lesson summary go with it. This can't be undone."]);
    await act(async () => buttons![1].onPress!());
    expect(api.deleteLesson).toHaveBeenCalledWith(expect.anything(), "g1", "l1");
    expect(mockDismissTo).toHaveBeenCalledWith("/g/g1/group/lessons");
  });

  it("lets a lesson's creator edit it without Add series or Delete lesson", async () => {
    api.lessonForm.mockResolvedValue(formRead({ lesson: { ...lesson, created_by: "u1" } }));
    api.saveLesson.mockResolvedValue({ ok: false, message: "Couldn't save the lesson. Try again." });
    await show(<LessonForm id="l1" />);
    expect(screen.getByTestId("lesson-title").props.value).toBe("Grace");
    expect(screen.queryByTestId("lesson-open-add-series")).toBeNull();
    expect(screen.queryByTestId("lesson-delete")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Save lesson"));
    await act(async () => {});
    expect(screen.getByText("Couldn't save the lesson. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("opens no form for a member who neither manages lessons nor added this one", async () => {
    api.lessonForm.mockResolvedValue(formRead({ lesson }));
    await show(<LessonForm id="l1" />);
    expect(screen.getByText("This lesson isn’t available. It may have been deleted.")).toBeTruthy();
    expect(screen.queryByLabelText("Save lesson")).toBeNull();
  });
});

describe("SeriesForm", () => {
  it("adds a series with no Past series switch", async () => {
    mockGroup.isLeader = true;
    api.addSeries.mockResolvedValue({ ok: true, series: { id: "s9", name: "Acts", teacher: null } });
    await show(<SeriesForm />);
    expect(screen.queryByTestId("series-past")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("series-name"), "Acts");
    await fireEvent.press(screen.getByLabelText("Add series"));
    await act(async () => {});
    expect(api.addSeries).toHaveBeenCalledWith(expect.anything(), "g1", { name: "Acts", teacher: "" });
    expect(lessonSession.get().notice).toEqual({ kind: "success", text: "Series added." });
  });

  it("edits a series, marks it past and deletes it after asking", async () => {
    mockGroup.isLeader = true;
    api.seriesForEdit.mockResolvedValue({ id: "s1", name: "Romans", teacher: "Ada", is_archived: false });
    api.saveSeries.mockResolvedValue({ ok: true });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await show(<SeriesForm id="s1" />);
    await fireEvent(screen.getByTestId("series-past"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save series"));
    await act(async () => {});
    expect(api.saveSeries).toHaveBeenCalledWith(expect.anything(), "g1", "s1", { name: "Romans", teacher: "Ada" }, true);
    await screen.unmount();
    await show(<SeriesForm id="s1" />);
    await fireEvent.press(screen.getByTestId("series-delete"));
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(["Delete Romans?", "Its lessons stay, but no longer belong to a series."]);
  });

  it("opens no form without the lessons permission", async () => {
    await show(<SeriesForm id="s1" />);
    expect(api.seriesForEdit).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Save series")).toBeNull();
  });
});

describe("ManageSeries", () => {
  it("lists each series with its teacher, count and whether it is past, and opens its actions", async () => {
    mockGroup.isLeader = true;
    api.manageSeries.mockResolvedValue([{ id: "s1", name: "Romans", teacher: "Ada", is_archived: true, lessonCount: 1 }]);
    await show(<ManageSeries />);
    expect(screen.getByText("Ada · 1 lesson · Past series")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Romans, Ada · 1 lesson · Past series"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/group/lessons/series-form", params: { id: "s1" } });
    expect(screen.getByLabelText("Romans, Ada · 1 lesson · Past series").props.accessibilityActions).toEqual([
      { name: "action", label: "Actions for Romans" },
    ]);
  });

  it("carries Add series in the empty state", async () => {
    mockGroup.isLeader = true;
    api.manageSeries.mockResolvedValue([]);
    await show(<ManageSeries />);
    expect(screen.getByText("No series yet.")).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText("Add series")[1]);
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/lessons/series-form");
  });

  it("words a series with no teacher and several lessons", () => {
    expect(seriesMeta({ id: "s", name: "N", teacher: null, is_archived: false, lessonCount: 2 })).toBe("2 lessons · Current series");
  });
});
