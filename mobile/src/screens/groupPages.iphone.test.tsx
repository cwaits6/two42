import { drawn } from "./firstRunPages.testkit";
import { shell } from "./groupPages.mocks";
import { answering, failing, groupPage, GROUP_PAGES, opened, waiting } from "./groupPages.testkit";

jest.mock("expo-router", () => jest.requireActual("./groupPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("@/services", () => jest.requireActual("./groupPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => {
  const { shell: held } = jest.requireActual("./groupPages.mocks");
  return { useMember: () => held.member, useViewer: () => held.member.viewer };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./groupPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1", getRandomValues: (a: Uint32Array) => a.fill(7) }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("./groupPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./groupPages.mocks").nativeView("symbol") }));
jest.mock("@expo/ui/swift-ui", () => {
  const { nativeView } = jest.requireActual("./groupPages.mocks");
  return { Host: nativeView("host"), ColorPicker: nativeView("color-picker") };
});
jest.mock("@expo/ui/community/datetime-picker", () => ({
  __esModule: true,
  default: jest.requireActual("./groupPages.mocks").nativeView("date-picker"),
}));

const PHONE = { width: 390, height: 844, scale: 3, fontScale: 1 };

beforeEach(() => {
  shell.window = PHONE;
});
afterEach(() => jest.restoreAllMocks());

// The Android work draws these pages from the same files. The snapshots were taken before it, so a
// difference here is a change to the iPhone's pages. Update one only for a change meant for the iPhone.
describe.each(GROUP_PAGES)("the iPhone's %s", (_name, page) => {
  it("is drawn as before", async () => {
    expect(await drawn(await opened(page))).toMatchSnapshot("ready");
    if (!page.read) return;
    const states: [string, () => unknown][] = [
      ["loading", () => waiting(page.read!)],
      ["failed", () => failing(page.read!)],
    ];
    if (page.empty !== undefined) states.push(["empty", () => answering(page.read!, page.empty)]);
    for (const [state, answer] of states) {
      // Before the read is held, since some pages take what they open from the same read.
      const element = await opened(page);
      answer();
      expect(await drawn(element)).toMatchSnapshot(state);
      jest.restoreAllMocks();
    }
  });
});

const AT_LARGE_TEXT = [
  "Switch group", "About", "Find a group", "Request a group", "Request", "a team as its lead", "a team with requests", "Team settings",
  "Edit team", "Team members", "Supper club as a member", "Move supper", "Rotation", "Tables", "Add rotation", "Sign someone up",
  "Lessons", "a lesson", "Add lesson", "Add series", "Give as its leader", "Review fund", "serving cards", "supper card",
];

it.each(AT_LARGE_TEXT)("draws the iPhone's %s as before at a large text size", async (name) => {
  shell.window = { ...PHONE, fontScale: 2 };
  expect(await drawn(await opened(groupPage(name)))).toMatchSnapshot();
});
