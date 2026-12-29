import { act, fireEvent, render, screen } from "@testing-library/react-native";

import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { activeGroup, backend } from "@/services";

import { AllGroupsHome } from "./AllGroupsHome";

const groups: GroupMembership[] = [
  { groupId: "a", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" },
  { groupId: "b", name: "Group B", isLeader: true, permissions: [], color: "#2F6E45" },
];
const viewer = { userId: "me", orgId: "o1", firstName: "Henry", preferredName: null, lastName: "Mockingham", timeZone: "America/New_York" } as Viewer;

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: (stored: string | null) => (stored ? `signed:${stored}` : null), usePhotoLink: () => null }));
const mockFocusEffects = new Set<() => void>();
const focus = () => act(async () => [...mockFocusEffects].forEach((effect) => effect()));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = jest.requireActual("react");
    useEffect(() => {
      mockFocusEffects.add(effect);
      return () => void mockFocusEffects.delete(effect);
    }, [effect]);
  },
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock("./TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups() }) }));
jest.mock("@/services", () => ({
  activeGroup: mockStalledStore(),
  backend: {
    ...jest.requireActual("@/screens/messages/lock/testOpenLock").openLock(),
    homeDates: jest.fn(async () => ({ events: [], notices: [] })),
    announcements: jest.fn(async () => []),
    announcementCounts: jest.fn(),
    openPrayerCounts: jest.fn(),
    discoveryOn: jest.fn(),
  },
}));

/** The real store, over a phone storage that never answers. */
function mockStalledStore() {
  const never = () => new Promise(() => {});
  return jest.requireActual("@/groups/activeGroup").createActiveGroupStore({ getItem: never, setItem: never, removeItem: never });
}

function mockGroups() {
  return groups;
}

const counts = jest.mocked(backend.announcementCounts);
const prayerCounts = jest.mocked(backend.openPrayerCounts);
const discovery = jest.mocked(backend.discoveryOn);

async function show() {
  await render(
    <GroupContext.Provider value={{ viewer, group: groups[0] }}>
      <AllGroupsHome />
    </GroupContext.Provider>,
  );
  await screen.findByText("Your groups");
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFocusEffects.clear();
  counts.mockResolvedValue({ a: 2 });
  prayerCounts.mockResolvedValue({ a: 1 });
  discovery.mockResolvedValue(true);
});

describe("All groups Home", () => {
  it("shows each card's announcements and open prayer requests in the web's words", async () => {
    await show();
    expect(screen.getByText("2 announcements · 1 prayer request")).toBeTruthy();
    expect(screen.getByText("0 announcements · 0 prayer requests")).toBeTruthy();
  });

  it("opens a group at once, though the phone can't save the choice", async () => {
    activeGroup.showAll(true);
    await show();
    await fireEvent.press(screen.getByTestId("all-groups-card-b"));
    expect(mockReplace).toHaveBeenCalledWith("/g/b");
    expect(activeGroup.get()).toBe("b");
    expect(activeGroup.allGroups.get()).toBe(false);
  });

  it("opens the app's own Find a group", async () => {
    await show();
    await fireEvent.press(screen.getByLabelText("Find a group"));
    expect(mockPush).toHaveBeenCalledWith("/find-a-group");
  });

  it("has no Find a group when the church lists no groups to join", async () => {
    discovery.mockResolvedValue(false);
    await show();
    expect(screen.queryByLabelText("Find a group")).toBeNull();
  });

  it("keeps the cards, without counts, when the counts couldn't be read", async () => {
    counts.mockRejectedValue(new Error("offline"));
    await show();
    expect(screen.getByText("Group A")).toBeTruthy();
    expect(screen.queryByText(/prayer request/)).toBeNull();
  });

  it("keeps the counts it showed when a return to the page can't read them", async () => {
    await show();
    counts.mockRejectedValue(new Error("offline"));
    // The first is the page opening, which has read already.
    await focus();
    await focus();
    expect(counts).toHaveBeenCalledTimes(2);
    expect(screen.getByText("2 announcements · 1 prayer request")).toBeTruthy();
  });

  it("shows an event's cover photo this week, its description read with the row", async () => {
    const start = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const plain = { id: "e1", title: "Game night", location: null, start_time: start, end_time: null, series_id: null } as Event;
    const canoe = { ...plain, id: "e2", title: "Canoe trip", cover_photo_url: "u", cover_photo_shape: "wide", cover_photo_description: "A red canoe" } as Event;
    jest.mocked(backend.homeDates).mockImplementation(async (_viewer, groupId) => ({ events: groupId === "b" ? [plain, canoe] : [], notices: [] }));
    await show();
    expect(screen.getByText("Game night")).toBeTruthy();
    expect(screen.getAllByTestId(/^cover-thumb-/, { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByLabelText(/Canoe trip.*, A red canoe$/)).toBeTruthy();
  });

  it("says which events are cancelled, and opens one in its own group", async () => {
    const occurrence = { id: "e1", start_time: "2026-11-05T00:00:00Z" } as Event;
    jest.mocked(backend.homeDates).mockImplementation(async (_viewer, groupId) => ({
      events: [],
      notices: groupId === "b" ? [{ key: "n", at: 1, title: "Game night is cancelled", detail: null, occurrence }] : [],
    }));
    await show();
    await fireEvent.press(screen.getByTestId("home-notice-cancelled"));
    expect(mockPush).toHaveBeenCalledWith(`/g/a/in/b/event/e1?occurrence=${encodeURIComponent(occurrence.start_time)}`);
  });
});
