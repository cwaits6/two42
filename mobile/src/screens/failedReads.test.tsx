import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ComponentType } from "react";
import { Text } from "react-native";

import GroupScreen from "@/app/(member)/g/[groupId]/group/index";
import HomeScreen from "@/app/(member)/g/[groupId]/(home)/index";
import ConversationDetails from "@/app/(member)/g/[groupId]/messages/[conversationId]/details";
import MyProfileScreen from "@/app/(member)/profile/my-profile";
import { ReadError, type EventDetail as EventRead } from "@/data/backend";
import type { ChurchRequests } from "@/data/churchAdminBackend";
import type { ServingTeamsAdminRead } from "@/data/servingBackend";
import { DEMO_CONVERSATIONS } from "@/demo/messages";
import { DEMO_SERVING_TEAM } from "@/demo/serving";
import { backend } from "@/services";
import { measure } from "@/shared/measure";
import { PERMISSION_TEAM_LINE } from "@/screens/serving/teamManage";

import { Requests } from "./churchAdmin/Requests";
import { useRequestsWaiting } from "./churchAdmin/useRequestsWaiting";
import { EventDetail } from "./EventDetail";
import { GroupSettings } from "./groupSettings/GroupSettings";
import { TeamsAdmin } from "./serving/TeamsAdmin";
import { TeamSchedule } from "./serving/TeamSchedule";
import { show, signIn, world } from "./testPages";

jest.mock("expo-router", () => jest.requireActual("./testPages").routerMock());
jest.mock("expo-router/react-navigation", () => ({
  useHeaderHeight: () => 0,
  HeaderHeightContext: jest.requireActual("react").createContext(0),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-contacts", () => ({}));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
let mockWidth = 390;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 844, scale: 3, fontScale: 1 }),
}));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null, HouseholdPhoto: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined, toolbarIcon: () => undefined }));
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => null, usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => jest.requireActual("./testPages").memberMock());
jest.mock("@/services", () => jest.requireActual("./testPages").servicesMock());

let eventId: string;

beforeEach(async () => {
  mockWidth = 390;
  await signIn(backend);
  eventId = (await backend.upcomingEvents(world.viewer, world.groups[0].groupId))[0].id;
});
afterEach(() => jest.restoreAllMocks());

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await act(async () => {});
};
async function open(Page: ComponentType) {
  const view = await show(Page);
  await settle();
  expect(screen.queryAllByLabelText(/^Loading/)).toEqual([]);
  return view;
}
/** The page comes back into view, and each of these reads answers this instead. */
async function comeBackTo(answers: Record<string, (read: never) => unknown>) {
  const asked: string[] = [];
  for (const [name, answer] of Object.entries(answers)) {
    world.reads[name] = async (real) => {
      asked.push(name);
      return answer(await real());
    };
  }
  await act(async () => world.focus.forEach((effect) => effect()));
  await settle();
  expect([...new Set(asked)].sort()).toEqual(Object.keys(answers).sort());
}
const drops = () => {
  throw new ReadError("R1", new TypeError("Network request failed"));
};
const shown = () => screen.queryAllByText(/\w/).map((node) => String(node.props.children));

const EventPage = () => <EventDetail eventId={eventId} occurrence={null} manage="inline" />;
const TeamPage = () => <TeamSchedule teamId={DEMO_SERVING_TEAM} />;
const Waiting = () => <Text>{`Waiting: ${useRequestsWaiting(world.viewer)}`}</Text>;

describe("a page whose background read fails", () => {
  it("keeps the Group tab's rows and both its counts", async () => {
    world.reads = { waitingJoinRequests: async () => 2, newPrayerCount: async () => 3, groupChat: async () => "c1" };
    await open(GroupScreen);
    const before = shown();
    expect(before).toEqual(expect.arrayContaining(["Group chat", "Serving", "Supper club", "2 waiting", "3 new"]));
    await comeBackTo({ servingOffered: drops, supperClubEnabled: drops, groupChat: drops, waitingJoinRequests: () => null, newPrayerCount: () => null });
    expect(shown()).toEqual(before);
  });

  it("drops a row the server refused", async () => {
    await open(GroupScreen);
    expect(screen.getByTestId("group-serving")).toBeTruthy();
    await comeBackTo({
      servingOffered: () => {
        throw new ReadError("R1", { code: "42501" });
      },
    });
    expect(screen.queryByTestId("group-serving")).toBeNull();
  });

  it("keeps an event's chat", async () => {
    world.reads = { eventChat: async () => "c1" };
    await open(EventPage);
    const before = shown();
    expect(before).toContain("Event chat");
    await comeBackTo({ eventChat: drops });
    expect(shown()).toEqual(before);
  });

  it("keeps a team's chat", async () => {
    world.reads = { teamChat: async () => "c1" };
    await open(TeamPage);
    const before = shown();
    expect(before).toContain("Team chat");
    await comeBackTo({ teamChat: drops });
    expect(shown()).toEqual(before);
  });

  it("keeps Mute where it stood, and ready to use", async () => {
    world.params = { conversationId: DEMO_CONVERSATIONS.direct };
    world.reads = { conversationMuted: async () => true };
    await open(ConversationDetails);
    const mute = () => screen.getByTestId("details-mute").props.accessibilityState;
    expect(screen.getByText("Unmute")).toBeTruthy();
    const before = mute();
    await comeBackTo({ conversationMuted: drops });
    expect(screen.getByText("Unmute")).toBeTruthy();
    expect(mute()).toEqual(before);
    expect(mute()?.disabled).not.toBe(true);
  });

  it("keeps what a host may do with an event, and the replies as the host saw them", async () => {
    await open(EventPage);
    const before = shown();
    expect(before).toContain("No reply yet");
    await comeBackTo({
      event: (read: EventRead) => ({
        ...read,
        access: { canEdit: false, canDelete: false },
        replies: read.replies && read.replies !== "unavailable" ? { ...read.replies, going: 0, goingNames: [], host: undefined } : read.replies,
        unreadParts: ["access"],
      }),
    });
    expect(shown()).toEqual(before);
  });

  it("keeps the requests to join in Group settings", async () => {
    world.reads = { waitingJoinRequests: async () => 2 };
    await open(GroupSettings);
    expect(shown()).toContain("2 waiting");
    await comeBackTo({ waitingJoinRequests: () => null });
    expect(shown()).toContain("2 waiting");
  });

  it("keeps the number of requests waiting on a church admin", async () => {
    world.reads = { churchRequestsWaiting: async () => 4 };
    await open(Waiting);
    expect(screen.getByText("Waiting: 4")).toBeTruthy();
    await comeBackTo({ churchRequestsWaiting: () => null });
    expect(screen.getByText("Waiting: 4")).toBeTruthy();
  });

  it("keeps every kind of request, with nothing to try again", async () => {
    await open(Requests);
    const before = shown();
    expect(before).toContain("Approve");
    await comeBackTo({
      churchRequests: () => ({ access: null, group: null, join: null, waiting: null, failed: { access: "R1", group: "R2", join: "R3" } }) satisfies ChurchRequests,
    });
    expect(screen.queryByText("Try again")).toBeNull();
    expect(shown()).toEqual(before);
  });

  it("keeps which team is the prayer team, which give permissions and what they give", async () => {
    world.reads = {
      servingTeamsAdmin: async (stored) => {
        const read = (await stored()) as ServingTeamsAdminRead;
        return { ...read, prayerTeamId: read.teams[0].id, permissionTeamIds: read.teams.map((t) => t.id), teamPermissions: { [read.teams[0].id]: ["calendar"] } };
      },
    };
    // Beside the list, and to someone who isn't a leader, the open team says whether it gives permissions.
    mockWidth = 1024;
    world.groups[0] = { ...world.groups[0], isLeader: false, permissions: ["teams"] };
    await open(TeamsAdmin);
    await act(async () => fireEvent.press(screen.getByTestId(`teams-team-${DEMO_SERVING_TEAM}`)));
    await settle();
    const before = shown();
    expect(before).toEqual(expect.arrayContaining(["Prayer team", "Members get: Calendar", PERMISSION_TEAM_LINE]));
    await comeBackTo({ servingTeamsAdmin: (read: ServingTeamsAdminRead) => ({ ...read, prayerTeamId: undefined, permissionTeamIds: undefined, teamPermissions: undefined }) });
    expect(shown()).toEqual(before);
  });
});

describe("a page opened again whose part had nothing to show", () => {
  const none = async () => null;
  it.each<[string, ComponentType, typeof world.reads]>([
    ["an event with no chat", EventPage, { eventChat: none }],
    ["a group with no chat", GroupScreen, { groupChat: none }],
    ["a team with no chat and no note", TeamPage, { teamChat: none, servingTeamNote: none }],
    ["Home with no supper to come", HomeScreen, { nextSupper: none }],
    [
      "My profile with no notice about the church's records",
      MyProfileScreen,
      { ownProfileRecords: async (stored) => ({ ...((await stored()) as object), noticeDue: false }) },
    ],
  ])("doesn't start over on %s", async (_name, Page, reads) => {
    world.reads = reads;
    await (await open(Page)).unmount();
    let startedOver = 0;
    jest.spyOn(measure, "firstLoad").mockImplementation(() => {
      startedOver += 1;
      return () => void (startedOver -= 1);
    });
    world.stalled = true;
    await show(Page);
    await settle();
    expect(startedOver).toBe(0);
  });
});
