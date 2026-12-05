import { fireEvent, render, screen } from "@testing-library/react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";

import { AllGroupsHome } from "./AllGroupsHome";

const groups: GroupMembership[] = [
  { groupId: "a", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" },
  { groupId: "b", name: "Group B", isLeader: true, permissions: [], color: "#2F6E45" },
];
const viewer = { userId: "me", orgId: "o1", firstName: "Henry", preferredName: null, lastName: "Mockingham", timeZone: "America/New_York" } as Viewer;

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock("./TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups() }) }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(async () => {}) }));
jest.mock("@/services", () => ({
  backend: {
    upcomingEvents: jest.fn(async () => []),
    announcements: jest.fn(async () => []),
    announcementCounts: jest.fn(),
    prayerWall: jest.fn(),
    discoveryOn: jest.fn(),
  },
  activeGroup: { showAll: jest.fn(), select: jest.fn() },
}));

function mockGroups() {
  return groups;
}

const counts = jest.mocked(backend.announcementCounts);
const wall = jest.mocked(backend.prayerWall);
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
  counts.mockResolvedValue({ a: 2 });
  wall.mockImplementation(async (_viewer, groupId) => (groupId === "a" ? [{ is_answered: false }] : []) as Awaited<ReturnType<typeof backend.prayerWall>>);
  discovery.mockResolvedValue(true);
});

describe("All groups Home", () => {
  it("shows each card's announcements and open prayer requests in the web's words", async () => {
    await show();
    expect(screen.getByText("2 announcements · 1 prayer request")).toBeTruthy();
    expect(screen.getByText("0 announcements · 0 prayer requests")).toBeTruthy();
  });

  it("opens Find a group on the web", async () => {
    await show();
    await fireEvent.press(screen.getByLabelText("Find a group"));
    expect(openWeb).toHaveBeenCalledWith("/find-a-group");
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
});
