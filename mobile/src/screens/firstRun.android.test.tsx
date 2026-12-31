import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { BackHandler, Keyboard, StyleSheet, TextInput, View, type HostInstance, type ScrollViewInstance } from "react-native";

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
import SetupAccountScreen from "@/app/setup-account";
import SignIn from "@/app/sign-in";
import UpdatePassword from "@/app/update-password";
import { ReadError } from "@/data/backend";
import { MemberProvider } from "@/member/MemberContext";
import { SignOut } from "@/screens/account/SignOut";
import { JoinGroup } from "@/screens/links/JoinGroup";
import { JoinHousehold } from "@/screens/links/JoinHousehold";
import { KeyPage } from "@/screens/messages/backup/KeyPage";
import { DeletePasskeysOffer } from "@/screens/passkeys/DeletePasskeysOffer";
import { PasskeyClosed } from "@/screens/passkeys/PasskeyClosed";
import { PasskeyOffer } from "@/screens/passkeys/PasskeyOffer";
import { setupSave } from "@/screens/setupForm";
import { backend, session } from "@/services";
import { palette } from "@/theme/palette";
import { UpdateScreen } from "@/update/UpdateScreen";
import type { KeyboardSpaceProps } from "@/ui/KeyboardSpace";
import { sheetRequest } from "@/ui/actionSheet.android";
import { Screen } from "@/ui/Screen";

import {
  addSpouse,
  draft,
  drawn,
  drawnNow,
  FOUND_HOUSEHOLD,
  inSetup,
  LIVE_GROUP,
  LIVE_HOUSEHOLD,
  NO_HOUSEHOLD,
  PROFILE,
  START,
  VIEWER,
} from "./firstRunPages.testkit";

let mockParams: Record<string, string> = {};
let mockUrl: string | null = null;
let mockViewer: object = {};
let mockSpace: KeyboardSpaceProps | null = null;
let mockWindow = { width: 360, height: 640, scale: 2, fontScale: 1 };
let mockOptions: { title?: string; headerTitle?: (props: { children: string }) => React.ReactElement } = {};
const mockPush = jest.fn();
jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("@/ui/KeyboardSpace", () => {
  const { KeyboardSpace } = jest.requireActual("@/ui/KeyboardSpace.android");
  return {
    KeyboardSpace: (props: KeyboardSpaceProps) => {
      mockSpace = props;
      return <KeyboardSpace {...props} />;
    },
  };
});
jest.mock("@/ui/actionSheet", () => jest.requireActual("@/ui/actionSheet.android"));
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
    Stack: Object.assign(nothing, {
      Screen: ({ options }: { options: typeof mockOptions }) => {
        mockOptions = options;
        return null;
      },
      Toolbar,
    }),
    Redirect: nothing,
    Link: ({ children, ...props }: { children: unknown }) =>
      createElement(jest.requireActual("react-native").Text, { accessibilityRole: "link", ...props }, children),
    useFocusEffect: () => {},
    useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => mockWindow }));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
jest.mock("expo-linking", () => ({ useLinkingURL: () => mockUrl }));
jest.mock("@/push/notifications", () => ({}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/screens/pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(), HELP_URL: "help" }));
jest.mock("@/member/MemberContext", () => ({
  ...jest.requireActual("@/member/MemberContext"),
  useMember: () => ({ viewer: mockViewer, groups: [], reload: jest.fn(), refreshing: false }),
}));
jest.mock("@/services", () => ({
  pushDevices: null,
  session: { ...jest.requireActual("@/shared/store").createStore({ status: "signedOut" }), openAuthLink: jest.fn(), takePasswordSignIn: () => true },
  backend: {
    viewer: jest.fn(),
    ownProfileRecords: jest.fn(async () => null),
    auth: { getUser: jest.fn(async () => ({ data: { user: null } })) },
    ownProfile: jest.fn(), groupInvite: jest.fn(), householdInvite: jest.fn(), verifySetupLink: jest.fn(),
    findHouseholds: jest.fn(), addOwnHousehold: jest.fn(), finishSetup: jest.fn(), signOutChoice: jest.fn(async () => "lock"),
    passkeys: { ready: jest.fn(async () => ({ on: true, can: true })), claimOffer: jest.fn(async () => true), add: jest.fn(), state: jest.fn() },
  },
}));

const mocked = jest.mocked(backend);
const PASSKEY = { id: "p1", name: null, createdAt: "2027-01-02T15:00:00Z", lastUsedAt: null, opensBackup: true };
const mode = jest.spyOn(ReactNative, "useColorScheme");

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockUrl = null;
  mockViewer = { role: "pending" };
  mockSpace = null;
  mockWindow = { width: 360, height: 640, scale: 2, fontScale: 1 };
  mode.mockReturnValue("light");
  mocked.ownProfile.mockResolvedValue({ profile: PROFILE, email: "riley@example.test" } as never);
  mocked.groupInvite.mockResolvedValue(LIVE_GROUP);
  mocked.householdInvite.mockResolvedValue(LIVE_HOUSEHOLD);
  jest.mocked(session.openAuthLink).mockResolvedValue({ ok: false, message: "This link has expired." } as never);
  mocked.passkeys.state.mockResolvedValue({ passkeys: [PASSKEY], deletedOpensBackup: false, offerDue: false });
  mocked.verifySetupLink.mockResolvedValue({ kind: "live", email: "riley@example.test", shareWith: "Sample Organization" } as never);
});

const waiting = () => new Promise<never>(() => {});
const expiredLink = () => {
  mockUrl = "two42://auth/callback";
  return <AuthCallback />;
};
const beforeGroups = (read: () => Promise<never>) => {
  mocked.viewer.mockImplementation(read);
  return <MemberProvider>{null}</MemberProvider>;
};
const beforeSetup = (read: () => Promise<never>) => {
  mockViewer = VIEWER;
  mocked.ownProfile.mockImplementation(read);
  return <SetupLayout />;
};
const failing = () => Promise.reject(new ReadError("ABCD2345"));

type Page = {
  page: () => React.ReactElement;
  params?: Record<string, string>;
  /** How many boxes to type in, switches, and other controls the page draws. */
  fields?: number;
  switches?: number;
  controls?: number;
};
const PAGES: [name: string, page: Page][] = [
  ["sign in", { page: () => <SignIn />, fields: 2, controls: 5 }],
  ["forgot password", { page: () => <ForgotPassword />, fields: 1, controls: 2 }],
  ["choose a new password", { page: () => <UpdatePassword />, fields: 2, controls: 1 }],
  ["an emailed link opening", { page: () => <AuthCallback /> }],
  ["an expired link", { page: expiredLink, controls: 1 }],
  ["account setup", { page: () => <SetupAccountScreen />, params: { token: "t" }, fields: 3, switches: 1, controls: 3 }],
  ["group invite", { page: () => <Screen><JoinGroup token="t" /></Screen>, fields: 2, controls: 2 }],
  ["household invite", { page: () => <Screen><JoinHousehold token="t" /></Screen>, fields: 3, controls: 2 }],
  ["update", { page: () => <UpdateScreen />, controls: 1 }],
  ["loading groups", { page: () => beforeGroups(waiting) }],
  ["groups failed", { page: () => beforeGroups(failing), controls: 2 }],
  ["loading profile", { page: () => beforeSetup(waiting) }],
  ["profile failed", { page: () => beforeSetup(failing), controls: 2 }],
  ["about you", { page: () => inSetup(<AboutYou />), fields: 6, controls: 3 }],
  ["gender", { page: () => inSetup(<Gender />), controls: 4 }],
  ["contact", { page: () => inSetup(<Contact />), fields: 1, switches: 1, controls: 2 }],
  ["household", { page: () => inSetup(<Household />), controls: 5 }],
  ["add person", { page: () => inSetup(<AddPerson />), params: { relationship: "child" }, fields: 4 }],
  ["work", { page: () => inSetup(<Work />), fields: 2, controls: 1 }],
  ["pending", { page: () => <Pending />, controls: 4 }],
  ["pending profile", { page: () => <PendingProfile /> }],
  ["no group", { page: () => <NoGroup />, controls: 2 }],
  ["sign out", { page: () => <SignOut userId="u1" onCancel={jest.fn()} onBusy={jest.fn()} />, switches: 1, controls: 2 }],
  ["notifications introduction", { page: () => <NotificationsIntro />, controls: 2 }],
  ["passkey offer", { page: () => <PasskeyOffer viewer={null}>{null}</PasskeyOffer>, controls: 2 }],
  ["passkey that opens no backup", { page: () => <PasskeyClosed viewer={VIEWER} onDone={jest.fn()} />, controls: 2 }],
  ["Messages key", { page: () => <KeyPage messagesKey="ABCDEFGHJKLMNPQRSTUVWXYZ" onKept={jest.fn()} onDone={jest.fn()} />, controls: 3 }],
  ["passkeys to delete", { page: () => <Screen><DeletePasskeysOffer onDone={jest.fn()} /></Screen>, controls: 2 }],
];

type Drawn = ReturnType<typeof screen.container.queryAll>[number];
const styleOf = (view: Drawn) => StyleSheet.flatten(view.props.style) ?? {};
const inputs = () => screen.container.queryAll((view) => view.type === "TextInput");
const above = (view: Drawn): Drawn[] => (view.parent ? [view.parent, ...above(view.parent)] : []);

describe.each(PAGES)("the Android %s page", (_name, { page, params = {}, fields = 0, switches = 0, controls = 0 }) => {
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

  it("has only targets at least 48 dp high, and 48 dp wide where the page does not stretch them", async () => {
    mockParams = params;
    await drawn(page());
    const toggles = screen.container.queryAll((view) => /switch/i.test(view.type));
    const others = screen.container.queryAll((view) => ["button", "link", "tab"].includes(view.props.accessibilityRole));
    expect([inputs().length, toggles.length, others.length]).toEqual([fields, switches, controls]);
    for (const target of [...inputs(), ...toggles, ...others]) {
      const { minHeight = 0, height = 0 } = styleOf(target);
      expect(Math.max(Number(minHeight), Number(height))).toBeGreaterThanOrEqual(48);
    }
    // Boxes, tabs and rows are as wide as their card, and the sign-in page's link is a sentence.
    const wide = (view: Drawn) =>
      view.props.accessibilityRole === "tab" || view.props.href === "/forgot-password" || styleOf(view).flexDirection === "row";
    for (const target of [...toggles, ...others.filter((view) => !wide(view))]) {
      expect(styleOf(target).minWidth).toBeGreaterThanOrEqual(48);
    }
  });
});

/** Left out, each of these is drawn in Android's own teal, or in black on white. */
it.each(["light", "dark"] as const)("draws Android's switch, cursor and refresh spinner in the app's %s colors", async (scheme) => {
  mode.mockReturnValue(scheme);
  const { card, clay, clayText, clayTint, white } = palette[scheme];
  await drawn(inSetup(<Contact />));
  const [toggle] = screen.container.queryAll((view) => /switch/i.test(view.type));
  expect(toggle.props).toMatchObject({ thumbTintColor: white, trackColorForTrue: clay });
  expect(inputs()[0].props).toMatchObject({ cursorColor: clayText, selectionHandleColor: clayText, selectionColor: clayTint });

  await drawn(<PendingProfile />);
  const [scroller] = screen.container.queryAll((view) => view.type === "RCTScrollView");
  expect(scroller.props.refreshControl.props).toMatchObject({ colors: [clay], progressBackgroundColor: card });
});

/** The page's own scroll view must hold what is on it, and grow with it, or the largest text runs off a small phone. */
it.each([
  ["an emailed link opening", "Opening your link…"],
  ["an expired link", "Link expired"],
  ["update", "To keep using two42, update to the latest version"],
  ["loading groups", "Loading your groups"],
  ["groups failed", "Try again"],
  ["loading profile", "Loading your profile"],
  ["profile failed", "Try again"],
  ["notifications introduction", "Stay in the loop"],
])("scrolls the Android %s page", async (name, words) => {
  await drawn(PAGES.find(([known]) => known === name)![1].page());
  const shown = screen.queryByText(words) ?? screen.getByLabelText(words);
  const scroller = above(shown).find((view) => view.type === "RCTScrollView");
  expect(StyleSheet.flatten(scroller?.props.contentContainerStyle)).toMatchObject({ flexGrow: 1 });
});

describe.each(PAGES.filter(([, { fields }]) => fields))("the keyboard on the Android %s page", (_name, { page, params = {} }) => {
  afterEach(() => jest.restoreAllMocks());

  it("ends the page above it and scrolls the field being typed in into view", async () => {
    mockParams = params;
    const shown: ((event: object) => void)[] = [];
    jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, listener: (event: object) => void) => {
      if (name === "keyboardDidShow") shown.push(listener);
      return { remove: jest.fn() };
    }) as unknown as typeof Keyboard.addListener);
    const at = (y: number, height: number) => (callback: (...box: number[]) => void) => callback(0, y, 360, height);
    jest.spyOn(View.prototype as unknown as HostInstance, "measureInWindow").mockImplementation(at(80, 560) as never);
    await drawn(page());

    const scroll = mockSpace!.scroll!.current as ScrollViewInstance;
    const content = { parentElement: null, measureInWindow: at(80, 1500) };
    const scrollTo = jest.fn();
    Object.assign(scroll, { scrollTo, getInnerViewRef: () => content });
    jest
      .spyOn(TextInput.State, "currentlyFocusedInput")
      .mockReturnValue({ parentElement: content, measureInWindow: at(500, 56) } as unknown as HostInstance);
    await act(async () => shown.forEach((listener) => listener({ endCoordinates: { screenY: 400 } })));

    expect(scrollTo).toHaveBeenCalledWith({ y: 500 + 56 + 16 - 400, animated: true });
    for (const field of inputs()) {
      const [scroller, ...outside] = above(field).slice(above(field).findIndex((view) => view.type === "RCTScrollView"));
      expect(scroller.type).toBe("RCTScrollView");
      expect(outside.map((view) => styleOf(view).paddingBottom)).toContain(80 + 560 - 400);
    }
  });
});

describe("the largest text on a small Android phone", () => {
  const at = (fontScale: number) => {
    mockWindow = { width: 360, height: 640, scale: 2, fontScale };
  };
  beforeEach(() => at(2));

  // What a card leaves its boxes on that phone, and what four digits and the box's own padding need.
  const ROOM = 360 - 2 * 16 - 2 * 16;
  const GAP = 8;
  it.each([1, 1.3, 1.5, 1.6, 2])("shows a whole year in its box at %s times the size", async (fontScale) => {
    at(fontScale);
    await drawn(inSetup(<AboutYou />));
    const year = above(screen.getByLabelText("Year")).find((view) => styleOf(view).flexBasis !== undefined)!;
    const basis = Number(styleOf(year).flexBasis);
    expect(basis).toBe(fontScale < 1.4 ? 90 : Math.ceil(30 + 44 * fontScale));
    const across = Math.floor((ROOM + GAP) / (basis + GAP));
    expect(across).toBeGreaterThanOrEqual(1);
    expect((ROOM - GAP * (across - 1)) / across).toBeGreaterThanOrEqual(26 + 44 * fontScale);
  });

  it.each([
    ["account setup", <SetupAccountScreen key="setup" />],
    ["household invite", <Screen key="join"><JoinHousehold token="t" /></Screen>],
  ])("wraps the email nobody can edit on the %s page", async (_name, page) => {
    mockParams = { token: "t" };
    await drawn(page);
    const email = screen.getByLabelText("Email");
    expect(email.props).toMatchObject({ editable: false, multiline: true });
    expect(styleOf(email).minHeight).toBeLessThan(120);
  });

  it("puts the password rule under its box, where it wraps", async () => {
    mockParams = { token: "t" };
    at(1);
    await drawn(<SetupAccountScreen />);
    expect(screen.getByTestId("setup-password").props.placeholder).toBe("At least 8 characters");
    expect(screen.queryByText("At least 8 characters")).toBeNull();
    at(2);
    await drawn(<SetupAccountScreen />);
    expect(screen.getByTestId("setup-password").props.placeholder).toBeUndefined();
    expect(screen.getByText("At least 8 characters")).toBeTruthy();
  });

  it("keeps the add person title whole between Cancel and Add", async () => {
    mockParams = { relationship: "other" };
    await drawn(inSetup(<AddPerson />));
    expect(mockOptions.title).toBe("Add someone else");
    const Title = mockOptions.headerTitle!;
    await drawn(<Title>{mockOptions.title!}</Title>);
    expect(screen.getByRole("header", { name: "Add someone else" }).props).toMatchObject({ maxFontSizeMultiplier: 1, numberOfLines: 2 });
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

describe("joining a household in Android's first-run setup", () => {
  async function join() {
    mocked.findHouseholds.mockResolvedValue(FOUND_HOUSEHOLD);
    await drawn(inSetup(<Household />, NO_HOUSEHOLD));
    await fireEvent.press(screen.getByTestId("setup-find-household"));
    await fireEvent.press(screen.getByText("Join this household"));
  }

  it("draws the relationship and its error in dark with none of the light colors", async () => {
    mode.mockReturnValue("dark");
    await join();
    await fireEvent.press(screen.getByTestId("setup-continue"));
    expect(screen.getByText("Choose your relationship.")).toHaveStyle({ color: palette.dark.danger });
    const lines = drawnNow();
    const same = new Set(Object.values(palette.dark));
    expect(Object.values(palette.light).filter((color) => !same.has(color) && lines.includes(color))).toEqual([]);
  });

  it("draws the family question, with one side chosen, in dark with none of the light colors", async () => {
    mode.mockReturnValue("dark");
    mocked.findHouseholds.mockResolvedValue(FOUND_HOUSEHOLD);
    mocked.addOwnHousehold.mockResolvedValue({ ok: true, id: "h2" });
    await drawn(inSetup(<Household />, NO_HOUSEHOLD));
    await fireEvent.press(screen.getByTestId("setup-find-household"));
    await fireEvent.press(screen.getByText("I have my own household"));
    await fireEvent.press(screen.getByTestId("family-choice-ava-parent"));
    expect(screen.getByTestId("family-choice-ava-parent")).toHaveStyle({ backgroundColor: palette.dark.clay });
    expect(screen.getByTestId("family-choice-ava-child")).toHaveStyle({ backgroundColor: palette.dark.sunken });
    const lines = drawnNow();
    const same = new Set(Object.values(palette.dark));
    expect(Object.values(palette.light).filter((color) => !same.has(color) && lines.includes(color))).toEqual([]);
  });

  it("asks for the relationship in the app's own sheet, and keeps the one chosen", async () => {
    await join();
    await fireEvent.press(screen.getByTestId("relationship-choice"));
    const { options, answer } = sheetRequest.get()!;
    expect(options.title).toBe("Relationship");
    await act(async () => answer());
    expect(draft.current!.household!.relationship).toBeNull();
    await fireEvent.press(screen.getByTestId("relationship-choice"));
    await act(async () => sheetRequest.get()!.answer(options.options.indexOf("Spouse")));
    expect(saved().profile).toMatchObject({ family_id: "h1", relationship: "spouse" });
  });

  it("holds the phone's Back only while Finish setup is saving", async () => {
    const held = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
    const listen = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, handler) => {
      held.add(handler);
      return { remove: () => held.delete(handler) };
    });
    let fail!: () => void;
    mocked.finishSetup.mockReturnValue(
      new Promise((resolve) => {
        fail = () => resolve({ ok: false, message: "Try again.", profileSaved: false, peopleSaved: false } as never);
      }),
    );
    await drawn(inSetup(<Work />));
    expect(held.size).toBe(0);
    // Awaited, the press would wait for the save it starts.
    const pressed = fireEvent.press(screen.getByTestId("setup-finish"));
    await waitFor(() => expect(held.size).toBe(1));
    expect([...held].map((back) => back({} as never))).toEqual([true]);
    await act(async () => {
      fail();
      await pressed;
    });
    await waitFor(() => expect(held.size).toBe(0));
    listen.mockRestore();
  });

  it("holds the phone's Back after the save too, until the wait for the member read ends", async () => {
    jest.useFakeTimers();
    const held = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
    const listen = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, handler) => {
      held.add(handler);
      return { remove: () => held.delete(handler) };
    });
    try {
      mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
      await drawn(inSetup(<Work />));
      await fireEvent.press(screen.getByTestId("setup-finish"));
      expect(mocked.finishSetup).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(9_999);
      });
      expect(screen.getByText("Saving…")).toBeTruthy();
      expect([...held].map((back) => back({} as never))).toEqual([true]);
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(held.size).toBe(0);
    } finally {
      listen.mockRestore();
      jest.useRealTimers();
    }
  });
});

function saved() {
  const { fields, profile, locks, household, people, stored, anniversary } = draft.current!;
  return setupSave(fields, profile, locks, household!, people, stored, anniversary);
}
