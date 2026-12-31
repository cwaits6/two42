import { fireEvent, screen } from "@testing-library/react-native";
import * as Linking from "expo-linking";
import { StyleSheet } from "react-native";

import MemberLayout from "@/app/(member)/_layout";
import NoGroup from "@/app/(member)/no-group";
import NotificationsIntro from "@/app/(member)/notifications-intro";
import Pending from "@/app/(member)/pending";
import PendingProfile from "@/app/(member)/pending-profile";
import SetupLayout from "@/app/(member)/setup/_layout";
import AddPerson from "@/app/(member)/setup/add-person";
import Contact from "@/app/(member)/setup/contact";
import Gender from "@/app/(member)/setup/gender";
import Household from "@/app/(member)/setup/household";
import AboutYou from "@/app/(member)/setup/index";
import Work from "@/app/(member)/setup/work";
import AuthCallback from "@/app/auth/callback";
import ForgotPassword from "@/app/forgot-password";
import ServingLinkScreen from "@/app/serving-link";
import SetupAccountScreen from "@/app/setup-account";
import SignIn from "@/app/sign-in";
import UpdatePassword from "@/app/update-password";
import { ReadError } from "@/data/backend";
import { JoinGroup } from "@/screens/links/JoinGroup";
import { JoinHousehold } from "@/screens/links/JoinHousehold";
import { backend, session } from "@/services";
import { UpdateScreen } from "@/update/UpdateScreen";
import { Card, PressableCard } from "@/ui/Card";
import { Empty } from "@/ui/States";
import { Screen } from "@/ui/Screen";
import { Stepper } from "@/ui/Stepper";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import {
  addSpouse,
  drawn,
  drawnNow,
  FOUND_HOUSEHOLD,
  inSetup,
  LIVE_GROUP,
  LIVE_HOUSEHOLD,
  NO_HOUSEHOLD,
  PROFILE,
  VIEWER,
} from "./firstRunPages.testkit";

let mockParams: Record<string, string> = {};
let mockMember: object | null = null;
let mockFontScale = 1;
let mockOptions: object | undefined;
jest.mock("expo-router", () => {
  const nothing = () => null;
  const Toolbar = Object.assign(() => null, { Button: nothing });
  return {
    Stack: Object.assign(() => null, {
      Screen: ({ options }: { options?: object }) => {
        mockOptions = options;
        return null;
      },
      Protected: nothing,
      Toolbar,
    }),
    Redirect: nothing,
    useFocusEffect: () => {},
    Link: ({ children, ...props }: { children: unknown }) =>
      jest.requireActual("react").createElement(jest.requireActual("react-native").Text, props, children),
    usePathname: () => "/",
    useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockFontScale }),
}));
jest.mock("expo-image", () => {
  const { createElement } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return { Image: (props: object) => createElement(View, { testID: "image", ...props }) };
});
jest.mock("expo-symbols", () => {
  const { createElement } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return { SymbolView: (props: object) => createElement(View, { testID: "symbol", ...props }) };
});
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
jest.mock("expo-linking", () => ({ useLinkingURL: jest.fn(() => null) }));
jest.mock("expo-notifications", () => ({}));
jest.mock("@/push/notifications", () => ({}));
jest.mock("@/push/routing", () => ({}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/screens/pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(), HELP_URL: "help" }));
jest.mock("@/member/MemberContext", () => {
  const actual = jest.requireActual("@/member/MemberContext");
  return { ...actual, useMember: () => mockMember ?? actual.useMember() };
});
jest.mock("@/services", () => {
  const { createStore } = jest.requireActual("@/shared/store");
  return {
    pushDevices: null,
    activeGroup: {},
    session: {
      ...createStore({ status: "signedOut" }),
      signIn: jest.fn(),
      sendPasswordReset: jest.fn(),
      openAuthLink: jest.fn(),
      takePasswordSignIn: () => false,
    },
    backend: {
      viewer: jest.fn(),
      ownProfile: jest.fn(),
      ownProfileRecords: jest.fn(async () => null),
      auth: { getUser: jest.fn(async () => ({ data: { user: null } })) },
      groupInvite: jest.fn(),
      householdInvite: jest.fn(),
      verifySetupLink: jest.fn(),
      teamGroup: jest.fn(),
      findHouseholds: jest.fn(),
      passkeys: { ready: jest.fn(async () => ({ on: false, can: true })), forgetSignIn: jest.fn() },
      restoreAfterSignIn: jest.fn(async () => {}),
    },
  };
});

const mocked = jest.mocked(backend);
const waiting = () => new Promise<never>(() => {});
const member = (role = VIEWER.role) => ({
  viewer: { ...VIEWER, role },
  groups: [],
  reload: jest.fn(),
  refreshing: false,
});

beforeEach(() => {
  mockParams = {};
  mockMember = member();
  mockFontScale = 1;
  mockOptions = undefined;
  session.set({ status: "signedOut" });
});

// The Android work draws these pages from the same files. The snapshot was taken before it, so a
// difference here is a change to the iPhone's pages. Update it only for a change meant for the iPhone.
describe("the iPhone's signed-out and first-run pages", () => {
  it("draws sign in, with and without an error", async () => {
    expect(await drawn(<SignIn />)).toMatchSnapshot();
    await fireEvent.press(screen.getByTestId("sign-in-submit"));
    expect(drawnNow()).toMatchSnapshot("error");
  });

  it("draws the password pages", async () => {
    expect(await drawn(<ForgotPassword />)).toMatchSnapshot("forgot");
    jest.mocked(session.sendPasswordReset).mockResolvedValue({ ok: true } as never);
    await fireEvent.changeText(screen.getByLabelText("Email"), "riley@example.test");
    await fireEvent.press(screen.getByText("Send link"));
    await screen.findByText("Check your email");
    expect(drawnNow()).toMatchSnapshot("sent");
    expect(await drawn(<UpdatePassword />)).toMatchSnapshot("choose");
  });

  it("draws an emailed link opening, done and expired", async () => {
    expect(await drawn(<AuthCallback />)).toMatchSnapshot("opening");
    jest.mocked(Linking.useLinkingURL).mockReturnValue("two42://auth/callback");
    jest.mocked(session.openAuthLink).mockResolvedValueOnce({ ok: true, next: "emailChanged" } as never);
    expect(await drawn(<AuthCallback />)).toMatchSnapshot("done");
    jest.mocked(session.openAuthLink).mockResolvedValueOnce({ ok: false, message: "This link has expired." } as never);
    expect(await drawn(<AuthCallback />)).toMatchSnapshot("expired");
  });

  it("draws the invite and account links", async () => {
    mocked.groupInvite.mockImplementationOnce(waiting);
    expect(await drawn(<Screen><JoinGroup token="t" /></Screen>)).toMatchSnapshot("loading");
    mocked.groupInvite.mockResolvedValueOnce({ kind: "failed", reference: "ABCD2345" });
    expect(await drawn(<Screen><JoinGroup token="t" /></Screen>)).toMatchSnapshot("failed");
    mocked.groupInvite.mockResolvedValueOnce({ kind: "invalid" });
    expect(await drawn(<Screen><JoinGroup token="t" /></Screen>)).toMatchSnapshot("invalid");
    mocked.groupInvite.mockResolvedValueOnce(LIVE_GROUP);
    expect(await drawn(<Screen><JoinGroup token="t" /></Screen>)).toMatchSnapshot("group");
    mocked.householdInvite.mockResolvedValueOnce(LIVE_HOUSEHOLD);
    expect(await drawn(<Screen><JoinHousehold token="t" /></Screen>)).toMatchSnapshot("household");
    mockParams = { token: "t" };
    mocked.verifySetupLink.mockResolvedValueOnce({ kind: "live", email: "riley@example.test", shareWith: "Sample Organization" } as never);
    expect(await drawn(<SetupAccountScreen />)).toMatchSnapshot("account");
    await fireEvent.press(screen.getByTestId("setup-create"));
    expect(drawnNow()).toMatchSnapshot("account errors");
    session.set({ status: "signedIn", userId: "u1", recovering: false } as never);
    mocked.teamGroup.mockImplementationOnce(waiting);
    mockParams = { team: "b1" };
    expect(await drawn(<ServingLinkScreen />)).toMatchSnapshot("serving");
  });

  it("draws the update screen", async () => {
    expect(await drawn(<UpdateScreen />)).toMatchSnapshot();
  });

  it("draws the pages before setup", async () => {
    session.set({ status: "signedIn", userId: "u1", recovering: false } as never);
    mockMember = null;
    mocked.viewer.mockImplementationOnce(waiting);
    expect(await drawn(<MemberLayout />)).toMatchSnapshot("loading groups");
    mocked.viewer.mockRejectedValueOnce(new ReadError("ABCD2345"));
    expect(await drawn(<MemberLayout />)).toMatchSnapshot("groups failed");
    mockMember = member();
    mocked.ownProfile.mockRejectedValueOnce(new ReadError("ABCD2345"));
    expect(await drawn(<SetupLayout />)).toMatchSnapshot("profile failed");
  });

  it("draws every setup step", async () => {
    expect(await drawn(inSetup(<AboutYou />))).toMatchSnapshot("about you");
    expect(await drawn(inSetup(<Gender />))).toMatchSnapshot("gender");
    expect(await drawn(inSetup(<Contact />))).toMatchSnapshot("contact");
    await drawn(inSetup(<Household />));
    await addSpouse();
    expect(drawnNow()).toMatchSnapshot("household");
    mocked.findHouseholds.mockResolvedValueOnce(FOUND_HOUSEHOLD);
    await drawn(inSetup(<Household />, NO_HOUSEHOLD));
    expect(drawnNow()).toMatchSnapshot("no household");
    await fireEvent.press(screen.getByTestId("setup-find-household"));
    expect(drawnNow()).toMatchSnapshot("household found");
    await fireEvent.press(screen.getByText("Join this household"));
    await fireEvent.press(screen.getByTestId("setup-continue"));
    expect(drawnNow()).toMatchSnapshot("household joined, no relationship");
    expect(await drawn(inSetup(<Work />))).toMatchSnapshot("work");
    mockParams = { relationship: "spouse" };
    expect(await drawn(inSetup(<AddPerson />))).toMatchSnapshot("add a spouse");
    mockParams = { relationship: "child" };
    expect(await drawn(inSetup(<AddPerson />))).toMatchSnapshot("add a child");
  });

  it("draws the pending pages, the page with no group and the notifications introduction", async () => {
    mockMember = member("pending");
    expect(await drawn(<Pending />)).toMatchSnapshot("pending");
    mocked.ownProfile.mockResolvedValueOnce({ profile: PROFILE, email: "riley@example.test" } as never);
    expect(await drawn(<PendingProfile />)).toMatchSnapshot("pending profile");
    mockMember = member();
    expect(await drawn(<NoGroup />)).toMatchSnapshot("no group");
    expect(await drawn(<NotificationsIntro />)).toMatchSnapshot("notifications introduction");
  });

  it("draws the shared controls these pages do not show", async () => {
    const page = (
      <Screen onRefresh={jest.fn()} wide>
        <Card>
          <Text>Card</Text>
        </Card>
        <PressableCard selected>
          <Text>Chosen</Text>
        </PressableCard>
        <Empty message="Nothing yet" action={{ label: "Add", onPress: jest.fn() }} />
        <SwitchRow label="Remind me" detail="An hour before" value onChange={jest.fn()} />
        <Stepper label="Guests" value={1} min={1} onChange={jest.fn()} />
      </Screen>
    );
    expect(await drawn(page)).toMatchSnapshot();
  });
});

// Android lays these out another way for large text. The snapshots are at the default size, so they would not show it.
describe("the iPhone's first-run pages with large text", () => {
  beforeEach(() => {
    mockFontScale = 2;
  });

  it("keep the password rule in its box", async () => {
    mockParams = { token: "t" };
    mocked.verifySetupLink.mockResolvedValueOnce({ kind: "live", email: "riley@example.test", shareWith: null } as never);
    await drawn(<SetupAccountScreen />);
    expect(screen.getByTestId("setup-password").props.placeholder).toBe("At least 8 characters");
    expect(screen.queryByText("At least 8 characters")).toBeNull();
  });

  it("keep the month, day and year boxes at their own width", async () => {
    await drawn(inSetup(<AboutYou />));
    const widths = ["Month", "Day", "Year"].map((label) => {
      let view = screen.getByLabelText(label).parent;
      while (view && StyleSheet.flatten(view.props.style)?.flexBasis === undefined) view = view.parent;
      return StyleSheet.flatten(view?.props.style)?.flexBasis;
    });
    expect(widths).toEqual([90, 90, 90]);
  });

  it("leave the add person title to the native bar", async () => {
    mockParams = { relationship: "other" };
    await drawn(inSetup(<AddPerson />));
    expect(mockOptions).toEqual({ title: "Add someone else" });
  });
});
