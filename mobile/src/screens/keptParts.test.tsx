import { act, screen } from "@testing-library/react-native";
import type { ComponentType } from "react";

import HomeScreen from "@/app/(member)/g/[groupId]/(home)/index";
import HouseholdEntry from "@/app/(member)/g/[groupId]/directory/household/[householdId]";
import PrayerScreen from "@/app/(member)/g/[groupId]/group/prayer/index";
import PrayerRequest from "@/app/(member)/g/[groupId]/group/prayer/[requestId]";
import type { ChurchSettings } from "@/data/churchSettingsBackend";
import type { GroupHomeReads } from "@/data/homeReads";
import type { TeamReading as Reading } from "@/data/teamPageBackend";
import type { PrayerBoard } from "@/data/types";
import { DEMO_RECORDS_HOUSEHOLD } from "@/demo/directoryExtras";
import { DEMO_WELCOME_TEAM } from "@/demo/serving";
import { backend } from "@/services";
import { LIVE_UNAVAILABLE } from "@/shared/livePlan";

import { ChurchSettingsScreen } from "./churchAdmin/ChurchSettingsScreen";
import { TeamReading } from "./serving/TeamReading";
import { show, signIn, world } from "./testPages";

jest.mock("expo-router", () => jest.requireActual("./testPages").routerMock());
jest.mock("expo-router/react-navigation", () => ({
  useHeaderHeight: () => 0,
  HeaderHeightContext: jest.requireActual("react").createContext(0),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-contacts", () => ({}));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null, HouseholdPhoto: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined, toolbarIcon: () => undefined }));
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => null, usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => jest.requireActual("./testPages").memberMock());
jest.mock("@/services", () => jest.requireActual("./testPages").servicesMock());

beforeEach(() => signIn(backend));

const loading = () => screen.queryAllByLabelText(/^Loading/).length > 0;
async function open(Page: ComponentType) {
  await show(Page);
  for (let i = 0; i < 20 && loading(); i += 1) await act(async () => {});
  expect(loading()).toBe(false);
}
const comeBack = () => act(async () => world.focus.forEach((effect) => effect()));

/** Everything the page says, and where its switches stand. */
const shown = () => ({
  words: screen.queryAllByText(/\w/).map((node) => String(node.props.children)),
  switches: screen.queryAllByRole("switch").map((node) => node.props.value),
});
/** The page comes back into view, and its read answers with some parts missing. */
async function comeBackWithout<T extends object>(name: string, lost: (read: T) => Partial<T>) {
  let answered = 0;
  world.reads[name] = async (real) => {
    const read = (await real()) as T;
    answered += 1;
    return { ...read, ...lost(read) };
  };
  await comeBack();
  expect(answered).toBe(1);
}

const HOME_LOST: Partial<GroupHomeReads> = {
  events: null,
  rsvps: null,
  people: null,
  households: null,
  roster: null,
  signups: null,
  lessons: null,
  announcements: null,
  answeredPrayers: null,
  openPrayers: null,
  hasOpenPrayer: null,
  failed: {
    events: "R1", directory: "R2", rsvps: "R3", roster: "R4", signups: "R5", lessons: "R6", announcements: "R7", prayer: "R8", answered: "R9",
  },
};

it("keeps every section of Home that could not be read again", async () => {
  await open(HomeScreen);
  const before = shown();
  expect(screen.getByText("This week")).toBeTruthy();
  await comeBackWithout<GroupHomeReads>("groupHome", () => HOME_LOST);
  expect(screen.queryByText("Try again")).toBeNull();
  expect(shown()).toEqual(before);
});

/** A request someone has commented on. */
async function commentedRequest(body: string) {
  const { groupId } = world.groups[0];
  const { requests } = await backend.prayerBoard(world.viewer, groupId);
  await backend.addPrayerComment(groupId, requests[0].id, { body, hide_name: false, only_asker: false });
  return requests[0].id;
}

it("keeps the number of comments on each prayer request in the list", async () => {
  await commentedRequest("We are praying.");
  await open(PrayerScreen);
  const before = shown();
  const labels = () => screen.getAllByRole("button").map((node) => node.props.accessibilityLabel);
  const buttons = labels();
  await comeBackWithout<PrayerBoard>("prayerBoard", () => ({ comments: null }));
  expect(shown()).toEqual(before);
  expect(labels()).toEqual(buttons);
});

it("keeps the comments on an open prayer request", async () => {
  world.params = { requestId: await commentedRequest("With you all.") };
  await open(PrayerRequest);
  const before = shown();
  expect(screen.getByText("With you all.")).toBeTruthy();
  await comeBackWithout<PrayerBoard>("prayerBoard", () => ({ comments: null }));
  expect(screen.getByText("With you all.")).toBeTruthy();
  expect(shown()).toEqual(before);
});

it("keeps details shown live while the church's records can't be reached, and drops them once the church turns them off", async () => {
  world.params = { householdId: DEMO_RECORDS_HOUSEHOLD };
  await open(HouseholdEntry);
  const before = shown();
  await comeBackWithout("liveDirectory", () => LIVE_UNAVAILABLE);
  expect(shown()).toEqual(before);

  world.reads.liveDirectory = async () => ({ mode: "off" });
  await comeBack();
  expect(shown()).not.toEqual(before);
  expect(screen.queryByText(/Hide from the directory/i)).toBeNull();
});

it.each<[string, Partial<Reading>]>([
  ["About", { about: null }],
  ["links and PDFs", { items: null }],
])("keeps a team's %s when only that could not be read", async (_name, lost) => {
  await open(() => <TeamReading teamId={DEMO_WELCOME_TEAM} canEdit />);
  const before = shown();
  expect(screen.getByText(/We open the doors/)).toBeTruthy();
  expect(screen.getByTestId("team-item-1")).toBeTruthy();
  await comeBackWithout<Reading>("teamReading", () => lost);
  expect(screen.queryByText("Try again")).toBeNull();
  expect(shown()).toEqual(before);
});

it("keeps each church setting, and where its control stands, when one of them could not be read", async () => {
  await open(ChurchSettingsScreen);
  const before = shown();
  const directory = () => screen.getByTestId("settings-directory").props.value;
  const stood = directory();
  // The others were read again and differ, but a read with a part missing changes none of them.
  await comeBackWithout<ChurchSettings>("churchSettings", (read) => ({
    directoryOrgWide: null,
    stewardsCanManage: !read.stewardsCanManage,
    failed: { directory: "R1" },
  }));
  expect(screen.queryByText("Try again")).toBeNull();
  expect(directory()).toBe(stood);
  expect(shown()).toEqual(before);

  await comeBackWithout<ChurchSettings>("churchSettings", (read) => ({ directoryOrgWide: !read.directoryOrgWide }));
  expect(directory()).toBe(!stood);
});
