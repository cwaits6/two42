import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { Alert, BackHandler, StyleSheet, type AlertButton } from "react-native";

import { backend, session } from "@/services";
import { palette } from "@/theme/palette";
import { sheetRequest } from "@/ui/actionSheet.android";

import { drawnNow } from "./firstRunPages.testkit";
import { shell } from "./memberPages.mocks";
import { answering, failing, inGroup, MEMBER_PAGES, open, resetPages, signInMember, waiting } from "./memberPages.testkit";

jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("@/ui/KeyboardSpace", () => jest.requireActual("@/ui/KeyboardSpace.android"));
jest.mock("@/ui/actionSheet", () => jest.requireActual("@/ui/actionSheet.android"));
jest.mock("@/ui/AddFab", () => jest.requireActual("@/ui/AddFab.android"));
jest.mock("@/ui/FormTitle", () => jest.requireActual("@/ui/FormTitle.android"));
jest.mock("./TabHeader", () => jest.requireActual("./TabHeader.android"));
jest.mock("./askToRemove", () => jest.requireActual("./askToRemove.android"));
jest.mock("./showMessage", () => jest.requireActual("./showMessage.android"));
jest.mock("./useCloseForm", () => jest.requireActual("./useCloseForm.android"));
jest.mock("./churchAdmin/dialog", () => jest.requireActual("./churchAdmin/dialog.android"));
jest.mock("@/member/drawer", () => ({ useDrawer: () => ({ open: jest.fn() }) }));
jest.mock("expo-router", () => jest.requireActual("./memberPages.mocks").router);
jest.mock("expo-notifications", () => ({}));
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { version: "1.2.3" } } }));
jest.mock("@/services", () => jest.requireActual("./memberPages.mocks").fixtureServices());
jest.mock("@/member/MemberContext", () => {
  const { shell: now } = jest.requireActual("./memberPages.mocks");
  return { useMember: () => now.member, useViewer: () => now.member.viewer };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => jest.requireActual("./memberPages.mocks").shell.window,
}));
jest.mock("react-native-safe-area-context", () => {
  const insets = { top: 30, bottom: 48, left: 0, right: 0 };
  return {
    SafeAreaInsetsContext: jest.requireActual("react").createContext(insets),
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 360, height: 640 }),
  };
});
jest.mock("@/data/photoLinks", () => ({
  usePhotoLink: (stored: string | null) => (stored ? "file:///photo.jpg" : null),
  photoLinks: { forget: jest.fn(), request: jest.fn() },
}));
jest.mock("@/push/notifications", () => ({
  permission: jest.fn(async () => "granted"),
  syncRegistration: jest.fn(async () => "registered"),
  registeredToken: jest.fn(async () => "token"),
  askAndRegister: jest.fn(),
}));
jest.mock("@/theme/appearanceChoice", () => ({ appearance: { get: () => "system", subscribe: () => () => {}, choose: jest.fn() } }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(), HELP_URL: "help" }));
jest.mock("@/ui/shareTempFile", () => ({ shareTempFile: jest.fn(async () => false) }));
jest.mock("@/ui/reactions/reactionUsage", () => ({ reactionUsage: { forget: jest.fn() } }));
jest.mock("./pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("./saveContact", () => ({ saveContact: jest.fn() }));
jest.mock("./account/shareDataFile", () => ({ shareDataFile: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("./memberPages.mocks").nativeView("image") }));
jest.mock("expo-symbols", () => ({
  SymbolView: jest.requireActual("./memberPages.mocks").nativeView("symbol"),
  unstable_getMaterialSymbolSourceAsync: async () => null,
}));

let mode: jest.SpyInstance;
let alert: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;
let backTaps: Parameters<typeof BackHandler.addEventListener>[1][];

beforeAll(signInMember);
beforeEach(() => {
  resetPages();
  shell.window = { width: 360, height: 640, scale: 2, fontScale: 1 };
  sheetRequest.get()?.answer();
  jest.mocked(session.signOut).mockClear();
  mode = jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("light");
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  backTaps = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, held) => {
    backTaps.push(held);
    return { remove: () => (backTaps = backTaps.filter((one) => one !== held)) };
  });
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => {});
type Drawn = ReturnType<typeof screen.container.queryAll>[number];
const styleOf = (view: Drawn) => StyleSheet.flatten(view.props.style) ?? {};
const above = (view: Drawn): Drawn[] => (view.parent ? [view.parent, ...above(view.parent)] : []);
const sameInBoth = new Set<string>(Object.values(palette.dark));
const lightOnly = Object.values(palette.light).filter((color) => !sameInBoth.has(color));
const expectDark = () => {
  const lines = drawnNow();
  expect(lightOnly.filter((color) => lines.includes(color))).toEqual([]);
  return lines;
};
const labelsIn = (lines: string) => new Set([...lines.matchAll(/"accessibilityLabel":"((?:[^"\\]|\\.)*)"/g)].map(([, label]) => label));
/** Each page as `memberPages.iphone.test.tsx` recorded it. */
const iphone: Record<string, string> = jest.requireActual("./__snapshots__/memberPages.iphone.test.tsx.snap");

/** On the iPhone's Directory alone: Android switches groups in its drawer, holds the contact file in More's sheet, and has no Print. */
const ELSEWHERE_ON_ANDROID = ["Group A. Switch group", "Save everyone to my contacts", "Print"];

describe.each(MEMBER_PAGES)("the Android %s page", (name, page) => {
  it("draws in dark with none of the light colors, in each of its states", async () => {
    mode.mockReturnValue("dark");
    await open(name);
    expect(expectDark()).toContain(palette.dark.paper);
    if (!page.read) return;
    waiting(page.read);
    await open(name);
    expectDark();
    failing(page.read);
    await open(name);
    expectDark();
    if (page.empty === undefined) return;
    answering(page.read, page.empty);
    await open(name);
    expectDark();
  });

  it("has only targets at least 48 dp high, and 48 dp wide where the page does not stretch them", async () => {
    await open(name);
    const targets = screen.container.queryAll(
      (view) =>
        view.props.testID !== "toolbar-button" &&
        (["button", "link", "tab", "checkbox"].includes(view.props.accessibilityRole) || view.type === "TextInput" || /switch/i.test(view.type)),
    );
    for (const target of targets) {
      // A photo's button is as large as the photo.
      if (/^View photo of/.test(target.props.accessibilityLabel)) {
        const photo = target.queryAll((view) => styleOf(view).width !== undefined)[0];
        expect([72, 96, "100%"]).toContain(styleOf(photo).width);
        continue;
      }
      const { minHeight = 0, height = 0, minWidth = 0, width = 0, flexGrow, flexDirection } = styleOf(target);
      const named = [target.props.accessibilityLabel ?? target.props.testID];
      expect([...named, Math.max(Number(minHeight), Number(height)) >= 48]).toEqual([...named, true]);
      // Boxes and rows are as wide as their card, and a tab or a link as its own words.
      if (flexGrow || flexDirection === "row" || target.type === "TextInput" || ["tab", "link"].includes(target.props.accessibilityRole)) continue;
      expect([...named, Math.max(Number(minWidth), Number(width)) >= 48]).toEqual([...named, true]);
    }
  });

  it("gives TalkBack every label the iPhone gives VoiceOver", async () => {
    await open(name);
    const lines = drawnNow();
    const { headerLeft, headerRight } = shell.options as Record<string, (() => React.ReactElement) | undefined>;
    await render(inGroup(<>{headerLeft?.()}{headerRight?.()}</>));
    const here = labelsIn(lines + drawnNow());
    const wanted = labelsIn(iphone[`the iPhone's ${name} is drawn as before: ready 1`]);
    expect([...wanted].filter((label) => !here.has(label))).toEqual(name === "Directory" ? ELSEWHERE_ON_ANDROID : []);
  });
});


const choose = async (label: string) => {
  const { options, answer } = sheetRequest.get()!;
  await act(async () => answer(options.options.indexOf(label)));
  await settle();
};
const spyOn = (name: keyof typeof backend, answer: unknown = { ok: true }) =>
  (jest.spyOn(backend, name as never) as unknown as jest.SpyInstance).mockResolvedValue(answer);
const never = () => new Promise<never>(() => {});
const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));

describe("a question before something is deleted or removed", () => {
  type Question = { page: string; ask: () => Promise<unknown>; title: string; message?: string; confirm: string; write: () => jest.SpyInstance };
  it.each<[string, Question]>([
    ["Sign out", {
      page: "Profile",
      ask: () => {
        spyOn("signOutChoice", "none");
        return press("profile-sign-out");
      },
      title: "Sign out of two42?",
      confirm: "Sign out",
      write: () => jest.mocked(session.signOut) as unknown as jest.SpyInstance,
    }],
    ["Remove from household", {
      page: "Household",
      ask: () => fireEvent.press(screen.getByLabelText("Remove Jack Mockingham")),
      title: "Remove Jack from your household?",
      message: "They won’t be listed with your household in the directory anymore.",
      confirm: "Remove from household",
      write: () => spyOn("removeHouseholdPerson"),
    }],
    ["Dismiss a suggested child", {
      page: "Household",
      ask: () => fireEvent.press(screen.getAllByText("Dismiss")[0]),
      title: "Dismiss",
      message: "two42 won't suggest them again. You can still add them yourself.",
      confirm: "Dismiss",
      write: () => spyOn("dismissSuggestedChild"),
    }],
    ["Remove photo", {
      page: "Edit profile",
      ask: () => fireEvent.press(screen.getByText("Remove photo")),
      title: "Remove your photo?",
      message: "Initials show in its place.",
      confirm: "Remove photo",
      write: () => spyOn("removeOwnPhoto"),
    }],
    ["Delete your account", {
      page: "Delete my account",
      ask: () => press("delete-account-confirm"),
      title: "Delete your account?",
      message: "You can't undo this.",
      confirm: "Delete my account",
      write: () => spyOn("deleteOwnAccount", { kind: "failed", message: "Try again." }),
    }],
    ["Delete a passkey", {
      page: "Passkeys",
      ask: () => press("passkey-delete-0"),
      title: "Delete this passkey?",
      confirm: "Delete passkey",
      write: () => jest.spyOn(backend.passkeys, "delete").mockResolvedValue(true),
    }],
    ["Block", {
      page: "person",
      ask: () => fireEvent.press(screen.getByLabelText("Block Ava")),
      title: "Block Ava?",
      confirm: "Block",
      write: () => spyOn("blockPerson"),
    }],
  ])("is a sheet with a red choice, and only that choice goes ahead: %s", async (_what, { page, ask, title, message, confirm, write }) => {
    await open(page);
    const written = write();
    for (const answer of ["Cancel", confirm]) {
      await ask();
      await settle();
      const { options } = sheetRequest.get()!;
      expect(options.title).toContain(title);
      if (message) expect(options.message).toBe(message);
      expect(options).toMatchObject({ options: [confirm, "Cancel"], destructiveButtonIndex: 0, cancelButtonIndex: 1 });
      expect(written).not.toHaveBeenCalled();
      await choose(answer);
    }
    expect(written).toHaveBeenCalledTimes(1);
    expect(sheetRequest.get()).toBeNull();
  });
});

describe("a message", () => {
  it("closes on Back after a switch that could not be saved, and the switch goes back", async () => {
    spyOn("saveNoticeChoice", { ok: false, message: "Couldn't save that." });
    await open("Notifications");
    const toggle = () => screen.getByTestId("notice-push_new_events");
    const before = toggle().props.on ?? toggle().props.value;
    await fireEvent(toggle(), "valueChange", false);
    await settle();
    expect(alert).toHaveBeenCalledWith("Not saved", "Couldn't save that.", undefined, { cancelable: true });
    expect(toggle().props.on ?? toggle().props.value).toBe(before);
  });

  it("leaves the finished report whether it is closed with OK or with Back", async () => {
    spyOn("reportContent");
    await open("Report");
    await press("report-send");
    await settle();
    const [title, , buttons, options] = alert.mock.lastCall!;
    expect(title).toBe("Thanks. A church admin will look at this.");
    expect(options).toMatchObject({ cancelable: true });
    expect(shell.router.back).not.toHaveBeenCalled();
    options!.onDismiss!();
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    (buttons as AlertButton[])[0].onPress!();
    expect(shell.router.back).toHaveBeenCalledTimes(2);
  });

  it("signs out of a deleted account whether its last message is closed with OK or with Back, and once", async () => {
    answering("deletionReview", { kind: "gone", deleted: true, message: "This account was deleted." });
    await open("Delete my account");
    const [title, , , options] = alert.mock.lastCall!;
    expect(title).toBe("This account was deleted.");
    expect(options).toMatchObject({ cancelable: true });
    await act(async () => options!.onDismiss!());
    await act(async () => options!.onDismiss!());
    expect(session.forgetHere).toHaveBeenCalledTimes(1);
  });
});

describe("the phone's Back", () => {
  const held = () => backTaps.some((tap) => tap({} as never) === true);
  it.each<[string, () => Promise<unknown>]>([
    ["Send feedback", async () => {
      jest.spyOn(backend, "sendFeedback").mockImplementation(never);
      await fireEvent.press(screen.getByLabelText("Send"));
    }],
    ["Delete my account", async () => {
      jest.spyOn(backend, "deleteOwnAccount").mockImplementation(never);
      await press("delete-account-confirm");
      await choose("Delete my account");
    }],
    ["Sign out", async () => {
      jest.mocked(session.signOut).mockImplementationOnce(never);
      await press("sign-out-confirm");
    }],
  ])("waits on %s while its request runs, and not before", async (name, send) => {
    await open(name);
    expect(held()).toBe(false);
    await send();
    await settle();
    expect(held()).toBe(true);
  });

  it("is refused by the router while a report is sent", async () => {
    jest.spyOn(backend, "reportContent").mockImplementation(never);
    await open("Report");
    expect(shell.preventRemove).toBe(false);
    await press("report-send");
    expect(shell.preventRemove).toBe(true);
  });

  it.each([true, false])("closes no second page when a form is saved (still open: %s)", async (stillOpen) => {
    jest.spyOn(backend, "saveHousehold").mockImplementation(async () => {
      if (!stillOpen) await screen.unmount();
      return { ok: true };
    });
    await open("Edit household");
    await fireEvent.changeText(screen.getByLabelText("City"), "Anothertown");
    await fireEvent.press(screen.getByText("Save household"));
    await settle();
    expect(shell.router.back).toHaveBeenCalledTimes(stillOpen ? 1 : 0);
  });
});

it("offers the group's contact file from Directory's More button, after the iPhone's notice", async () => {
  const file = spyOn("groupContactsFile", { ok: false, message: "Couldn't save everyone. Try again." });
  await open("Directory");
  const { headerRight } = shell.options as { headerRight: () => React.ReactElement };
  await render(inGroup(headerRight()));
  await press("more-button");
  expect(sheetRequest.get()!.options.options).toEqual(["Save everyone to my contacts", "Cancel"]);
  await choose("Save everyone to my contacts");
  const [title, , buttons, options] = alert.mock.lastCall!;
  expect(title).toBe("Save everyone to my contacts");
  expect(options).toMatchObject({ cancelable: true });
  expect(file).not.toHaveBeenCalled();
  await act(async () => (buttons as AlertButton[]).find(({ text }) => text === "Save contacts")!.onPress!());
  expect(file).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenLastCalledWith("Couldn't save everyone. Try again.", undefined, undefined, { cancelable: true });
});

describe("the largest text on a small phone", () => {
  beforeEach(() => {
    shell.window = { ...shell.window, fontScale: 2 };
  });
  const SWITCHES = ["new_events", "reminders", "requests", "changes", "host_messages", "answers"];

  it("puts each notification's switches under its words, every one still there", async () => {
    await open("Notifications");
    const switches = () => screen.container.queryAll((view) => /switch/i.test(view.type)).map((view) => view.props.testID ?? view.props.accessibilityLabel);
    const large = switches();
    for (const name of SWITCHES) expect(large).toEqual(expect.arrayContaining([`notice-push_${name}`, `notice-email_${name}`]));
    const row = above(screen.getByText("New events"))[1];
    expect(styleOf(row).flexDirection).toBeUndefined();
    shell.window = { ...shell.window, fontScale: 1 };
    await open("Notifications");
    expect(switches()).toEqual(large);
    expect(styleOf(above(screen.getByText("New events"))[1]).flexDirection).toBe("row");
  });

  it("puts a household row's buttons under the name", async () => {
    await open("Household");
    const words = above(screen.getByText("Jack Mockingham"))[0];
    expect(words.queryAll((view) => view.props.accessibilityLabel === "Remove Jack Mockingham")).toHaveLength(1);
  });

  it.each(["Edit profile", "Edit household", "household member", "household member without an account"])(
    "gives a whole year its room on %s",
    async (name) => {
      await open(name);
      const years = screen.queryAllByLabelText("Year");
      for (const year of years) {
        const cell = above(year).find((view) => styleOf(view).flexBasis !== undefined)!;
        expect(styleOf(cell).flexBasis).toBe(30 + 44 * 2);
      }
      expect(years.length + screen.queryAllByLabelText("Month").length).toBeGreaterThan(0);
    },
  );

  it.each(MEMBER_PAGES.map(([name]) => name).filter((name) => !/^Directory|person|own entry|Report|feedback/.test(name)))(
    "keeps the %s title whole in the top bar",
    async (name) => {
      await open(name);
      // Licenses is drawn here without its route, which names it.
      if (name === "Licenses") return;
      const { title, headerTitle } = shell.options as { title: string; headerTitle: (props: { children: string }) => React.ReactElement };
      await render(headerTitle({ children: title }));
      expect(screen.getByRole("header", { name: title }).props).toMatchObject({ maxFontSizeMultiplier: 1, numberOfLines: 2 });
    },
  );

  it.each([["Report", "Report profile"], ["Send feedback", "Send feedback"]])("moves the %s title onto the page, where its buttons need the bar", async (name, title) => {
    await open(name);
    expect(screen.getAllByRole("header", { name: title })).toHaveLength(1);
  });
});

it.each(["light", "dark"] as const)("draws the search field and the person's menu in the top bar's own %s colors", async (scheme) => {
  mode.mockReturnValue(scheme);
  const { espresso, muted, clayText, paper } = palette[scheme];
  await open("Directory");
  expect(shell.search).toMatchObject({ textColor: espresso, hintTextColor: muted, headerIconColor: clayText });
  await open("person");
  const [bar] = screen.getAllByTestId("toolbar");
  expect(bar.props).toMatchObject({ tintColor: espresso, backgroundColor: paper });
  expect(screen.getByLabelText("Block Ava").props).toMatchObject({ destructive: true });
});

describe("the bar at the bottom of the phone", () => {
  it("is below the end of the filter sheet", async () => {
    await open("Directory filter");
    const scroller = above(screen.getByTestId("filter-done")).find((view) => view.type === "RCTScrollView")!;
    expect(StyleSheet.flatten(scroller.props.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(48 + 16);
  });

  it("is below the end of Licenses", async () => {
    const box = (callback: (...at: number[]) => void) => callback(0, 80, 360, 560);
    const measured = jest.spyOn(ReactNative.View.prototype as unknown as ReactNative.HostInstance, "measureInWindow").mockImplementation(box as never);
    await open("Licenses");
    const page = screen.getByTestId("licenses-list").parent!;
    await fireEvent(page, "layout");
    expect(styleOf(page).paddingBottom).toBe(48);
    measured.mockRestore();
  });
});
