import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { Alert, BackHandler, Dimensions, StyleSheet, type AlertButton } from "react-native";

import { backend, session } from "@/services";
import { palette } from "@/theme/palette";
import { sheetRequest } from "@/ui/actionSheet.android";

import { HOLD_MS, PHOTO_HOLD_MS } from "./holdLimits";
import { PASSKEY_COPY } from "./passkeys/passkeyCopy";
import { pickSquareJpeg } from "./pickPhoto";
import { REPORT_THANKS } from "./ReportContent";
import { drawnNow } from "./firstRunPages.testkit";
import { shell } from "./memberPages.mocks";
import {
  answering,
  AVA,
  CHILD_LOSS,
  failing,
  groupA,
  inGroup,
  JACK,
  MEMBER_PAGES,
  memberPage,
  MOCKINGHAM,
  open,
  opened,
  openListedAdult,
  openOwnBirthday,
  REFUSED_TAPS,
  REFUSED_UNDER_A_HEADING,
  resetPages,
  SAVED_MESSAGES,
  signInMember,
  SOPHIE,
  viewer,
  waiting,
} from "./memberPages.testkit";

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
jest.mock("./useHoldForm", () => jest.requireActual("./useHoldForm.android"));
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

describe("in dark, a part that a page shows only after a tap or to a leader", () => {
  beforeEach(() => mode.mockReturnValue("dark"));

  it.each([["change-password", "Save password"], ["change-email", "Send confirmation links"]])("has none of the light colors: %s", async (row, send) => {
    await open("Settings");
    await fireEvent.press(screen.getByTestId(row));
    expectDark();
    await fireEvent.press(screen.getByLabelText(send));
    expect(screen.getByText("Couldn't save that.")).toBeTruthy();
    expectDark();
  });

  it("has none of the light colors: a leader's member actions", async () => {
    const { groups } = shell.member;
    shell.member.groups = [{ ...groupA(), isLeader: true }];
    try {
      await open("person");
      expect(screen.getByTestId("member-menu")).toBeTruthy();
      expectDark();
    } finally {
      shell.member.groups = groups;
    }
  });
});

/** Picks a choice in the open sheet, or with null closes it with the phone's Back. */
const choose = async (label: string | null) => {
  const { options, answer } = sheetRequest.get()!;
  await act(async () => answer(label === null ? undefined : options.options.indexOf(label)));
  await settle();
};
const spyOn = (name: keyof typeof backend, answer: unknown = { ok: true }) =>
  (jest.spyOn(backend, name as never) as unknown as jest.SpyInstance).mockResolvedValue(answer);
const never = () => new Promise<never>(() => {});
const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));

/** Two children, so a dismissal that names the wrong one shows. */
const SUGGESTED = ["Emma", "Noah"].map((first_name, i) => ({
  id: `s${i + 1}`, first_name, last_name: "Mockingham", birth_month: 5, birth_day: 9, graduation_year: null,
}));

describe("a question before something is deleted or removed", () => {
  type Question = { page: string | (() => Promise<void>); ask: () => Promise<unknown>; title: string; message?: string; confirm: string; write: () => jest.SpyInstance; sent: () => unknown[] };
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
      sent: () => [{}],
    }],
    ["Remove from household", {
      page: "Household",
      ask: () => fireEvent.press(screen.getByLabelText("Remove Sophie Mockingham")),
      title: "Remove Sophie from your household?",
      message: "They won’t be listed with your household in the directory anymore.",
      confirm: "Remove from household",
      write: () => spyOn("removeHouseholdPerson"),
      sent: () => [viewer(), MOCKINGHAM, SOPHIE, "Sophie"],
    }],
    ["Change to Child", {
      page: openListedAdult,
      ask: async () => {
        await fireEvent.press(screen.getByText("Child"));
        await press("save-household-person");
      },
      title: "Change Jack to Child?",
      message: CHILD_LOSS,
      confirm: "Change to Child",
      write: () => spyOn("saveHouseholdPerson"),
      sent: () => [JACK, expect.objectContaining({ first_name: "Jack", relationship: "child" })],
    }],
    ["Dismiss a suggested child", {
      page: () => {
        answering("suggestedChildren", SUGGESTED);
        return open("Household");
      },
      ask: () => fireEvent.press(screen.getByLabelText("Dismiss Noah Mockingham")),
      title: "Dismiss Noah?",
      message: "two42 won't suggest them again. You can still add them yourself.",
      confirm: "Dismiss",
      write: () => spyOn("dismissSuggestedChild"),
      sent: () => [SUGGESTED[1]],
    }],
    ["Remove photo", {
      page: "Edit profile",
      ask: () => fireEvent.press(screen.getByText("Remove photo")),
      title: "Remove your photo?",
      message: "Initials show in its place.",
      confirm: "Remove photo",
      write: () => spyOn("removeOwnPhoto"),
      sent: () => [viewer()],
    }],
    ["Delete your account", {
      page: "Delete my account",
      ask: () => press("delete-account-confirm"),
      title: "Delete your account?",
      message: "You can't undo this.",
      confirm: "Delete my account",
      write: () => spyOn("deleteOwnAccount", { kind: "failed", message: "Try again." }),
      sent: () => [],
    }],
    ["Delete a passkey", {
      page: "Passkeys",
      ask: () => press("passkey-delete-1"),
      title: "Delete this passkey?",
      message: `${PASSKEY_COPY.deleteBody}\n\n${PASSKEY_COPY.opensBackup}`,
      confirm: "Delete passkey",
      write: () => jest.spyOn(backend.passkeys, "delete").mockResolvedValue(true),
      sent: () => [["k2"]],
    }],
    ["Block", {
      page: "person",
      ask: () => fireEvent.press(screen.getByLabelText("Block Ava")),
      title: "Block Ava?",
      confirm: "Block",
      write: () => spyOn("blockPerson"),
      sent: () => [viewer(), AVA],
    }],
  ])("is a sheet with a red choice, and only that choice goes ahead: %s", async (_what, { page, ask, title, message, confirm, write, sent }) => {
    await (typeof page === "string" ? open(page) : page());
    const written = write();
    for (const answer of ["Cancel", null, confirm]) {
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
    expect(written).toHaveBeenCalledWith(...sent());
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

  it.each(REFUSED_TAPS)("says %s failed, and closes on Back", async (_what, message, tap) => {
    await tap(message);
    expect(alert.mock.calls).toEqual([[message, undefined, undefined, { cancelable: true }]]);
  });

  it.each(REFUSED_UNDER_A_HEADING)("says %s failed under its heading, and closes on Back", async (_what, heading, message, tap) => {
    await tap(message);
    expect(alert.mock.calls).toEqual([[heading, message, undefined, { cancelable: true }]]);
  });

  it.each(SAVED_MESSAGES)("says %s, and closes on Back", async (_what, message, save) => {
    await save();
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, body, buttons, options] = alert.mock.lastCall!;
    // A message too long for Android's title goes under the app's name.
    expect([title, body]).toEqual(body === undefined ? [message, undefined] : ["two42", message]);
    expect([buttons, options]).toEqual([undefined, { cancelable: true }]);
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

it("locks every notification switch while a change is being saved", async () => {
  let answer: (result: object) => void = () => {};
  const saved = spyOn("saveNoticeChoice").mockImplementation(() => new Promise((done) => (answer = done)));
  await open("Notifications");
  const switches = () => screen.container.queryAll((view) => /switch/i.test(view.type));
  const locked = () => switches().map((view) => view.props.disabled ?? view.props.enabled === false);
  const count = switches().length;
  expect(count).toBeGreaterThan(12);
  expect(locked()).toEqual(Array(count).fill(false));
  await fireEvent(screen.getByTestId("notice-push_new_events"), "valueChange", false);
  await settle();
  expect(saved).toHaveBeenCalledTimes(1);
  expect(locked()).toEqual(Array(count).fill(true));
  await act(async () => answer({ ok: true }));
  expect(locked()).toEqual(Array(count).fill(false));
});

describe("a message too long for a dialog's title at the largest text on a small phone", () => {
  it.each<[string, string, string | undefined, () => Promise<unknown>]>([
    ["the thanks after a report", REPORT_THANKS, undefined, async () => {
      spyOn("reportContent");
      await open("Report");
      await press("report-send");
    }],
    ["the last message of a deleted account", "This account was deleted.", undefined, () => {
      answering("deletionReview", { kind: "gone", deleted: true, message: "This account was deleted." });
      return open("Delete my account");
    }],
    ["the warning before a new passkey", PASSKEY_COPY.warnTitle, PASSKEY_COPY.warnBody, async () => {
      jest.spyOn(backend.passkeys, "ready").mockResolvedValue({ on: true, can: true });
      jest.spyOn(backend.passkeys, "state").mockResolvedValue({ passkeys: [], deletedOpensBackup: true, offerDue: false });
      spyOn("backupOnHere", false);
      await open("Passkeys");
      await press("passkey-add");
    }],
  ])("keeps every word of %s", async (_what, title, message, show) => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 2 });
    await show();
    await settle();
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual(["two42", message ? `${title}\n\n${message}` : title]);
  });
});

/** By the router, which refuses the top bar's arrow with it, or by the page's own hold on the phone's Back. */
const held = () => shell.preventRemove || backTaps.some((tap) => tap({} as never) === true);

/** Each form that closes itself once it is saved: what a member types and taps, and the write it waits for. */
const FORMS: [name: string, write: keyof typeof backend, save: () => Promise<unknown>][] = [
  ["Edit profile", "saveProfile", async () => {
    await fireEvent.changeText(screen.getByLabelText("Occupation"), "Baker");
    await fireEvent.press(screen.getByText("Save profile"));
  }],
  ["Edit household", "saveHousehold", async () => {
    await fireEvent.changeText(screen.getByLabelText("City"), "Anothertown");
    await fireEvent.press(screen.getByText("Save household"));
  }],
  ["Add a member", "addMemberToHousehold", async () => {
    await searchForRiley();
    await fireEvent.press(screen.getByLabelText("Add Riley Sampleton"));
  }],
  ["Add someone without an account", "addHouseholdPerson", async () => {
    await fireEvent.changeText(screen.getByLabelText("First name *"), "Riley");
    await press("save-household-person");
  }],
  ["household member", "saveHouseholdMemberProfile", async () => {
    await fireEvent.changeText(screen.getByLabelText("Occupation"), "Baker");
    await fireEvent.press(screen.getByText("Save profile"));
  }],
  ["household member without an account", "saveHouseholdPerson", () => press("save-household-person")],
];
async function searchForRiley() {
  answering("searchMembersToAdd", [
    { id: "p1", first_name: "Riley", last_name: "Sampleton", preferred_name: null, suffix: null, email: "riley.sampleton@example.test" },
  ]);
  await fireEvent.changeText(screen.getByLabelText("Search by name"), "Riley");
  await waitFor(() => expect(screen.getByLabelText("Add Riley Sampleton")).toBeTruthy());
}
/** Saves the form, whose write then waits for the answer this returns. */
async function saving([name, write, save]: (typeof FORMS)[number]) {
  let answer: (result: object) => void = () => {};
  const written = spyOn(write).mockImplementation(() => new Promise((done) => (answer = done)));
  await open(name);
  expect(held()).toBe(false);
  await save();
  await settle();
  expect(written).toHaveBeenCalledTimes(1);
  return (result: object) => act(async () => answer(result));
}

describe("a form that closes itself once it is saved", () => {
  it.each(FORMS)("stays open until its save has finished, then closes once: %s", async (...form) => {
    const answer = await saving(form);
    expect(held()).toBe(true);
    expect(shell.preventRemove).toBe(true);
    expect(shell.router.back).not.toHaveBeenCalled();
    await answer({ ok: true });
    expect(shell.router.back).toHaveBeenCalledTimes(1);
    expect(held()).toBe(false);
    // A native header changed as its page closes can crash the app.
    expect(shell.bar).toEqual({});
  });

  it.each(FORMS)("says a save failed, and can be left again: %s", async (...form) => {
    const answer = await saving(form);
    await answer({ ok: false, message: "Couldn't save that." });
    expect(screen.getByText("Couldn't save that.")).toBeTruthy();
    expect(held()).toBe(false);
    expect(shell.router.back).not.toHaveBeenCalled();
  });

  it.each(FORMS)("closes no second page when another was opened over it mid-save: %s", async (...form) => {
    const answer = await saving(form);
    shell.focused = false;
    await screen.rerender(opened(memberPage(form[0])));
    await answer({ ok: true });
    expect(shell.router.back).not.toHaveBeenCalled();
  });

  it.each(FORMS)("closes no second page when it has gone mid-save: %s", async (...form) => {
    const answer = await saving(form);
    await screen.unmount();
    await answer({ ok: true });
    expect(shell.router.back).not.toHaveBeenCalled();
  });
});

describe("the phone's Back", () => {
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
    ["Edit profile", async () => {
      jest.spyOn(backend, "removeOwnPhoto").mockImplementation(never);
      await fireEvent.press(screen.getByText("Remove photo"));
      await choose("Remove photo");
    }],
    ["household member", async () => {
      jest.spyOn(backend, "setMemberRelationship").mockImplementation(never);
      await fireEvent.press(screen.getByText("Sibling"));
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

  describe("when the request never answers", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const expectReleasedAfter = async (limit: number) => {
      await act(async () => jest.advanceTimersByTime(limit - 1_000));
      expect(held()).toBe(true);
      expect(shell.preventRemove).toBe(true);
      await act(async () => jest.advanceTimersByTime(1_000));
      expect(held()).toBe(false);
    };

    it.each(FORMS)("is let go, with the top bar's arrow: %s", async (...form) => {
      await saving(form);
      await expectReleasedAfter(HOLD_MS);
      expect(shell.router.back).not.toHaveBeenCalled();
    });

    it("is let go on Sign out", async () => {
      jest.mocked(session.signOut).mockImplementationOnce(never);
      await open("Sign out");
      await press("sign-out-confirm");
      await settle();
      expect(shell.options).not.toHaveProperty("headerBackVisible");
      await expectReleasedAfter(HOLD_MS);
    });

    it("is held longer for a photo, counted from when it was chosen", async () => {
      let choosePhoto: (jpeg: ArrayBuffer) => void = () => {};
      jest.mocked(pickSquareJpeg).mockImplementationOnce(() => new Promise((done) => (choosePhoto = done)));
      spyOn("uploadOwnPhoto").mockImplementation(never);
      await open("Edit profile");
      await fireEvent.press(screen.getByText("Change photo"));
      await act(async () => jest.advanceTimersByTime(PHOTO_HOLD_MS * 2));
      await act(async () => choosePhoto(new ArrayBuffer(1)));
      await expectReleasedAfter(PHOTO_HOLD_MS);
    });
  });

  it("is refused by the router while a report is sent", async () => {
    jest.spyOn(backend, "reportContent").mockImplementation(never);
    await open("Report");
    expect(shell.preventRemove).toBe(false);
    await press("report-send");
    expect(shell.preventRemove).toBe(true);
  });

  it.each<[string, "ownProfileRecords" | "ownHouseholdRecords", keyof typeof backend, object]>([
    ["Edit profile", "ownProfileRecords", "saveProfile", { suffix: { state: "edited", churchValue: { suffix: "Jr." } } }],
    ["Edit household", "ownHouseholdRecords", "saveHousehold", { phone_home: { state: "edited", churchValue: { phone_home: "5555550100" } } }],
  ])("waits on %s while the church's value is put back", async (name, records, write, values) => {
    answering(records, { settings: {}, values, noticeDue: false });
    spyOn(write).mockImplementation(never);
    await open(name);
    expect(held()).toBe(false);
    await fireEvent.press(screen.getByText("Use your church's value"));
    await settle();
    expect(held()).toBe(true);
  });
});

it("marks the website's kind in its sheet, and the new one once it is changed", async () => {
  await open("Edit profile");
  const ask = (kind: string) => fireEvent.press(screen.getByLabelText(`Shown as ${kind}`));
  await ask("Business");
  expect(sheetRequest.get()!.options).toMatchObject({ options: ["Website", "Business", "Cancel"], selectedIndex: 1 });
  await choose("Website");
  await ask("Website");
  expect(sheetRequest.get()!.options).toMatchObject({ selectedIndex: 0 });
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

  it("names the switch beside each word, and changes that notice", async () => {
    const saved = spyOn("saveNoticeChoice");
    await open("Notifications");
    for (const [word, channel] of [["Push", "push"], ["Email", "email"]] as const) {
      for (const name of SWITCHES) {
        const named = above(screen.getByTestId(`notice-${channel}_${name}`))[0];
        expect(named.queryAll((view) => view.type === "Text").map((view) => view.children)).toEqual([[word]]);
      }
      const choice = `${channel}_new_events`;
      const toggle = screen.getByTestId(`notice-${choice}`);
      const on = !!(toggle.props.on ?? toggle.props.value);
      await fireEvent(toggle, "valueChange", !on);
      await settle();
      expect(saved).toHaveBeenLastCalledWith(viewer(), choice, !on);
    }
  });

  it.each<[string, string, string, () => Promise<unknown>]>([
    ["the member search", "Riley Sampleton", "Add Riley Sampleton", async () => {
      await open("Add a member");
      await searchForRiley();
    }],
    ["the member's own entry", "Birthday — April 4", "Don't show: birthday", openOwnBirthday],
  ])("puts the button under the words in %s", async (_where, words, button, draw) => {
    await draw();
    const text = above(screen.getByText(words))[0];
    expect(text.queryAll((view) => view.props.accessibilityLabel === button)).toHaveLength(1);
  });

  it("gives each member since box the card's whole width", async () => {
    await open("Edit profile");
    const boxes = screen.container.queryAll((view) => /^member-since-.*-(day|year)$/.test(view.props.testID ?? ""));
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(above(box).some((view) => styleOf(view).alignSelf === "stretch")).toBe(true);
  });

  it("puts a household row's buttons under the name", async () => {
    await open("Household");
    const words = above(screen.getByText("Jack Mockingham"))[0];
    expect(words.queryAll((view) => view.props.accessibilityLabel === "Remove Jack Mockingham")).toHaveLength(1);
  });

  it.each(["Edit profile", "Edit household", "household member", "household member without an account"])(
    "gives each part of a date room for a whole year on %s",
    async (name) => {
      await open(name);
      // A child's birthday has no year.
      const boxes = ["Month", "Day", ...(name === "household member without an account" ? [] : ["Year"])];
      for (const label of boxes) {
        const cell = above(screen.getByLabelText(label)).find((view) => styleOf(view).flexBasis !== undefined)!;
        expect(styleOf(cell).flexBasis).toBe(30 + 44 * 2);
      }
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
