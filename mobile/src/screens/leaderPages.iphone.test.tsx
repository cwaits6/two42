import { fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";

import { DetailPane, ListDetail } from "@/ui/ListDetail";
import { EmojiPicker } from "@/ui/reactions/EmojiPicker";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

import { CommentForm, CommentThread } from "./CommentThread";
import { drawn, drawnNow } from "./firstRunPages.testkit";
import { Notice as SettingsNotice } from "./groupSettings/Notice";
import { shell } from "./leaderPages.mocks";
import { answering, failing, inGroup, leaderPage, LEADER_PAGES, opened, seeded, signInLeader, waiting } from "./leaderPages.testkit";
import { MemberSinceFields } from "./MemberSinceFields";
import { Notice as ServingNotice } from "./serving/Notice";
import { TeamRosterSection } from "./serving/TeamRosterSection";
import { Notice as PageNotice } from "./supperClub/Notice";

jest.mock("expo-router", () => jest.requireActual("./leaderPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("@/services", () => jest.requireActual("./leaderPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => ({ useMember: () => jest.requireActual("./leaderPages.mocks").shell.member }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./leaderPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("./leaderPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./leaderPages.mocks").nativeView("symbol") }));
jest.mock("@expo/ui/swift-ui", () => {
  const { nativeView } = jest.requireActual("./leaderPages.mocks");
  return { Host: nativeView("host"), ColorPicker: nativeView("color-picker") };
});
jest.mock("@expo/ui/community/datetime-picker", () => ({
  __esModule: true,
  default: jest.requireActual("./leaderPages.mocks").nativeView("date-picker"),
}));

const PHONE = { width: 390, height: 844, scale: 3, fontScale: 1 };

beforeAll(signInLeader);
beforeEach(() => {
  shell.window = PHONE;
});
afterEach(() => jest.restoreAllMocks());

// The Android work draws these pages from the same files. The snapshots were taken before it, so a
// difference here is a change to the iPhone's pages. Update one only for a change meant for the iPhone.
describe.each(LEADER_PAGES)("the iPhone's %s", (_name, page) => {
  it("is drawn as before", async () => {
    expect(await drawn(opened(page))).toMatchSnapshot("ready");
    if (!page.read) return;
    waiting(page.read);
    expect(await drawn(opened(page))).toMatchSnapshot("loading");
    failing(page.read);
    expect(await drawn(opened(page))).toMatchSnapshot("failed");
    if (page.empty === undefined) return;
    answering(page.read, page.empty);
    expect(await drawn(opened(page))).toMatchSnapshot("empty");
  });
});

const FORMS = ["Add label", "Add invite link", "Add member without an account", "Edit member", "Invite to two42", "Link to account", "Edit About", "Add announcement"];

it.each(FORMS)("draws the iPhone's %s as before at a large text size", async (name) => {
  shell.window = { ...PHONE, fontScale: 2 };
  expect(await drawn(opened(leaderPage(name)))).toMatchSnapshot();
});

it("draws the iPhone's announcement form as before with a time to choose and an error", async () => {
  await drawn(opened(leaderPage("Add announcement")));
  await fireEvent.press(screen.getByText("Schedule"));
  await fireEvent.press(screen.getByLabelText("Schedule announcement"));
  expect(screen.getByText("Enter a title.")).toBeTruthy();
  expect(drawnNow()).toMatchSnapshot();
});

it("draws the iPhone's label with no color as before", async () => {
  await drawn(opened(leaderPage("Add label")));
  await fireEvent.press(screen.getByText("No color"));
  expect(drawnNow()).toMatchSnapshot();
});

it("draws the parts the iPhone's pages show only at times as before", async () => {
  const parts = inGroup(
    <>
      {[true, false].map((ok) => (
        <SettingsNotice key={`settings-${ok}`} notice={{ ok, message: "Group saved." }} />
      ))}
      {[true, false].map((ok) => (
        <ServingNotice key={`serving-${ok}`} result={{ ok, message: "Team saved." }} />
      ))}
      {(["success", "warning", "error"] as const).map((kind) => (
        <PageNotice key={kind} notice={{ kind, text: "Announcement deleted." }} />
      ))}
      <Segmented options={[{ value: "a", label: "Now" }, { value: "b", label: "Later" }]} value="b" onChange={jest.fn()} />
      <MemberSinceFields parts={{ month: "3", day: "40", year: "2020" }} errors={{ month: "Month", day: "Day", year: "Year" }} onChange={jest.fn()} testID="since" />
      <CommentThread
        testID="comment"
        comments={[{ id: "1", writer: "Ava Sampleton", mine: true, time: "2h", body: "Hello", badges: ["Private"], menu: [{ label: "Report comment", run: jest.fn() }] }]}
      >
        <CommentForm max={100} onPost={jest.fn()} onCancel={jest.fn()} />
      </CommentThread>
      <ListDetail wide list={<Text>List</Text>} detail={<DetailPane><Text>Detail</Text></DetailPane>} placeholder="Choose" />
      <ListDetail wide list={<Text>List</Text>} detail={null} placeholder="Choose" />
      <TeamRosterSection teamId={seeded.team} teamName="Team" access="full" leadToggles isPrayerTeam carriesPermissions />
      <EmojiPicker open onClose={jest.fn()} onSelect={jest.fn()} skinTone={0} onSkinToneChange={jest.fn()} load={async () => [{ key: "a", name: "Smileys", icon: "😀", emoji: [{ emoji: "😀", name: "grinning" }] }] as never} />
    </>,
  );
  expect(await drawn(parts)).toMatchSnapshot();
});

it("reads the iPhone's notices as before: the page notice of a write is left to its own role", async () => {
  jest.useFakeTimers();
  const said = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  // React Native's own mock, which still holds what an earlier test's notices said.
  said.mockClear();
  await drawn(
    <>
      <SettingsNotice notice={{ ok: true, message: "Group saved." }} />
      <ServingNotice result={{ ok: true, message: "Team saved." }} />
      <PageNotice notice={{ kind: "success", text: "Announcement deleted." }} />
    </>,
  );
  jest.advanceTimersByTime(600);
  expect(said.mock.calls).toEqual([["Group saved."], ["Team saved."]]);
  jest.useRealTimers();
});
