import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import Group, { opensGroupSettings, prayerDetail, settingsDetail } from "@/app/(member)/g/[groupId]/group/index";
import ProfileMenu from "@/app/(member)/profile/index";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { setBlocked } from "@/screens/messages/blocks";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockViewer: Viewer;

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(() => null, { Button: () => null, View: () => null });
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useFocusEffect: () => {},
  };
});
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/services", () => ({
  backend: {
    waitingJoinRequests: jest.fn(),
    newPrayerCount: jest.fn(),
    servingOffered: jest.fn(),
    supperClubEnabled: jest.fn(),
    groupChat: jest.fn(),
    churchRequestsWaiting: jest.fn(),
    blockPerson: jest.fn(async () => ({ ok: true })),
  },
}));
jest.mock("@/shared/openWeb", () => ({ HELP_URL: "https://docs.two42.io", openWeb: jest.fn() }));
jest.mock("@/auth/signOutHere", () => ({ signOutHere: jest.fn() }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => mockViewer }));

const waiting = jest.mocked(backend.waitingJoinRequests);
const newPrayers = jest.mocked(backend.newPrayerCount);
const servingOffered = jest.mocked(backend.servingOffered);
const supperClubEnabled = jest.mocked(backend.supperClubEnabled);
const groupChat = jest.mocked(backend.groupChat);

const viewer = (role: Viewer["role"]): Viewer => ({
  userId: "u1",
  orgId: "o1",
  role,
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
});
const group = (isLeader: boolean, permissions: string[] = []): GroupMembership => ({
  groupId: "g1",
  name: "Group A",
  isLeader,
  permissions,
  color: "#B85C38",
});

/** Row labels in the order they are shown; a row reads as "label, detail". */
const rows = () => screen.getAllByRole("button").map((row) => row.props.accessibilityLabel as string);

async function renderGroup(role: Viewer["role"], isLeader: boolean) {
  await render(
    <GroupContext.Provider value={{ viewer: viewer(role), group: group(isLeader) }}>
      <Group />
    </GroupContext.Provider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  waiting.mockResolvedValue(0);
  newPrayers.mockResolvedValue(0);
  servingOffered.mockResolvedValue(false);
  supperClubEnabled.mockResolvedValue(false);
  groupChat.mockResolvedValue(null);
});

describe("the Group tab", () => {
  it("shows a member the group's pages under its name, and nothing of their own account", async () => {
    await renderGroup("member", false);
    expect(screen.getByText("GROUP A")).toBeTruthy();
    expect(rows()).toEqual(["Prayer", "Announcements", "Lessons", "Give", "About"]);
    expect(screen.queryByText("LEADER")).toBeNull();
    expect(waiting).not.toHaveBeenCalled();
  });

  it("adds Group settings under Leader for a leader, with the requests waiting", async () => {
    waiting.mockResolvedValue(2);
    await renderGroup("member", true);
    expect(screen.getByText("LEADER")).toBeTruthy();
    expect(await screen.findByLabelText("Group settings, 2 waiting")).toBeTruthy();
    expect(waiting).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "g1");
    await fireEvent.press(screen.getByTestId("group-settings"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings");
    expect(openWeb).not.toHaveBeenCalled();
  });

  it("keeps Group settings off a church admin who doesn't lead the group", async () => {
    await renderGroup("admin", false);
    expect(rows()).not.toContain("Group settings");
  });

  it("adds Serving and Supper club before Give once each read says the member gets it", async () => {
    servingOffered.mockResolvedValue(true);
    supperClubEnabled.mockResolvedValue(true);
    await renderGroup("member", false);
    await screen.findByLabelText("Serving");
    expect(rows()).toEqual(["Prayer", "Announcements", "Lessons", "Serving", "Supper club", "Give", "About"]);
    expect(supperClubEnabled).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "g1");
    await fireEvent.press(screen.getByTestId("group-serving"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving");
    await fireEvent.press(screen.getByTestId("group-supper-club"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/supper-club");
  });

  it("shows only the one the member gets", async () => {
    supperClubEnabled.mockResolvedValue(true);
    await renderGroup("member", false);
    await screen.findByLabelText("Supper club");
    expect(rows()).not.toContain("Serving");
  });

  it("puts Group chat first once the group's chat answers, and opens it over the Messages list", async () => {
    groupChat.mockResolvedValue("c1");
    await renderGroup("member", false);
    await screen.findByLabelText("Group chat");
    expect(rows()).toEqual(["Group chat", "Prayer", "Announcements", "Lessons", "Give", "About"]);
    expect(groupChat).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "g1");
    await fireEvent.press(screen.getByTestId("group-chat"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c1", { withAnchor: true });
  });

  it("shows no Group chat when the group has none for the member", async () => {
    await renderGroup("member", false);
    await waitFor(() => expect(groupChat).toHaveBeenCalled());
    expect(screen.queryByTestId("group-chat")).toBeNull();
  });

  it("keeps Serving and Supper club when the group's chat couldn't be read", async () => {
    servingOffered.mockResolvedValue(true);
    supperClubEnabled.mockResolvedValue(true);
    groupChat.mockRejectedValue(new Error("offline"));
    await renderGroup("member", false);
    await screen.findByLabelText("Serving");
    expect(rows()).toEqual(["Prayer", "Announcements", "Lessons", "Serving", "Supper club", "Give", "About"]);
  });

  it("keeps Group chat and Supper club when Serving couldn't be read, and doesn't wait on a slow read", async () => {
    servingOffered.mockRejectedValue(new Error("offline"));
    supperClubEnabled.mockReturnValue(new Promise(() => undefined));
    groupChat.mockResolvedValue("c1");
    await renderGroup("member", false);
    await screen.findByLabelText("Group chat");
    expect(rows()).toEqual(["Group chat", "Prayer", "Announcements", "Lessons", "Give", "About"]);
  });

  it("opens Prayer from its first row, with the number of new requests", async () => {
    newPrayers.mockResolvedValue(2);
    await renderGroup("member", false);
    expect(await screen.findByLabelText("Prayer, 2 new")).toBeTruthy();
    expect(rows()[0]).toBe("Prayer, 2 new");
    expect(screen.getByTestId("group-prayer-count")).toHaveTextContent("2 new");
    expect(newPrayers).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "g1");
    await fireEvent.press(screen.getByTestId("group-prayer"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/prayer");
  });

  it("keeps the Prayer row, with no number, when the requests couldn't be counted", async () => {
    newPrayers.mockResolvedValue(null);
    await renderGroup("member", false);
    await waitFor(() => expect(newPrayers).toHaveBeenCalled());
    expect(rows()[0]).toBe("Prayer");
  });

  it("drops the number after a block when the new count can't be read", async () => {
    newPrayers.mockResolvedValue(2);
    await renderGroup("member", false);
    expect(await screen.findByLabelText("Prayer, 2 new")).toBeTruthy();
    newPrayers.mockRejectedValue(new Error("offline"));
    await act(async () => {
      await setBlocked(viewer("member"), { id: "ava", firstName: "Ava" }, true);
    });
    await waitFor(() => expect(rows()[0]).toBe("Prayer"));
  });

  it("opens Announcements in the app", async () => {
    await renderGroup("member", false);
    await fireEvent.press(screen.getByLabelText("Announcements"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/announcements");
  });

  it("opens Give in the app, not on the web", async () => {
    await renderGroup("member", false);
    await fireEvent.press(screen.getByTestId("group-give"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/give");
    expect(openWeb).not.toHaveBeenCalled();
  });

  it("opens Lessons in the app, not on the web", async () => {
    await renderGroup("member", false);
    await fireEvent.press(screen.getByLabelText("Lessons"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/lessons");
  });

  it("opens About in the app", async () => {
    await renderGroup("member", false);
    await fireEvent.press(screen.getByLabelText("About"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/about");
    expect(openWeb).not.toHaveBeenCalled();
  });
});

describe("settingsDetail", () => {
  it.each([
    [0, null],
    [null, null],
    [1, "1 waiting"],
  ])("for %s waiting says %s", (count, text) => {
    expect(settingsDetail(count)).toBe(text);
  });
});

describe("prayerDetail", () => {
  it.each([
    [0, null],
    [null, null],
    [3, "3 new"],
  ])("for %s new says %s", (count, text) => {
    expect(prayerDetail(count)).toBe(text);
  });
});

describe("the profile menu", () => {
  const MEMBER_ROWS = [
    "My profile",
    "Household",
    "Notifications",
    "Settings, Email, password and your data",
    "Find a group",
    "Help",
    "Privacy",
    "Terms",
    "Open source licenses",
    "Sign out",
  ];

  it("shows a member their own pages, the links and Sign out, in order, and never counts church requests", async () => {
    mockViewer = viewer("member");
    await render(<ProfileMenu />);
    expect(rows()).toEqual(MEMBER_ROWS);
    expect(screen.queryByText("CHURCH")).toBeNull();
    expect(backend.churchRequestsWaiting).not.toHaveBeenCalled();
  });

  it("adds Church admin under Church for a church admin only, with the requests waiting, opening inside the sheet", async () => {
    mockViewer = viewer("admin");
    jest.mocked(backend.churchRequestsWaiting).mockResolvedValue(3);
    await render(<ProfileMenu />);
    expect(screen.getByText("CHURCH")).toBeTruthy();
    expect(await screen.findByLabelText("Church admin, 3 waiting")).toBeTruthy();
    expect(rows()).toEqual([...MEMBER_ROWS.slice(0, 4), "Church admin, 3 waiting", ...MEMBER_ROWS.slice(4)]);
    await fireEvent.press(screen.getByLabelText("Church admin, 3 waiting"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin");
    expect(openWeb).not.toHaveBeenCalled();
  });

  it("shows no number on Church admin when nothing is waiting or the count failed", async () => {
    mockViewer = viewer("admin");
    jest.mocked(backend.churchRequestsWaiting).mockResolvedValue(null);
    await render(<ProfileMenu />);
    await waitFor(() => expect(backend.churchRequestsWaiting).toHaveBeenCalled());
    expect(screen.getByLabelText("Church admin")).toBeTruthy();
  });

  it.each([
    ["My profile", "/profile/my-profile"],
    ["Household", "/profile/household"],
    ["Notifications", "/profile/notifications"],
    ["Settings, Email, password and your data", "/profile/settings"],
    ["Find a group", "/profile/find-a-group"],
    ["Open source licenses", "/profile/licenses"],
  ])("opens %s inside the sheet", async (label, target) => {
    mockViewer = viewer("member");
    await render(<ProfileMenu />);
    await fireEvent.press(screen.getByLabelText(label));
    expect(mockPush).toHaveBeenCalledWith(target);
  });
});

describe("who opens Group settings", () => {
  it("follows the web: leaders, and holders of Members or Teams", () => {
    expect(opensGroupSettings(group(true))).toBe(true);
    expect(opensGroupSettings(group(false, ["members"]))).toBe(true);
    expect(opensGroupSettings(group(false, ["teams"]))).toBe(true);
    expect(opensGroupSettings(group(false, ["calendar", "announcements"]))).toBe(false);
    expect(opensGroupSettings(group(false))).toBe(false);
  });
});
