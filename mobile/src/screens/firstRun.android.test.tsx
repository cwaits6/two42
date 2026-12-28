import { fireEvent, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { StyleSheet, TextInput } from "react-native";

import NoGroup from "@/app/(member)/no-group";
import NotificationsIntro from "@/app/(member)/notifications-intro";
import Pending from "@/app/(member)/pending";
import PendingProfile from "@/app/(member)/pending-profile";
import AddPerson from "@/app/(member)/setup/add-person";
import Contact from "@/app/(member)/setup/contact";
import Gender from "@/app/(member)/setup/gender";
import Household from "@/app/(member)/setup/household";
import AboutYou from "@/app/(member)/setup/index";
import Work from "@/app/(member)/setup/work";
import AuthCallback from "@/app/auth/callback";
import ForgotPassword from "@/app/forgot-password";
import SetupAccountScreen from "@/app/setup-account";
import SignIn from "@/app/sign-in";
import UpdatePassword from "@/app/update-password";
import { JoinGroup } from "@/screens/links/JoinGroup";
import { JoinHousehold } from "@/screens/links/JoinHousehold";
import { setupSave } from "@/screens/setupForm";
import { backend } from "@/services";
import { palette } from "@/theme/palette";
import { UpdateScreen } from "@/update/UpdateScreen";
import { Screen } from "@/ui/Screen";

import { addSpouse, draft, drawn, inSetup, LIVE_GROUP, LIVE_HOUSEHOLD, PROFILE, START } from "./firstRunPages.testkit";

let mockParams: Record<string, string> = {};
const mockPush = jest.fn();
jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("@/ui/KeyboardSpace", () => jest.requireActual("@/ui/KeyboardSpace.android"));
jest.mock("@/ui/PageBody", () => jest.requireActual("@/ui/PageBody.android"));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return {
    SafeAreaView: View,
    useSafeAreaInsets: () => ({ top: 30, bottom: 24, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 360, height: 640 }),
  };
});
jest.mock("expo-router", () => {
  const { createElement } = jest.requireActual("react");
  const nothing = () => null;
  const Toolbar = Object.assign(({ children }: { children: unknown }) => children, {
    Button: ({ children, onPress }: { children: string; onPress: () => void }) =>
      createElement(jest.requireActual("react-native").Text, { onPress }, children),
  });
  return {
    Stack: Object.assign(nothing, { Screen: nothing, Toolbar }),
    Redirect: nothing,
    Link: ({ children, ...props }: { children: unknown }) =>
      createElement(jest.requireActual("react-native").Text, { accessibilityRole: "link", ...props }, children),
    useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
jest.mock("expo-linking", () => ({ useLinkingURL: () => null }));
jest.mock("@/push/notifications", () => ({}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/screens/pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(), HELP_URL: "help" }));
jest.mock("@/member/MemberContext", () => ({
  useMember: () => ({ viewer: { role: "pending" }, groups: [], reload: jest.fn(), refreshing: false }),
}));
jest.mock("@/services", () => ({
  pushDevices: null,
  session: jest.requireActual("@/shared/store").createStore({ status: "signedOut" }),
  backend: { ownProfile: jest.fn(), groupInvite: jest.fn(), householdInvite: jest.fn(), verifySetupLink: jest.fn() },
}));

const mocked = jest.mocked(backend);
const mode = jest.spyOn(ReactNative, "useColorScheme");

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mode.mockReturnValue("light");
  mocked.ownProfile.mockResolvedValue({ profile: PROFILE, email: "riley@example.test" } as never);
  mocked.groupInvite.mockResolvedValue(LIVE_GROUP);
  mocked.householdInvite.mockResolvedValue(LIVE_HOUSEHOLD);
  mocked.verifySetupLink.mockResolvedValue({ kind: "live", email: "riley@example.test", shareWith: "Sample Organization" } as never);
});

const PAGES: [name: string, page: () => React.ReactElement, params?: Record<string, string>][] = [
  ["sign in", () => <SignIn />],
  ["forgot password", () => <ForgotPassword />],
  ["choose a new password", () => <UpdatePassword />],
  ["an emailed link", () => <AuthCallback />],
  ["account setup", () => <SetupAccountScreen />, { token: "t" }],
  ["group invite", () => <Screen><JoinGroup token="t" /></Screen>],
  ["household invite", () => <Screen><JoinHousehold token="t" /></Screen>],
  ["update", () => <UpdateScreen />],
  ["about you", () => inSetup(<AboutYou />)],
  ["gender", () => inSetup(<Gender />)],
  ["contact", () => inSetup(<Contact />)],
  ["household", () => inSetup(<Household />)],
  ["add person", () => inSetup(<AddPerson />), { relationship: "child" }],
  ["work", () => inSetup(<Work />)],
  ["pending", () => <Pending />],
  ["pending profile", () => <PendingProfile />],
  ["no group", () => <NoGroup />],
  ["notifications introduction", () => <NotificationsIntro />],
];

describe.each(PAGES)("the Android %s page", (_name, page, params = {}) => {
  it("draws in dark with none of the light colors", async () => {
    mode.mockReturnValue("dark");
    mockParams = params;
    const lines = await drawn(page());
    const same = new Set(Object.values(palette.dark));
    const lightOnly = Object.values(palette.light).filter((color) => !same.has(color));
    // A color in the light list alone would be one the page did not take from the mode.
    expect(lightOnly.filter((color) => lines.includes(color))).toEqual([]);
    expect(lines).toContain(palette.dark.paper);
  });

  it("has only targets at least 48 dp high", async () => {
    mockParams = params;
    await drawn(page());
    const targets = [
      ...["button", "link", "tab", "switch"].flatMap((role) => screen.queryAllByRole(role as "button")),
      ...screen.queryAllByLabelText(/^(Month|Day|Year|Email|Name|Password|First name \*)$/).filter((field) => field.props.onChangeText),
    ];
    for (const target of targets) {
      const { minHeight = 0, height = 0 } = StyleSheet.flatten(target.props.style) ?? {};
      expect(Math.max(minHeight, height)).toBeGreaterThanOrEqual(48);
    }
  });
});

describe("Birthday and Anniversary in Android's first-run setup", () => {
  const box = (label: string) => screen.queryByLabelText(label);
  const boxes = () => ["Month", "Day", "Year"].map((label) => box(label)?.props.keyboardType);

  it("are typed boxes with a number keyboard, whose action key goes through them in order", async () => {
    await drawn(inSetup(<AboutYou />));
    expect(boxes()).toEqual(["number-pad", "number-pad", "number-pad"]);
    expect(["Month", "Day", "Year"].map((label) => box(label)?.props.returnKeyType)).toEqual(["next", "next", "done"]);
    const focus = jest.spyOn((TextInput as unknown as { prototype: { focus: () => void } }).prototype, "focus");
    const focused = () => (focus.mock.contexts as unknown as { props: { accessibilityLabel: string } }[]).map((field) => field.props.accessibilityLabel);
    await fireEvent(box("Month")!, "submitEditing");
    expect(focused()).toEqual(["Day"]);
    await fireEvent(box("Day")!, "submitEditing");
    expect(focused()).toEqual(["Day", "Year"]);
  });

  it("leave a child's year out", async () => {
    mockParams = { relationship: "child" };
    await drawn(inSetup(<AddPerson />));
    expect(boxes()).toEqual(["number-pad", "number-pad", undefined]);
    expect(box("Day")!.props.returnKeyType).toBe("done");
  });

  it("continue with a birthday that has no year, and save none", async () => {
    await drawn(inSetup(<AboutYou />, { ...START, profile: { ...PROFILE, birth_month: null, birth_day: null } }));
    await fireEvent.changeText(box("Month")!, "7");
    await fireEvent.changeText(box("Day")!, "9");
    await fireEvent.press(screen.getByTestId("setup-continue"));
    expect(mockPush).toHaveBeenCalledWith("/setup/gender");
    expect(saved().profile).toMatchObject({ birth_month: 7, birth_day: 9, birth_year: null });
  });

  it("continue with an anniversary that has no year, and save none", async () => {
    await drawn(inSetup(<Household />));
    await addSpouse();
    expect(boxes()).toEqual(["number-pad", "number-pad", "number-pad"]);
    await fireEvent.changeText(box("Month")!, "6");
    await fireEvent.changeText(box("Day")!, "12");
    await fireEvent.press(screen.getByTestId("setup-continue"));
    expect(mockPush).toHaveBeenCalledWith("/setup/work");
    expect(saved()).toMatchObject({ anniversary: { anniversary_month: 6, anniversary_day: 12, anniversary_year: null } });
  });
});

function saved() {
  const { fields, profile, locks, household, people, stored, anniversary } = draft.current!;
  return setupSave(fields, profile, locks, household!.id, people, stored, anniversary);
}
