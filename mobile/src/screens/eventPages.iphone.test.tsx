import { shell } from "./eventPages.mocks";
import { eachState, EVENT_PAGES, eventPage, opened, settled } from "./eventPages.testkit";

jest.mock("expo-router", () => jest.requireActual("./eventPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("@/services", () => jest.requireActual("./eventPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => {
  const { shell: held } = jest.requireActual("./eventPages.mocks");
  return { useMember: () => held.member, useViewer: () => held.member.viewer };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./eventPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => jest.requireActual("./eventPages.mocks").safeArea({ top: 59, bottom: 34, left: 0, right: 0 }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => "https://example.test/photo.jpg", usePhotoLinkState: () => "https://example.test/photo.jpg" }));
// The greeting goes by the clock of the machine the test runs on.
jest.mock("@/shared/format", () => ({ ...jest.requireActual("@/shared/format"), greeting: () => "Good morning" }));
jest.mock("expo-localization", () => jest.requireActual("./eventPages.mocks").localization);
jest.mock("expo-crypto", () => jest.requireActual("./eventPages.mocks").crypto);
jest.mock("expo-image", () => ({ Image: jest.requireActual("./eventPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./eventPages.mocks").nativeView("symbol") }));
jest.mock("./calendar/EventMap", () => ({ EventMap: jest.requireActual("./eventPages.mocks").nativeView("map") }));
jest.mock("@expo/ui/community/datetime-picker", () => ({
  __esModule: true,
  default: jest.requireActual("./eventPages.mocks").nativeView("date-picker"),
}));

// Each test draws whole pages in every state, which takes long on a busy machine.
jest.setTimeout(60_000);

const PHONE = { width: 390, height: 844, scale: 3, fontScale: 1 };
const IPAD = { width: 1194, height: 834, scale: 2, fontScale: 1 };

beforeEach(() => {
  shell.window = PHONE;
});
afterEach(() => jest.restoreAllMocks());

// The Android work draws these pages from the same files. The snapshots were taken before it, so a
// difference here is a change to the iPhone's pages. Update one only for a change meant for the iPhone.
describe.each(EVENT_PAGES)("the iPhone's %s", (_name, page) => {
  it("is drawn as before", async () => {
    await eachState(page, (state, lines) => expect(lines).toMatchSnapshot(state));
  });
});

const AT_LARGE_TEXT = [
  "Home as a member", "Home for all groups", "an announcement as a leader", "Calendar in List", "an event with questions", "Add event", "Send a message",
];

it.each(AT_LARGE_TEXT)("draws the iPhone's %s as before at a large text size", async (name) => {
  shell.window = { ...PHONE, fontScale: 2 };
  expect(await settled(await opened(eventPage(name)))).toMatchSnapshot();
});

it.each(["Home as a leader", "Announcements as a leader", "Calendar in List", "Calendar in Month"])("draws the iPad's %s as before", async (name) => {
  shell.window = IPAD;
  expect(await settled(await opened(eventPage(name)))).toMatchSnapshot();
});
