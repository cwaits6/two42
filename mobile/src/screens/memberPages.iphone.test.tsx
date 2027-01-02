import { act, fireEvent, screen } from "@testing-library/react-native";
import { ActionSheetIOS, Alert, type AlertButton } from "react-native";

import { backend, session } from "@/services";

import { drawnNow } from "./firstRunPages.testkit";
import { shell } from "./memberPages.mocks";
import { answering, CHILD_LOSS, failing, MEMBER_PAGES, open, openListedAdult, REFUSED_TAPS, REFUSED_UNDER_A_HEADING, resetPages, SAVED_MESSAGES, signInMember, waiting } from "./memberPages.testkit";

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
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
  SafeAreaInsetsContext: jest.requireActual("react").createContext(null),
}));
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
jest.mock("expo-symbols", () => ({ SymbolView: jest.requireActual("./memberPages.mocks").nativeView("symbol") }));

let alert: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;

beforeAll(signInMember);
beforeEach(() => {
  resetPages();
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

/** The alert shown last, its buttons by their words and look. */
const asked = () => {
  const [title, message, buttons, options] = alert.mock.lastCall ?? [];
  return { title, message, buttons: buttons?.map(({ text, style }) => ({ text, style })), options };
};
const press = (label: string) =>
  act(async () => (alert.mock.lastCall![2] as AlertButton[]).find((button) => button.text === label)!.onPress?.());

// The Android work draws these pages from the same files. The snapshots were taken before it, so a
// difference here is a change to the iPhone's pages. Update one only for a change meant for the iPhone.
describe.each(MEMBER_PAGES)("the iPhone's %s", (name, page) => {
  it("is drawn as before", async () => {
    await open(name);
    expect(drawnNow()).toMatchSnapshot("ready");
    shell.window = { ...shell.window, fontScale: 2 };
    await open(name);
    expect(drawnNow()).toMatchSnapshot("large text");
    shell.window = { ...shell.window, fontScale: 1 };
    if (!page.read) return;
    waiting(page.read);
    await open(name);
    expect(drawnNow()).toMatchSnapshot("loading");
    failing(page.read);
    await open(name);
    expect(drawnNow()).toMatchSnapshot("failed");
    if (page.empty === undefined) return;
    answering(page.read, page.empty);
    await open(name);
    expect(drawnNow()).toMatchSnapshot("empty");
  });
});

it.each(["households", "birthdays", "anniversaries", "groups"])("draws the iPhone's Directory %s as before", async (view) => {
  await open("Directory");
  await fireEvent.press(screen.getByTestId(`directory-view-${view}`));
  await act(async () => {});
  expect(drawnNow()).toMatchSnapshot();
});

it("draws the iPhone's Directory as before with its group list open", async () => {
  await open("Directory");
  await fireEvent.press(screen.getByTestId("directory-scope"));
  expect(drawnNow()).toMatchSnapshot();
});

it("draws the iPhone's More details as before, and asks with the same sheets", async () => {
  const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_options, choose) => choose(0));
  await open("Edit profile");
  await fireEvent.press(screen.getByText("Add a social profile"));
  await fireEvent.press(screen.getByLabelText(/^Shown as/));
  expect(sheet.mock.calls.map(([options]) => options)).toMatchSnapshot("sheets");
  expect(drawnNow()).toMatchSnapshot("details");
});

it("draws the iPhone's blocked notice as before", async () => {
  answering("blockedPeople", ["a0000000-0000-0000-0000-000000000101"]);
  const { resetBlocks } = jest.requireActual("./messages/blocks");
  resetBlocks();
  await open("person");
  expect(screen.getByTestId("person-blocked")).toBeTruthy();
  expect(drawnNow()).toMatchSnapshot();
  resetBlocks();
});

describe("the iPhone's questions and messages", () => {
  const shown = async (name: string, button: () => Promise<unknown>) => {
    await open(name);
    await button();
    await act(async () => {});
    return asked();
  };

  it.each([
    ["Sign out", "Profile", async () => {
      jest.spyOn(backend, "signOutChoice").mockResolvedValue("none");
      await fireEvent.press(screen.getByTestId("profile-sign-out"));
    }],
    ["Remove from household", "Household", () => fireEvent.press(screen.getByLabelText("Remove Jack Mockingham"))],
    ["Dismiss a suggested child", "Household", () => fireEvent.press(screen.getAllByText("Dismiss")[0])],
    ["Remove photo", "Edit profile", () => fireEvent.press(screen.getByText("Remove photo"))],
    ["Delete your account", "Delete my account", () => fireEvent.press(screen.getByTestId("delete-account-confirm"))],
    ["Delete a passkey", "Passkeys", () => fireEvent.press(screen.getByTestId("passkey-delete-1"))],
    ["Block", "person", () => fireEvent.press(screen.getByLabelText("Block Ava"))],
    ["Save everyone", "Directory", () => fireEvent.press(screen.getByLabelText("Save everyone to my contacts"))],
    ["the thanks after a report", "Report", () => fireEvent.press(screen.getByTestId("report-send"))],
    ["Not saved", "Notifications", async () => {
      jest.spyOn(backend, "saveNoticeChoice").mockResolvedValue({ ok: false, message: "Couldn't save that." });
      await fireEvent(screen.getByTestId("notice-push_new_events"), "valueChange", false);
    }],
  ])("asks or says %s as before", async (_what, name, button) => {
    expect(await shown(name, button as () => Promise<unknown>)).toMatchSnapshot();
  });

  it.each(REFUSED_TAPS)("says %s failed", async (_what, message, tap) => {
    await tap(message);
    expect(alert.mock.calls).toEqual([[message]]);
  });

  it.each(REFUSED_UNDER_A_HEADING)("says %s failed under its heading", async (_what, heading, message, tap) => {
    await tap(message);
    expect(alert.mock.calls).toEqual([[heading, message]]);
  });

  it.each(SAVED_MESSAGES)("says %s", async (_what, message, save) => {
    await save();
    expect(alert.mock.calls).toEqual([[message]]);
  });

  it("asks before Change to Child deletes anything, and saves only on that button", async () => {
    const saved = jest.spyOn(backend, "saveHouseholdPerson").mockResolvedValue({ ok: true });
    await openListedAdult();
    await fireEvent.press(screen.getByText("Child"));
    await fireEvent.press(screen.getByTestId("save-household-person"));
    await act(async () => {});
    expect(asked()).toEqual({
      title: "Change Jack to Child?",
      message: CHILD_LOSS,
      buttons: [{ text: "Cancel", style: "cancel" }, { text: "Change to Child", style: "destructive" }],
      options: undefined,
    });
    await press("Cancel");
    expect(saved).not.toHaveBeenCalled();
    await press("Change to Child");
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("does nothing on Cancel, and signs out on Sign out", async () => {
    await open("Profile");
    jest.spyOn(backend, "signOutChoice").mockResolvedValue("none");
    await fireEvent.press(screen.getByTestId("profile-sign-out"));
    await act(async () => {});
    await press("Cancel");
    expect(session.signOut).not.toHaveBeenCalled();
    await press("Sign out");
    expect(session.signOut).toHaveBeenCalledTimes(1);
  });
});
