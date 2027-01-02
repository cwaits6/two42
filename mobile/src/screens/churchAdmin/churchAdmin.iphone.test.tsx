import { fireEvent, screen } from "@testing-library/react-native";
import { ActionSheetIOS } from "react-native";

import { backend } from "@/services";

import { drawn, drawnNow } from "../firstRunPages.testkit";
import { ADMIN, ADMIN_PAGES, answerReads, MEMBER, SAM } from "./adminPages.testkit";

const mockViewer = ADMIN;
let mockParams: Record<string, string> = {};
let mockFontScale = 1;
jest.mock("expo-router", () => {
  const { createElement } = jest.requireActual("react");
  const { Text, View } = jest.requireActual("react-native");
  // Drawn, so a page's title, its bar's buttons and its search field are in the snapshot too.
  const bar = (testID: string) => (props: object) => createElement(View, { testID, ...props });
  const button = ({ children, ...props }: { children?: string }) => createElement(Text, { testID: "bar-button", ...props }, children);
  const Toolbar = Object.assign(bar("toolbar"), { Button: button, Menu: bar("bar-menu"), MenuAction: button });
  return {
    Stack: Object.assign(() => null, { Screen: bar("screen-options"), Toolbar }),
    Redirect: () => null,
    useFocusEffect: () => {},
    useIsFocused: () => true,
    useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockFontScale }),
}));
jest.mock("expo-symbols", () => {
  const { createElement } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return { SymbolView: (props: object) => createElement(View, { testID: "symbol", ...props }) };
});
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/screens/pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/member/MemberContext", () => ({
  useViewer: () => mockViewer,
  useMember: () => ({ viewer: mockViewer, groups: [{ groupId: "g1", name: "Group A" }], reload: jest.fn() }),
}));
jest.mock("./csvFile", () => ({ pickCsvFile: jest.fn() }));
jest.mock("@/services", () => {
  const held: Record<string, jest.Mock> = {};
  return { activeGroup: {}, backend: new Proxy(held, { get: (_backend, name: string) => (held[name] ??= jest.fn()) }) };
});

beforeEach(() => {
  mockParams = {};
  mockFontScale = 1;
  answerReads();
});

/** The native bar draws each title. The snapshot leaves functions out, so it can't show a page that gives the bar a title of its own. */
const expectNativeTitle = () => {
  for (const bar of screen.queryAllByTestId("screen-options")) expect(bar.props.options).not.toHaveProperty("headerTitle");
};

// The Android work draws these pages from the same files. The snapshot was taken before it, so a
// difference here is a change to the iPhone's pages. Update it only for a change meant for the iPhone.
describe("the iPhone's church admin pages", () => {
  it.each(ADMIN_PAGES)("draws %s", async (_name, { page, params = {}, reads, then }) => {
    mockParams = params;
    reads?.();
    await drawn(page());
    expectNativeTitle();
    await then?.();
    expectNativeTitle();
    expect(drawnNow()).toMatchSnapshot();
  });

  it.each([
    ["edit household", "Edit household"],
    ["edit someone in a household", "Edit"],
  ])("leaves the title to the native bar while %s loads", async (name, title) => {
    const [, { page, params = {} }] = ADMIN_PAGES.find(([each]) => each === name)!;
    mockParams = params;
    jest.mocked(backend.adminHousehold).mockImplementation(() => new Promise<never>(() => {}));
    await drawn(page());
    expect(screen.getByTestId("screen-options").props.options).toEqual({ title });
  });

  it("keeps the waiting requests in their pill at a large text size", async () => {
    mockFontScale = 2;
    const [, { page }] = ADMIN_PAGES.find(([name]) => name === "church admin")!;
    await drawn(page());
    expect(screen.getByTestId("admin-requests-count")).toHaveTextContent("3 waiting");
  });

  it("draws the question about several people a household lists", async () => {
    jest.mocked(backend.churchMember).mockResolvedValue({ ...MEMBER, hasLogin: false, profile: { ...MEMBER.profile, first_name: "Sam" } });
    const { household } = (await backend.adminHousehold(ADMIN, "h1"))!;
    jest.mocked(backend.adminHousehold).mockResolvedValue({ household, people: [SAM, { ...SAM, id: "f3", relationship: "child" }] });
    const menu = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_options, pick) => pick(1));
    mockParams = { id: "p1" };
    const [, edit] = ADMIN_PAGES.find(([name]) => name === "edit member")!;
    await drawn(edit.page());
    await fireEvent.press(screen.getByTestId("household-choice"));
    await fireEvent.press(screen.getByTestId("relationship-choice"));
    await fireEvent.press(screen.getByText("Save profile"));
    await screen.findByTestId("same-person");
    expect(drawnNow()).toMatchSnapshot();
    menu.mockRestore();
  });
});
