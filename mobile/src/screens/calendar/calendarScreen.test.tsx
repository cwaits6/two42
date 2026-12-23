import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ActionSheetIOS } from "react-native";

import Calendar from "@/app/(member)/g/[groupId]/calendar/index";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

const mockPush = jest.fn();
let mockGroups: GroupMembership[] = [];
let mockAll = false;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useIsFocused: () => true,
  useFocusEffect: () => {},
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
let mockHeaderAll: boolean | undefined;
let mockAdd: { label: string; onPress: () => void } | undefined;
jest.mock("@/screens/TabHeader", () => ({
  TabHeader: ({ all, add }: { all?: boolean; add?: { label: string; onPress: () => void } }) => {
    mockHeaderAll = all;
    mockAdd = add;
    return null;
  },
}));
jest.mock("@/screens/EventDetail", () => ({ EventDetail: () => null }));
jest.mock("@/screens/calendar/savedView", () => ({
  calendarViewChoice: { load: async () => "list", save: async () => {} },
}));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));
jest.mock("@/shared/store", () => ({ ...jest.requireActual("@/shared/store"), useStore: () => mockAll }));
jest.mock("@/services", () => ({
  activeGroup: { allGroups: {} },
  backend: { upcomingEvents: jest.fn(), ownReplies: jest.fn(), formEventIds: jest.fn(), everyDateAnswers: jest.fn(async () => ({ answers: [], repeatingIds: [], askingIds: [] })), listSpots: jest.fn(async () => ({ settings: {}, read: { spots: [], positions: [], hostedIds: [] } })), setReply: jest.fn() },
}));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const a = { groupId: "g1", name: "Tuesday group", isLeader: false, permissions: [], color: "#B85C38" } as GroupMembership;
const b = { groupId: "g2", name: "Sunday class", isLeader: false, permissions: [], color: "#2F6E45" } as GroupMembership;
const event = (id: string, group_id: string, title: string, start_time: string) =>
  ({ id, group_id, title, start_time, end_time: null, location: null, is_rsvp_enabled: false }) as Event;
const events = [event("s1", "g1", "Weekly study", "2099-03-05T00:00:00Z"), event("c1", "g2", "Class meets", "2099-03-06T00:00:00Z")];

async function renderCalendar(groups: GroupMembership[], all: boolean, shown: GroupMembership = a) {
  mockGroups = groups;
  mockAll = all;
  jest.mocked(backend.upcomingEvents).mockImplementation(async (_viewer, groupId) => events.filter((e) => e.group_id === groupId));
  jest.mocked(backend.ownReplies).mockResolvedValue([]);
  jest.mocked(backend.formEventIds).mockResolvedValue([]);
  await render(
    <GroupContext.Provider value={{ viewer, group: shown }}>
      <Calendar />
    </GroupContext.Provider>,
  );
  await act(async () => {});
}

beforeEach(() => jest.clearAllMocks());

describe("Calendar for a member of two groups with All groups on", () => {
  it("shows both groups' events and a Showing row that filters them", async () => {
    await renderCalendar([a, b], true);
    expect(mockHeaderAll).toBe(true);
    expect(screen.getByText("Showing")).toBeTruthy();
    expect(screen.getByText("Weekly study")).toBeTruthy();
    expect(screen.getByText("Class meets")).toBeTruthy();
    expect(screen.queryByText("Show all")).toBeNull();

    await fireEvent.press(screen.getByTestId("showing-g2"));
    expect(screen.queryByText("Class meets")).toBeNull();
    expect(screen.getByText("Weekly study")).toBeTruthy();
    expect(screen.getByTestId("showing-g2").props.accessibilityState.selected).toBe(false);

    await fireEvent.press(screen.getByText("Show all"));
    expect(screen.getByText("Class meets")).toBeTruthy();
    expect(screen.queryByText("Show all")).toBeNull();
  });

  it("keeps the filter when the view changes", async () => {
    await renderCalendar([a, b], true);
    await fireEvent.press(screen.getByTestId("showing-g2"));
    await fireEvent.press(screen.getByText("List"));
    expect(screen.getByTestId("showing-g2").props.accessibilityState.selected).toBe(false);
    expect(screen.queryByText("Class meets")).toBeNull();
  });
});

describe("Calendar for one group", () => {
  it("shows the chosen group only, with no Showing row, when All groups is off", async () => {
    await renderCalendar([a, b], false);
    expect(mockHeaderAll).toBe(false);
    expect(screen.queryByText("Showing")).toBeNull();
    expect(screen.getByText("Weekly study")).toBeTruthy();
    expect(screen.queryByText("Class meets")).toBeNull();
    expect(jest.mocked(backend.upcomingEvents).mock.calls.map(([, groupId]) => groupId)).toEqual(["g1"]);
  });

  it("never offers All groups to a member of one group, even with the choice left on", async () => {
    await renderCalendar([a], true);
    expect(screen.queryByText("Showing")).toBeNull();
    expect(screen.getByText("Weekly study")).toBeTruthy();
  });

  it("opens the Subscribe sheet", async () => {
    await renderCalendar([a], false);
    await fireEvent.press(screen.getByTestId("calendar-subscribe"));
    expect(mockPush).toHaveBeenCalledWith("/subscribe-calendar");
  });
});

describe("Calendar's add button", () => {
  const leading = { ...a, isLeader: true };
  const managing = { ...b, permissions: ["calendar"] };

  it("is not shown to a member who can't manage any shown group's calendar", async () => {
    await renderCalendar([a, { ...b, permissions: ["teams"] }], true);
    expect(mockAdd).toBeUndefined();
  });

  it("opens Add event for a leader's group", async () => {
    await renderCalendar([leading], false, leading);
    expect(mockAdd?.label).toBe("Add event");
    mockAdd?.onPress();
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/[groupId]/calendar/new", params: { groupId: "g1", in: "g1" } });
  });

  it("asks which group for All groups, listing only those the member manages", async () => {
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((options, callback) => {
      expect(options.title).toBe("Add to");
      expect(options.options).toEqual(["Tuesday group", "Sunday class", "Cancel"]);
      callback(1);
    });
    await renderCalendar([leading, managing, { ...b, groupId: "g3", name: "Other" }], true);
    mockAdd?.onPress();
    expect(sheet).toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/[groupId]/calendar/new", params: { groupId: "g1", in: "g2" } });
  });
});
