import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";
import { Alert, type AlertButton } from "react-native";

import DeleteAccount from "@/app/(member)/profile/delete-account";
import SendFeedback from "@/app/(member)/profile/feedback";
import Notifications from "@/app/(member)/profile/notifications";
import Settings from "@/app/(member)/profile/settings";
import { FEEDBACK_EMPTY, FEEDBACK_KINDS, FEEDBACK_SENT, reviewOf } from "@/data/accountWrites";
import { ReadError } from "@/data/backend";
import { signOutNow } from "@/auth/signOutHere";
import { permission, registeredToken, syncRegistration } from "@/push/notifications";
import { backend, pushDevices, session } from "@/services";
import { DOWNLOAD_COVERS, LAST_CHURCH_ADMIN_MESSAGE } from "@/shared/deletionCopy";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";
import {
  ANNOUNCEMENT_NOTICES,
  EVENT_NOTICES,
  EVENT_NOTICES_HELP,
  SERVING_NOTICES,
  SERVING_NOTICES_HEADING,
  switchName,
  type NoticeChoices,
} from "@/shared/notificationChoices";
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
    noticeChoices: jest.fn(),
    saveNoticeChoice: jest.fn(),
    sendFeedback: jest.fn(),
    exportOwnData: jest.fn(),
    deletionReview: jest.fn(),
    deleteOwnAccount: jest.fn(),
    messagesEnabled: jest.fn(async () => false),
    passkeys: { ready: jest.fn(async () => ({ on: false, can: false })), state: jest.fn(), delete: jest.fn() },
  },
  session: {
    forgetHere: jest.fn(async () => undefined),
    get: jest.fn(() => ({ status: "signedIn", userId: "u1", recovering: false })),
  },
  pushDevices: { settings: jest.fn(), saveSettings: jest.fn() },
}));
jest.mock("@/auth/signOutHere", () => ({ signOutNow: jest.fn(async () => undefined) }));
jest.mock("@/ui/reactions/reactionUsage", () => ({ reactionUsage: { forget: jest.fn(async () => undefined) } }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", orgId: "o1", role: "member" }) }));
jest.mock("@/push/notifications", () => ({
  permission: jest.fn(async () => "undetermined"),
  syncRegistration: jest.fn(async () => "off"),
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
const signOut = jest.mocked(signOutNow);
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

describe("Notifications", () => {
  const CHOICES: NoticeChoices = {
    push_new_events: true,
    email_new_events: true,
    push_reminders: true,
    email_reminders: false,
    push_requests: true,
    email_requests: false,
    push_changes: true,
    email_changes: true,
    push_host_messages: true,
    email_host_messages: true,
    push_answers: true,
    email_answers: false,
    push_item_assignments: true,
    email_item_assignments: false,
    push_announcements: true,
    push_serving: true,
    push_team_requests: true,
    email_team_requests: true,
    push_supper_club: false,
    email_group_announcements: true,
    email_announcements: true,
    email_supper_club: true,
  };
  const NOT_LOADED = "Couldn’t load your notification settings. Pull down to try again.";
  const value = (name: string) => screen.getByLabelText(name).props.value as boolean;
  const phone = jest.mocked(pushDevices!);

  beforeEach(() => {
    mocked.noticeChoices.mockReset().mockResolvedValue(CHOICES);
    mocked.saveNoticeChoice.mockReset().mockResolvedValue({ ok: true });
    jest.mocked(permission).mockResolvedValue("undetermined" as never);
    jest.mocked(syncRegistration).mockResolvedValue("off");
    jest.mocked(registeredToken).mockResolvedValue(null);
  });

  it("lists the web's rows with a Push and an Email switch, while the phone's notifications are off too", async () => {
    await render(<Notifications />);
    expect(await screen.findByText("Turn on notifications")).toBeTruthy();
    for (const row of [...EVENT_NOTICES, ...SERVING_NOTICES, ...ANNOUNCEMENT_NOTICES]) {
      expect(screen.getByText(row.label)).toBeTruthy();
      expect(value(switchName(row, "Email"))).toBe(CHOICES[row.email]);
      if (row.push) expect(value(switchName(row, "Push"))).toBe(CHOICES[row.push]);
      else expect(screen.queryByLabelText(switchName(row, "Push"))).toBeNull();
    }
    expect(screen.getByText("Saved as soon as you change it.")).toBeTruthy();
    expect(screen.queryByLabelText("Messages")).toBeNull();
    expect(
      screen.getByText(
        "Get a reminder before your group’s events, before you serve and before a supper, a note when your group posts an announcement, and each new message.",
      ),
    ).toBeTruthy();
  });

  it("puts serving and Supper club under their own heading with Push and Email, and Announcements after the line about push", async () => {
    await render(<Notifications />);
    await screen.findByText(SERVING_NOTICES_HEADING);
    expect(screen.getAllByText(EVENT_NOTICES_HELP.replace(/'/g, "’"))).toHaveLength(1);
    expect(screen.getByText("\"You’re serving\" goes only by email, with a calendar file.")).toBeTruthy();
    expect(value("Serving reminders and open dates, Push")).toBe(true);
    expect(value("Supper club, Push")).toBe(false);
    const shown = screen.getAllByTestId(/^notice-push_/).map((node) => node.props.testID as string);
    expect(shown.slice(-5)).toEqual([
      "notice-push_item_assignments",
      "notice-push_serving",
      "notice-push_team_requests",
      "notice-push_supper_club",
      "notice-push_announcements",
    ]);
  });

  it("shows Requests to join a team with Push and Email, both on, between serving and Supper club, and saves each", async () => {
    await render(<Notifications />);
    expect(await screen.findByText("Requests to join a team")).toBeTruthy();
    const row = SERVING_NOTICES.find((r) => r.label === "Requests to join a team")!;
    expect(SERVING_NOTICES.map((r) => r.label).indexOf(row.label)).toBe(1);
    expect(screen.getByText((row.help ?? "").replace(/'/g, "’"))).toBeTruthy();
    expect(value("Requests to join a team, Push")).toBe(true);
    expect(value("Requests to join a team, Email")).toBe(true);
    await fireEvent(screen.getByLabelText("Requests to join a team, Email"), "valueChange", false);
    expect(mocked.saveNoticeChoice).toHaveBeenCalledWith(expect.anything(), "email_team_requests", false);
    await fireEvent(screen.getByLabelText("Requests to join a team, Push"), "valueChange", false);
    expect(mocked.saveNoticeChoice).toHaveBeenCalledWith(expect.anything(), "push_team_requests", false);
  });

  it("saves the serving Push choice with the person's other choices", async () => {
    await render(<Notifications />);
    await fireEvent(await screen.findByLabelText("Serving reminders and open dates, Push"), "valueChange", false);
    expect(mocked.saveNoticeChoice).toHaveBeenCalledWith(expect.anything(), "push_serving", false);
  });

  it("names serving and suppers when the phone's notifications are denied", async () => {
    jest.mocked(permission).mockResolvedValue("denied" as never);
    await render(<Notifications />);
    expect(
      await screen.findByText("Turn on notifications for two42 in your phone’s Settings to hear about events, serving, suppers, announcements and messages."),
    ).toBeTruthy();
  });

  it("says what New events sends, and saves its switches", async () => {
    await render(<Notifications />);
    expect(
      await screen.findByText("When someone adds an event to one of your groups. If you get the notification, you don’t get the email."),
    ).toBeTruthy();
    await fireEvent(screen.getByLabelText("New events, Push"), "valueChange", !CHOICES.push_new_events);
    expect(mocked.saveNoticeChoice).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "push_new_events", !CHOICES.push_new_events);
  });

  it("shows the switches when this phone can't be paused", async () => {
    jest.mocked(syncRegistration).mockRejectedValue(new Error("no keychain"));
    await render(<Notifications />);
    expect((await screen.findByLabelText("Reminders, Push")).props.disabled).toBeFalsy();
    expect(screen.queryByText(NOT_LOADED)).toBeNull();
  });

  it("saves a switch as soon as it changes", async () => {
    await render(<Notifications />);
    await fireEvent(await screen.findByLabelText("Reminders, Email"), "valueChange", true);
    expect(mocked.saveNoticeChoice).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "email_reminders", true);
    expect(value("Reminders, Email")).toBe(true);
    expect(value("Reminders, Push")).toBe(true);
    expect(alert).not.toHaveBeenCalled();
  });

  it("puts the switch back and says so when the save fails", async () => {
    const message = "Couldn't save your notification setting. Try again.";
    mocked.saveNoticeChoice.mockResolvedValue({ ok: false, message });
    await render(<Notifications />);
    await fireEvent(await screen.findByLabelText("Requests to answer, Push"), "valueChange", false);
    expect(alert).toHaveBeenCalledWith("Not saved", message);
    expect(value("Requests to answer, Push")).toBe(true);
  });

  it("keeps the choices on screen when a refresh can't read them", async () => {
    mocked.noticeChoices.mockResolvedValueOnce({ ...CHOICES, email_supper_club: false });
    await render(<Notifications />);
    await screen.findByLabelText("Supper club, Email");
    mocked.noticeChoices.mockRejectedValueOnce(new ReadError("ref-2"));
    await act(async () => screen.root!.props.refreshControl.props.onRefresh());
    expect(value("Supper club, Email")).toBe(false);
    expect(screen.getByLabelText("Supper club, Email").props.disabled).toBe(false);
    expect(screen.queryByText(NOT_LOADED)).toBeNull();
  });

  it("keeps the phone's controls when the choices can't be read", async () => {
    mocked.noticeChoices.mockRejectedValue(new ReadError("ref-1"));
    await render(<Notifications />);
    expect(await screen.findByText("Turn on notifications")).toBeTruthy();
    expect(screen.getByText(NOT_LOADED)).toBeTruthy();
    expect(screen.getByLabelText("Reminders, Push").props.disabled).toBe(true);
  });

  it("keeps Messages as this phone's own switch, once notifications are on", async () => {
    jest.mocked(permission).mockResolvedValue("granted" as never);
    jest.mocked(syncRegistration).mockResolvedValue("ok");
    jest.mocked(registeredToken).mockResolvedValue("t");
    phone.settings.mockResolvedValue({ messages: true });
    phone.saveSettings.mockResolvedValue({ ok: true });
    await render(<Notifications />);
    await fireEvent(await screen.findByLabelText("Messages"), "valueChange", false);
    expect(phone.saveSettings).toHaveBeenCalledWith("t", { messages: false });
    expect(mocked.saveNoticeChoice).not.toHaveBeenCalled();
    expect(value("Messages")).toBe(false);
  });

  it("keeps the saved Messages switch when a read from before the save lands during it", async () => {
    jest.mocked(permission).mockResolvedValue("granted" as never);
    jest.mocked(syncRegistration).mockResolvedValue("ok");
    jest.mocked(registeredToken).mockResolvedValue("t");
    phone.settings.mockResolvedValue({ messages: true });
    await (await render(<Notifications />)).unmount();
    let land: (settings: { messages: boolean }) => void = () => {};
    phone.settings.mockImplementation(() => new Promise((resolve) => (land = resolve)));
    let saved: (result: { ok: true }) => void = () => {};
    phone.saveSettings.mockReturnValue(new Promise((resolve) => (saved = resolve)));
    await render(<Notifications />);
    await act(async () => {
      void fireEvent(screen.getByLabelText("Messages"), "valueChange", false);
    });
    await act(async () => land({ messages: true }));
    expect(value("Messages")).toBe(true);
    await act(async () => saved({ ok: true }));
    expect(value("Messages")).toBe(false);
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
