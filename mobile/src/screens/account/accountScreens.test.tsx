import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";
import { Alert, type AlertButton } from "react-native";

import DeleteAccount from "@/app/(member)/profile/delete-account";
import SendFeedback from "@/app/(member)/profile/feedback";
import Notifications from "@/app/(member)/profile/notifications";
import Settings from "@/app/(member)/profile/settings";
import { EMAIL_SETTING_ROWS, FEEDBACK_EMPTY, FEEDBACK_KINDS, FEEDBACK_SENT, reviewOf } from "@/data/accountWrites";
import { ReadError } from "@/data/backend";
import { signOutHere } from "@/auth/signOutHere";
import { backend, session } from "@/services";
import { DOWNLOAD_COVERS, LAST_CHURCH_ADMIN_MESSAGE } from "@/shared/deletionCopy";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";
import { appearance } from "@/theme/appearanceChoice";
import { reactionUsage } from "@/ui/reactions/reactionUsage";

import { settingsNotice } from "./settingsNotice";
import { shareDataFile } from "./shareDataFile";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockFocus: (() => void) | null = null;

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children: unknown }) => children, {
    Button: ({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return (
        <Pressable accessibilityRole="button" accessibilityLabel={children} disabled={disabled} onPress={onPress}>
          <Text>{children}</Text>
        </Pressable>
      );
    },
  });
  return {
    Redirect: () => null,
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useFocusEffect: (effect: () => void) => {
      mockFocus = effect;
    },
  };
});
jest.mock("@/services", () => ({
  account: { signInEmail: jest.fn(async () => "henry@example.test") },
  backend: {
    emailSettings: jest.fn(),
    saveEmailSetting: jest.fn(),
    sendFeedback: jest.fn(),
    exportOwnData: jest.fn(),
    deletionReview: jest.fn(),
    deleteOwnAccount: jest.fn(),
    messagesEnabled: jest.fn(async () => false),
  },
  session: {
    forgetHere: jest.fn(async () => undefined),
    get: jest.fn(() => ({ status: "signedIn", userId: "u1", recovering: false })),
  },
  pushDevices: null,
}));
jest.mock("@/auth/signOutHere", () => ({ signOutHere: jest.fn(async () => undefined) }));
jest.mock("@/ui/reactions/reactionUsage", () => ({ reactionUsage: { forget: jest.fn(async () => undefined) } }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", orgId: "o1", role: "member" }) }));
jest.mock("@/push/notifications", () => ({
  permission: jest.fn(async () => "undetermined"),
  registerIfAllowed: jest.fn(),
  registeredToken: jest.fn(),
  askAndRegister: jest.fn(),
}));
jest.mock("./shareDataFile", () => ({ shareDataFile: jest.fn() }));
const mockApplied: string[] = [];
jest.mock("@/theme/appearanceChoice", () => {
  const kept = new Map<string, string>();
  const { createAppearanceStore } = jest.requireActual("@/theme/appearance");
  return {
    appearance: createAppearanceStore(
      {
        getItem: async (key: string) => kept.get(key) ?? null,
        setItem: async (key: string, value: string) => void kept.set(key, value),
        removeItem: async (key: string) => void kept.delete(key),
      },
      (style: string) => mockApplied.push(style),
    ),
  };
});

const mocked = jest.mocked(backend);
const forgetHere = jest.mocked(session.forgetHere);
const sessionNow = jest.mocked(session.get);
const signOut = jest.mocked(signOutHere);
const forgetUsage = jest.mocked(reactionUsage.forget);
const share = jest.mocked(shareDataFile);
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

const REPO = new URL("../../../../", pathToFileURL(`${__dirname}/`));
const web = (path: string) => readFileSync(new URL(path, REPO), "utf8");

const REVIEW = reviewOf({
  name: "Henry Mockingham",
  lastChurchAdmin: false,
  platformOperator: false,
  groupContent: { kind: "names", fundsPassedOn: [], fundsNeedingRecipient: [], groupsLosingLeader: ["Group B"] },
  household: { name: "Mockingham", shared: true, entries: [] },
});

/** Presses a button of the alert shown last. */
async function pressAlert(label: string) {
  const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
  await act(async () => buttons.find((button) => button.text === label)?.onPress?.());
}

beforeEach(() => {
  jest.clearAllMocks();
  sessionNow.mockReturnValue({ status: "signedIn", userId: "u1", recovering: false });
  mockFocus = null;
  settingsNotice.take();
});

describe("Settings", () => {
  it("offers feedback, the data download and account deletion with the web's words", async () => {
    await render(<Settings />);
    expect(await screen.findByText("Sign-in and security")).toBeTruthy();
    expect(screen.getByText("Spotted a problem, or have an idea to make the app better? Tell us here.")).toBeTruthy();
    expect(screen.getByText(new RegExp(`^Download a copy of your data, or delete your account\\. ${DOWNLOAD_COVERS.slice(0, 40)}`))).toBeTruthy();
    const card = web("app/settings/YourDataCard.tsx");
    for (const text of ["Download a copy of your data, or delete your account.", "Download my data", "Downloading…", "Delete my account", "my-two42-data.json"]) {
      expect(card).toContain(text);
    }
    await fireEvent.press(screen.getByText("Send feedback"));
    expect(mockPush).toHaveBeenCalledWith("/profile/feedback");
    await fireEvent.press(screen.getByText("Delete my account"));
    expect(mockPush).toHaveBeenCalledWith("/profile/delete-account");
  });

  it("shows Appearance with System, Light and Dark, marks the current one and applies a new one at once", async () => {
    await act(() => appearance.choose("system"));
    mockApplied.length = 0;
    await render(<Settings />);
    const chosen = () => ["System", "Light", "Dark"].filter((name) => screen.queryByRole("tab", { name, selected: true }));
    expect(screen.getByText("Appearance")).toBeTruthy();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(chosen()).toEqual(["System"]);

    await fireEvent.press(screen.getByText("Dark"));
    expect(mockApplied).toEqual(["dark"]);
    expect(chosen()).toEqual(["Dark"]);

    await fireEvent.press(screen.getByText("System"));
    expect(mockApplied).toEqual(["dark", "unspecified"]);
    expect(chosen()).toEqual(["System"]);
  });

  it("hands the downloaded file to the share sheet", async () => {
    mocked.exportOwnData.mockResolvedValue({ ok: true, json: '{"profile":{}}' });
    share.mockResolvedValue(true);
    await render(<Settings />);
    await fireEvent.press(await screen.findByText("Download my data"));
    expect(mocked.exportOwnData).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith('{"profile":{}}', undefined, expect.any(Function));
    expect(share.mock.calls[0][2]?.()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no sheet when the member signed out while the download ran", async () => {
    let finish: (value: { ok: true; json: string }) => void = () => {};
    mocked.exportOwnData.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<Settings />);
    await fireEvent.press(await screen.findByText("Download my data"));
    sessionNow.mockReturnValue({ status: "signedOut" });
    await act(async () => finish({ ok: true, json: '{"profile":{}}' }));
    expect(share).not.toHaveBeenCalled();
  });

  it("offers no sheet when another account signed in while the download ran", async () => {
    let finish: (value: { ok: true; json: string }) => void = () => {};
    mocked.exportOwnData.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<Settings />);
    await fireEvent.press(await screen.findByText("Download my data"));
    sessionNow.mockReturnValue({ status: "signedIn", userId: "u2", recovering: false });
    await act(async () => finish({ ok: true, json: '{"profile":{}}' }));
    expect(share).not.toHaveBeenCalled();
  });

  it("shows the web's sentence when the download fails, and opens no sheet", async () => {
    mocked.exportOwnData.mockResolvedValue({ ok: false, message: NETWORK_ERROR });
    await render(<Settings />);
    await fireEvent.press(await screen.findByText("Download my data"));
    expect(await screen.findByText(NETWORK_ERROR)).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
  });

  it("says so when the file couldn't be offered", async () => {
    mocked.exportOwnData.mockResolvedValue({ ok: true, json: "{}" });
    share.mockResolvedValue(false);
    await render(<Settings />);
    await fireEvent.press(await screen.findByText("Download my data"));
    expect(await screen.findByText(failureMessage("download your data"))).toBeTruthy();
  });

  it("shows what the feedback form left when it closed", async () => {
    await render(<Settings />);
    await screen.findByText("Sign-in and security");
    settingsNotice.leave(FEEDBACK_SENT);
    await act(async () => mockFocus?.());
    expect(screen.getByText(FEEDBACK_SENT)).toBeTruthy();
  });
});

describe("Send feedback", () => {
  it("uses the web form's words and limit", () => {
    const card = web("app/settings/FeedbackCard.tsx");
    for (const kind of FEEDBACK_KINDS) expect(card).toContain(`{ value: "${kind.value}", label: "${kind.label}" }`);
    expect(card).toContain(`setError("${FEEDBACK_EMPTY}")`);
    expect(card).toContain(`toast.success("${FEEDBACK_SENT}")`);
    expect(card).toContain("What kind of feedback is this?");
    expect(card).toContain("maxLength={2000}");
  });

  it("asks for a message before closing", async () => {
    mocked.sendFeedback.mockResolvedValue({ ok: false, error: FEEDBACK_EMPTY });
    await render(<SendFeedback />);
    await fireEvent.press(screen.getByLabelText("Send"));
    expect(await screen.findByText(FEEDBACK_EMPTY)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("sends the chosen kind and message, then closes and leaves Settings its sentence", async () => {
    mocked.sendFeedback.mockResolvedValue({ ok: true });
    await render(<SendFeedback />);
    await fireEvent.press(screen.getByText("Something's broken"));
    await fireEvent.changeText(screen.getByTestId("feedback-message"), "The calendar is blank.");
    await fireEvent.press(screen.getByLabelText("Send"));
    expect(mocked.sendFeedback).toHaveBeenCalledWith("problem", "The calendar is blank.");
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(settingsNotice.take()).toBe(FEEDBACK_SENT);
  });

  it("stays open with the web's sentence when the send fails", async () => {
    const message = failureMessage("send your feedback", 429);
    mocked.sendFeedback.mockResolvedValue({ ok: false, message });
    await render(<SendFeedback />);
    await fireEvent.changeText(screen.getByTestId("feedback-message"), "Hello");
    await fireEvent.press(screen.getByLabelText("Send"));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(settingsNotice.take()).toBeNull();
  });
});

describe("Delete my account", () => {
  it("lists what goes and what stays, and asks before deleting", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    await render(<DeleteAccount />);
    expect(await screen.findByText("Delete your account?")).toBeTruthy();
    if (REVIEW.kind !== "review") throw new Error("expected a review");
    for (const line of [...REVIEW.copy.goes, ...REVIEW.copy.stays]) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText("What goes")).toBeTruthy();
    expect(screen.getByText("What stays")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("delete-account-confirm"));
    expect(alert.mock.calls.at(-1)?.slice(0, 2)).toEqual(["Delete your account?", "You can't undo this."]);
    await pressAlert("Cancel");
    expect(mocked.deleteOwnAccount).not.toHaveBeenCalled();
    expect(forgetHere).not.toHaveBeenCalled();
  });

  it("deletes once on confirm, then signs this phone out", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockResolvedValue({ kind: "deleted", notice: null });
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    expect(mocked.deleteOwnAccount).toHaveBeenCalledTimes(1);
    expect(forgetHere).toHaveBeenCalledTimes(1);
  });

  it("removes the deleted account's most-used emoji from this phone", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockResolvedValue({ kind: "deleted", notice: null });
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    await waitFor(() => expect(forgetUsage).toHaveBeenCalledWith("u1"));
  });

  it("says which photos are still stored before signing out", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockResolvedValue({ kind: "deleted", notice: "2 photos are still stored." });
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    expect(alert.mock.calls.at(-1)?.slice(0, 2)).toEqual(["Account deleted", "2 photos are still stored."]);
    expect(forgetHere).not.toHaveBeenCalled();
    await pressAlert("OK");
    expect(forgetHere).toHaveBeenCalledTimes(1);
  });

  it("stays signed in with the web's sentence when the delete fails, and sends nothing again", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockResolvedValue({ kind: "failed", message: NETWORK_ERROR });
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    expect(await screen.findByText(NETWORK_ERROR)).toBeTruthy();
    expect(mocked.deleteOwnAccount).toHaveBeenCalledTimes(1);
    expect(forgetHere).not.toHaveBeenCalled();
    expect(forgetUsage).not.toHaveBeenCalled();
    expect(screen.getByTestId("delete-account-confirm")).toBeTruthy();
  });

  it("signs out when the delete finds the account already gone", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockResolvedValue({ kind: "gone", message: "Your account is already deleted.", deleted: true });
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    expect(alert.mock.calls.at(-1)?.[0]).toBe("Your account is already deleted.");
    await pressAlert("OK");
    expect(forgetHere).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("signs out the ordinary way, stopping this phone's notifications, when the delete can't check the session", async () => {
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockResolvedValue({ kind: "gone", message: "You're signed out.", deleted: false });
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    await pressAlert("OK");
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(forgetHere).not.toHaveBeenCalled();
    expect(mocked.deleteOwnAccount).toHaveBeenCalledTimes(1);
  });

  it("leaves another account signed in when it signed in while the delete ran", async () => {
    let finish: (value: { kind: "deleted"; notice: null }) => void = () => {};
    mocked.deletionReview.mockResolvedValue(REVIEW);
    mocked.deleteOwnAccount.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<DeleteAccount />);
    await fireEvent.press(await screen.findByTestId("delete-account-confirm"));
    await pressAlert("Delete my account");
    sessionNow.mockReturnValue({ status: "signedIn", userId: "u2", recovering: false });
    await act(async () => finish({ kind: "deleted", notice: null }));
    expect(forgetHere).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("offers no delete to the only church admin", async () => {
    mocked.deletionReview.mockResolvedValue({ kind: "refused", message: LAST_CHURCH_ADMIN_MESSAGE.self });
    await render(<DeleteAccount />);
    expect(await screen.findByText(LAST_CHURCH_ADMIN_MESSAGE.self)).toBeTruthy();
    expect(screen.queryByTestId("delete-account-confirm")).toBeNull();
  });

  it("signs out when the review finds the session ended", async () => {
    mocked.deletionReview.mockResolvedValue({ kind: "gone", message: "You're signed out.", deleted: false });
    await render(<DeleteAccount />);
    expect(await screen.findByText("You're signed out.")).toBeTruthy();
    expect(alert).toHaveBeenCalledTimes(1);
    await pressAlert("OK");
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(forgetHere).not.toHaveBeenCalled();
    expect(mocked.deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("reads the review again on Try again, and deletes nothing", async () => {
    mocked.deletionReview.mockResolvedValueOnce({ kind: "failed", message: NETWORK_ERROR }).mockResolvedValueOnce(REVIEW);
    await render(<DeleteAccount />);
    expect(await screen.findByText(NETWORK_ERROR)).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Delete your account?")).toBeTruthy();
    expect(mocked.deleteOwnAccount).not.toHaveBeenCalled();
  });
});

describe("Email switches in Notifications", () => {
  const ALL_ON = {
    email_group_announcements: true,
    email_announcements: true,
    email_event_reminders: true,
    email_supper_club: true,
  };

  it("lists the web's four settings with its labels, in its order", async () => {
    const card = web("app/settings/NotificationsCard.tsx");
    const rows = [...card.matchAll(/\{ key: "(\w+)", id: "[\w-]+", label: "([^"]+)" \}/g)].map(([, key, label]) => ({ key, label }));
    expect(rows).toHaveLength(4);
    expect(EMAIL_SETTING_ROWS).toEqual(rows);
    expect(card).toContain("Saved as soon as you change it.");
    mocked.emailSettings.mockResolvedValue(ALL_ON);
    await render(<Notifications />);
    for (const row of rows) expect(await screen.findByText(row.label)).toBeTruthy();
    expect(screen.getByText("Saved as soon as you change it.")).toBeTruthy();
  });

  it("saves a switch as soon as it changes", async () => {
    mocked.emailSettings.mockResolvedValue({ ...ALL_ON, email_supper_club: false });
    mocked.saveEmailSetting.mockResolvedValue({ ok: true });
    await render(<Notifications />);
    const supper = await screen.findByLabelText("Email me about Supper club suppers");
    expect(supper.props.value).toBe(false);
    await fireEvent(supper, "valueChange", true);
    expect(mocked.saveEmailSetting).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "email_supper_club", true);
    expect(screen.getByLabelText("Email me about Supper club suppers").props.value).toBe(true);
    expect(alert).not.toHaveBeenCalled();
  });

  it("puts the switch back and shows the web's sentence when the save fails", async () => {
    const message = failureMessage("save your email setting");
    mocked.emailSettings.mockResolvedValue(ALL_ON);
    mocked.saveEmailSetting.mockResolvedValue({ ok: false, message });
    await render(<Notifications />);
    await fireEvent(await screen.findByLabelText("Email me event reminders"), "valueChange", false);
    expect(alert).toHaveBeenCalledWith("Not saved", message);
    expect(screen.getByLabelText("Email me event reminders").props.value).toBe(true);
  });

  it("keeps the email settings on screen when a refresh can't read them", async () => {
    mocked.emailSettings.mockResolvedValueOnce({ ...ALL_ON, email_supper_club: false });
    await render(<Notifications />);
    expect((await screen.findByLabelText("Email me about Supper club suppers")).props.value).toBe(false);
    mocked.emailSettings.mockRejectedValueOnce(new ReadError("ref-2"));
    await act(async () => screen.root!.props.refreshControl.props.onRefresh());
    const supper = screen.getByLabelText("Email me about Supper club suppers");
    expect(supper.props.value).toBe(false);
    expect(supper.props.disabled).toBe(false);
    expect(screen.queryByText("Couldn’t load your email settings. Pull down to try again.")).toBeNull();
  });

  it("keeps the phone's controls when the email settings can't be read", async () => {
    mocked.emailSettings.mockRejectedValue(new ReadError("ref-1"));
    await render(<Notifications />);
    expect(await screen.findByText("Turn on notifications")).toBeTruthy();
    expect(screen.getByText("Couldn’t load your email settings. Pull down to try again.")).toBeTruthy();
    expect(screen.getByLabelText("Email me event reminders").props.disabled).toBe(true);
  });
});

it("opens the web Settings page from nowhere in the app", () => {
  const SRC = new URL("mobile/src/", REPO);
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
  );
  expect(files.length).toBeGreaterThan(100);
  const opening = files.filter((path) => /openWeb\(\s*["'`]\/settings\b/.test(readFileSync(new URL(path, SRC), "utf8")));
  expect(opening).toEqual([]);
});
