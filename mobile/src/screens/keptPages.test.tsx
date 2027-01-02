import { act, screen } from "@testing-library/react-native";
import type { ComponentType } from "react";

import ConversationScreen from "@/app/(member)/g/[groupId]/messages/[conversationId]/index";
import MessagesScreen from "@/app/(member)/g/[groupId]/messages/index";
import DirectoryScreen from "@/app/(member)/g/[groupId]/directory/index";
import PersonScreen from "@/app/(member)/g/[groupId]/directory/person/[personId]";
import GiveScreen from "@/app/(member)/g/[groupId]/group/give/index";
import LessonsScreen from "@/app/(member)/g/[groupId]/group/lessons/index";
import PrayerScreen from "@/app/(member)/g/[groupId]/group/prayer/index";
import ServingScreen from "@/app/(member)/g/[groupId]/group/serving/index";
import HomeScreen from "@/app/(member)/g/[groupId]/(home)/index";
import HouseholdScreen from "@/app/(member)/profile/household";
import MyProfileScreen from "@/app/(member)/profile/my-profile";
import { DEMO_CONVERSATIONS } from "@/demo/messages";
import { backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";

import { Members } from "./churchAdmin/Members";
import { EventDetail } from "./EventDetail";
import { messagesLock } from "./messages/lock/lockState";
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
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined, toolbarIcon: () => undefined }));
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => null, usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => jest.requireActual("./testPages").memberMock());
jest.mock("@/services", () => jest.requireActual("./testPages").servicesMock());

let teamId: string;
let eventId: string;

beforeEach(async () => {
  await signIn(backend);
  // The app asks this at sign-in, before any page opens.
  messagesLock.set({ viewerId: world.viewer.userId, state: "open" });
  const [group] = world.groups;
  // Its own offer comes before the list until it is answered.
  await backend.dismissBackupOffer(world.viewer);
  teamId = (await backend.servingTeams(world.viewer, group)).teams[0].id;
  eventId = (await backend.upcomingEvents(world.viewer, group.groupId))[0].id;
});

function EventPage() {
  return <EventDetail eventId={eventId} occurrence={null} />;
}
function TeamPage() {
  return <TeamSchedule teamId={teamId} />;
}

const pages: [string, () => ComponentType, () => Record<string, string>][] = [
  ["Home", () => HomeScreen, () => ({})],
  ["an event", () => EventPage, () => ({})],
  ["the directory", () => DirectoryScreen, () => ({})],
  ["a person", () => PersonScreen, () => ({ personId: "a0000000-0000-0000-0000-000000000101" })],
  ["Lessons", () => LessonsScreen, () => ({})],
  ["Give", () => GiveScreen, () => ({})],
  ["Prayer", () => PrayerScreen, () => ({})],
  ["Serving", () => ServingScreen, () => ({})],
  ["a team", () => TeamPage, () => ({})],
  ["Messages", () => MessagesScreen, () => ({})],
  ["a conversation", () => ConversationScreen, () => ({ conversationId: DEMO_CONVERSATIONS.direct })],
  ["My profile", () => MyProfileScreen, () => ({})],
  ["Household", () => HouseholdScreen, () => ({})],
  ["church Members", () => Members, () => ({})],
];

const loading = () => screen.queryAllByLabelText(/^Loading/).map((node) => node.props.accessibilityLabel);
const words = () => screen.queryAllByText(/\w/).map((node) => String(node.props.children));

it.each(pages)("shows %s at once when it is opened again, and holds nothing once the memory is cleared", async (_name, page, params) => {
  const Page = page();
  world.params = params();
  world.stalled = true;
  await show(Page);
  const atFirst = loading();
  expect(atFirst).not.toEqual([]);
  await screen.unmount();

  world.stalled = false;
  await show(Page);
  for (let i = 0; i < 20 && loading().length > 0; i += 1) await act(async () => {});
  expect(loading()).toEqual([]);
  const shown = words();
  expect(shown.length).toBeGreaterThan(0);
  await screen.unmount();

  world.stalled = true;
  await show(Page);
  expect(loading()).toEqual([]);
  expect(words()).toEqual(shown);
  await screen.unmount();

  pageMemory.clear();
  await show(Page);
  expect(loading()).toEqual(atFirst);
});
