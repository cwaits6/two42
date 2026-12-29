import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import type { ComponentProps } from "react";
import { AccessibilityInfo, Share, StyleSheet } from "react-native";

import type { BackupMade } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { colors } from "@/theme/tokens";

import { BackupFlow } from "./BackupFlow";
import { ARRIVING_MS } from "./Page";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("@/services", () => ({
  backend: {
    turnOnBackup: jest.fn(),
    makeNewKey: jest.fn(),
    dismissBackupOffer: jest.fn(async () => {}),
    restoreBackup: jest.fn(),
    restoreWithPasskey: jest.fn(),
    startFresh: jest.fn(async () => {}),
  },
}));

const KEY = "ABCDEFGHJKMNPQRSTVWXYZ23";
const DASHED = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23";
const OFFER = "Keep your messages if you get a new phone.";
const KEY_NOTICE = "This phone or your password app can't turn on backup with a passkey, so use this key instead.";
const NOT_CONFIRMED = "two42 couldn't confirm that your backup was stored. It tries again while the app is open.";
const WARNING =
  "Anyone who has this key and can sign in to your account can read your messages. Keep it only where you alone can open it.";

const viewer: Viewer = {
  userId: "me",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/New_York",
  churchName: "Sample Organization",
};

const turnOn = jest.mocked(backend.turnOnBackup);
const makeNewKey = jest.mocked(backend.makeNewKey);
const restore = jest.mocked(backend.restoreBackup);
const withPasskey = jest.mocked(backend.restoreWithPasskey);
const MADE: BackupMade = { ok: true, key: KEY, stored: true };

/** A press once the page has been up long enough to take one. */
async function press(target: Parameters<typeof fireEvent.press>[0]) {
  await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
  await fireEvent.press(target);
}
const tap = (label: string) => press(screen.getByRole("button", { name: label }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  jest.mocked(backend.dismissBackupOffer).mockResolvedValue(undefined);
  jest.mocked(backend.startFresh).mockResolvedValue(undefined);
  turnOn.mockResolvedValue(MADE);
  makeNewKey.mockResolvedValue(MADE);
});

afterEach(() => jest.useRealTimers());

const labels = () => screen.getAllByRole("button").map((button) => button.props.accessibilityLabel);
const mainButtons = () =>
  screen
    .getAllByRole("button")
    .filter((button) => StyleSheet.flatten(button.props.style).backgroundColor === colors.clay)
    .map((button) => button.props.accessibilityLabel);

async function open(prompt: ComponentProps<typeof BackupFlow>["prompt"], more: Partial<ComponentProps<typeof BackupFlow>> = {}) {
  const onDone = jest.fn();
  await render(<BackupFlow viewer={viewer} prompt={prompt} onDone={onDone} {...more} />);
  return onDone;
}

describe("the offer", () => {
  it("says why in one line, with one main button and no key", async () => {
    await open("offer");
    expect(screen.getByText(OFFER)).toBeTruthy();
    expect(labels()).toEqual(["Turn on backup", "Use a key instead", "Not now"]);
    expect(mainButtons()).toEqual(["Turn on backup"]);
    expect(screen.queryByTestId("messages-key")).toBeNull();
  });

  it("turns on with one tap, and only then says so", async () => {
    const onDone = await open("offer");
    expect(screen.queryByText("Backup is on.")).toBeNull();
    await tap("Turn on backup");
    expect(turnOn.mock.calls).toEqual([[viewer, "passkey"]]);
    expect(screen.getByText("Backup is on.")).toBeTruthy();
    expect(screen.queryByTestId("messages-key")).toBeNull();
    expect(mainButtons()).toEqual(["Done"]);
    await tap("Done");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stays where it was after a cancel, and a second tap works", async () => {
    turnOn.mockResolvedValueOnce({ ok: false, why: "declined" });
    const onDone = await open("offer");
    await tap("Turn on backup");
    expect(screen.getByRole("alert")).toHaveTextContent("Backup is still off. Tap Turn on backup to try again.");
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    await tap("Turn on backup");
    expect(screen.getByText("Backup is on.")).toBeTruthy();
  });

  it("opens the key page by itself when a passkey can't do it, with no error", async () => {
    turnOn.mockResolvedValueOnce({ ok: false, why: "needs_key" });
    await open("offer");
    await tap("Turn on backup");
    expect(turnOn.mock.calls).toEqual([
      [viewer, "passkey"],
      [viewer, "key"],
    ]);
    expect(screen.getByText("Your Messages key")).toBeTruthy();
    expect(screen.getByText(KEY_NOTICE)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Backup is on.")).toBeNull();
  });

  it.each([
    ["passkey", { ok: false, why: "failed", message: "Couldn’t turn on backup. Check your connection and try again." } as const],
    ["key", { ok: false, why: "failed", message: "Couldn’t back up your messages. Try again." } as const],
  ])("says so when turning on with a %s failed", async (how, failed) => {
    if (how === "key") turnOn.mockResolvedValueOnce({ ok: false, why: "needs_key" });
    turnOn.mockResolvedValueOnce(failed);
    await open("offer");
    await tap("Turn on backup");
    expect(screen.getByRole("alert")).toHaveTextContent(failed.message);
    expect(screen.getByText(OFFER)).toBeTruthy();
  });

  it("says backup isn't on yet while the server hasn't confirmed it", async () => {
    turnOn.mockResolvedValueOnce({ ...MADE, stored: false });
    await open("offer");
    await tap("Turn on backup");
    expect(screen.getByText("Backup isn't on yet")).toBeTruthy();
    expect(screen.getByText(NOT_CONFIRMED)).toBeTruthy();
    expect(screen.queryByText("Backup is on.")).toBeNull();
    expect(mainButtons()).toEqual(["Done"]);
  });

  it("Not now skips with no warning and makes no key", async () => {
    const onDone = await open("remind");
    await tap("Not now");
    expect(backend.dismissBackupOffer).toHaveBeenCalledWith(viewer);
    expect(onDone).toHaveBeenCalled();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("opens Messages when Not now couldn't be saved", async () => {
    jest.mocked(backend.dismissBackupOffer).mockRejectedValueOnce(new Error("disk full"));
    const onDone = await open("offer");
    await tap("Not now");
    expect(onDone).toHaveBeenCalled();
  });

  it("Cancel, from Settings, leaves without making a key", async () => {
    const onCancel = jest.fn();
    await open("offer", { onCancel });
    expect(labels()).toEqual(["Turn on backup", "Use a key instead", "Cancel"]);
    await tap("Cancel");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(turnOn).not.toHaveBeenCalled();
  });
});

describe("the key page", () => {
  const openKey = async (made: BackupMade = MADE) => {
    turnOn.mockResolvedValueOnce(made);
    const onDone = await open("offer");
    await tap("Use a key instead");
    return onDone;
  };

  it("shows the key, where to keep it and what happens without it", async () => {
    await openKey();
    expect(turnOn.mock.calls).toEqual([[viewer, "key"]]);
    for (const group of DASHED.split("-")) expect(screen.getByText(group)).toBeTruthy();
    expect(
      screen.getByText(
        "Keep this key somewhere safe, such as a note in a password app. Without a passkey or this key, older messages can't be recovered.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(WARNING)).toBeTruthy();
    expect(screen.queryByText(KEY_NOTICE)).toBeNull();
    expect(screen.queryByText(NOT_CONFIRMED)).toBeNull();
    expect(labels()).toEqual(["Copy key", "Done", "Share"]);
    expect(mainButtons()).toEqual(["Copy key"]);
  });

  it("says so when the backup isn't stored yet", async () => {
    await openKey({ ...MADE, stored: false });
    expect(screen.getByText(NOT_CONFIRMED)).toBeTruthy();
    expect(screen.getByTestId("messages-key")).toBeTruthy();
  });

  it("shows something after every copy, and Done becomes the main button without moving", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const onDone = await openKey();
    await tap("Copy key");
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(DASHED);
    expect(announce).toHaveBeenCalledWith("Copied");
    expect(labels()).toEqual(["Copied", "Done", "Share"]);
    expect(mainButtons()).toEqual(["Done"]);
    await act(async () => jest.advanceTimersByTime(2000));
    expect(labels()).toEqual(["Copy again", "Done", "Share"]);
    await tap("Done");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("says so each time the key couldn't be copied", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const failure = "Couldn't copy the key. Write it down instead.";
    await openKey();
    jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("no clipboard"));
    await tap("Copy key");
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    await tap("Copy key");
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    expect(announce.mock.calls).toEqual([[failure], [failure]]);
    expect(mainButtons()).toEqual(["Copy key"]);
  });

  it("shares the key alone, and a closed or broken share sheet leaves the page", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValueOnce({ action: Share.dismissedAction, activityType: undefined });
    await openKey();
    await tap("Share");
    expect(share).toHaveBeenCalledWith({ message: DASHED });
    expect(mainButtons()).toEqual(["Copy key"]);
    share.mockRejectedValueOnce(new Error("no sheet"));
    await tap("Share");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't open the share sheet. Copy the key instead.");
    share.mockResolvedValueOnce({ action: Share.sharedAction, activityType: undefined });
    await tap("Share");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mainButtons()).toEqual(["Done"]);
  });

  // The phone flow crops its screenshots to these parts.
  it("keeps the key out of every part of the page that is screenshotted", async () => {
    await openKey();
    for (const part of ["backup-key", "backup-key-buttons"]) {
      const inside = within(screen.getByTestId(part));
      expect(inside.queryByTestId("messages-key")).toBeNull();
      for (const group of DASHED.split("-")) expect(inside.queryByText(new RegExp(group))).toBeNull();
    }
  });
});

describe("restoring with a passkey", () => {
  it("brings the messages back with one tap", async () => {
    withPasskey.mockResolvedValue({ ok: true });
    const onDone = await open("restore");
    expect(screen.getByText("Use the passkey you turned on backup with.")).toBeTruthy();
    expect(labels()).toEqual(["Restore my messages", "Use a key instead", "Start fresh"]);
    expect(mainButtons()).toEqual(["Restore my messages"]);
    await tap("Restore my messages");
    expect(withPasskey).toHaveBeenCalledWith(viewer);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ ok: false, why: "declined" }, "Nothing was restored. Tap Restore my messages to try again."],
    [{ ok: false, why: "wait", until: "2026-12-18T20:45:00Z" }, "Too many tries. You can try again at 3:45 PM."],
    [{ ok: false, why: "failed", message: "Your backup changed on another phone. Try again." }, "Your backup changed on another phone. Try again."],
  ] as const)("stays where it was when nothing came back: %j", async (result, message) => {
    withPasskey.mockResolvedValue(result);
    const onDone = await open("restore");
    await tap("Restore my messages");
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Restore my messages" })).toBeEnabled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("opens the key entry by itself when the passkey can't do it", async () => {
    withPasskey.mockResolvedValue({ ok: false, why: "needs_key" });
    await open("restore");
    await tap("Restore my messages");
    expect(screen.getByTestId("backup-key-field")).toBeTruthy();
    expect(
      screen.getByText(
        "This phone or your password app can't open the backup with your passkey. Enter your Messages key. If you don't have it, get it in Settings on your old phone.",
      ),
    ).toBeTruthy();
    expect(mainButtons()).toEqual(["Restore messages"]);
  });

  it("Use a key instead opens the key entry, and Back returns", async () => {
    await open("restore");
    await tap("Use a key instead");
    expect(screen.getByText("Enter your Messages key.")).toBeTruthy();
    await tap("Back");
    expect(screen.getByText("Restore my messages")).toBeTruthy();
  });
});

describe("restoring with a key", () => {
  it("shows at once when no passkey opens the backup", async () => {
    await open("restoreKey");
    expect(labels()).toEqual(["Show key", "Restore messages", "Start fresh"]);
    expect(mainButtons()).toEqual(["Restore messages"]);
  });

  // Keys saved by an earlier version are website passwords, which only such a field is offered.
  it("asks for the key in a password field AutoFill can fill", async () => {
    await open("restoreKey");
    const field = screen.getByTestId("backup-key-field");
    expect(field.props.textContentType).toBe("password");
    expect(field.props.autoComplete).toBe("current-password");
    expect(field.props.secureTextEntry).toBe(true);
    await tap("Show key");
    expect(screen.getByTestId("backup-key-field").props.secureTextEntry).toBe(false);
    await tap("Hide key");
    expect(screen.getByTestId("backup-key-field").props.secureTextEntry).toBe(true);
  });

  it("restores with the right key", async () => {
    restore.mockResolvedValue({ ok: true });
    const onDone = await open("restoreKey");
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), DASHED);
    await tap("Restore messages");
    expect(restore).toHaveBeenCalledWith(viewer, DASHED);
    expect(onDone).toHaveBeenCalled();
  });

  it("says a wrong key doesn't match, until the key is changed", async () => {
    restore.mockResolvedValue({ ok: false, why: "wrong_key" });
    await open("restoreKey");
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "nope");
    await tap("Restore messages");
    expect(screen.getByText("That key doesn't match.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "nope2");
    expect(screen.queryByText("That key doesn't match.")).toBeNull();
  });

  it("shows when restoring can be tried again after five tries", async () => {
    restore.mockResolvedValue({ ok: false, why: "wait", until: "2026-12-18T20:45:00Z" });
    await open("restoreKey");
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "ABCD");
    await tap("Restore messages");
    expect(screen.getByText("Too many tries. You can try again at 3:45 PM.")).toBeTruthy();
  });
});

describe("Start fresh", () => {
  it.each([
    ["restore", "Restore my messages"],
    ["restoreKey", "Restore messages"],
  ] as const)("Back returns to %s, with nothing changed", async (prompt, button) => {
    await open(prompt);
    await tap("Start fresh");
    expect(mainButtons()).toEqual(["Start fresh"]);
    await tap("Back");
    expect(screen.getByRole("button", { name: button })).toBeTruthy();
    expect(backend.startFresh).not.toHaveBeenCalled();
  });

  it("says what happens, then offers a backup of what comes next, after a failure too", async () => {
    jest.mocked(backend.startFresh).mockRejectedValueOnce(new Error("disk full"));
    await open("restore");
    await tap("Start fresh");
    expect(screen.getByText(/^You'll get new messages from now on\./)).toBeTruthy();
    await press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t save that on this phone. Try again.");
    await press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(screen.getByText(OFFER)).toBeTruthy();
  });
});

describe("a new key", () => {
  it("says the old one stops working, then shows the new one", async () => {
    await open("newKey", { onCancel: jest.fn() });
    expect(screen.getByText("Your old key stops working. Save the new one where you keep your keys.")).toBeTruthy();
    expect(labels()).toEqual(["Make a new key", "Cancel"]);
    expect(mainButtons()).toEqual(["Make a new key"]);
    expect(makeNewKey).not.toHaveBeenCalled();
    await tap("Make a new key");
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("says the phone asks for a passkey when one opens the backup", async () => {
    await open("newKey", { passkey: true, onCancel: jest.fn() });
    expect(screen.getByText(/Your phone asks for your passkey, so it opens the new backup too\.$/)).toBeTruthy();
  });

  it.each([
    [{ ok: false, why: "declined" }, "Nothing was changed. Your old key still works."],
    [
      { ok: false, why: "needs_key" },
      "This phone or your password app can't use your passkey, so nothing was changed. To use a key alone, turn off backup, then turn it on with a key.",
    ],
    [{ ok: false, why: "failed", message: "Couldn’t back up your messages. Try again." }, "Couldn’t back up your messages. Try again."],
  ] as const)("says nothing changed: %j", async (result, message) => {
    makeNewKey.mockResolvedValue(result);
    await open("newKey", { onCancel: jest.fn() });
    await tap("Make a new key");
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByTestId("messages-key")).toBeNull();
  });
});

describe("moving between pages", () => {
  it("moves VoiceOver to the title of each page that takes the last one's place", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => {});
    await open("restore");
    await act(async () => jest.advanceTimersByTime(1000));
    expect(focus).not.toHaveBeenCalled();
    for (const [at, id] of ["backup-use-key", "backup-start-fresh-open", "backup-start-fresh-confirm", "backup-turn-on"].entries()) {
      await press(screen.getByTestId(id));
      await act(async () => jest.advanceTimersByTime(1000));
      expect(focus).toHaveBeenCalledTimes(at + 1);
      expect(focus).toHaveBeenLastCalledWith(expect.anything(), "focus");
    }
  });

  it("leaves an error on the page it happened on", async () => {
    withPasskey.mockResolvedValue({ ok: false, why: "declined" });
    await open("restore");
    await tap("Restore my messages");
    await tap("Use a key instead");
    expect(screen.queryByText(/Nothing was restored/)).toBeNull();
  });

  it("ignores the second tap of a double tap on the page that just appeared", async () => {
    await open("restore");
    await tap("Use a key instead");
    await fireEvent.press(screen.getByRole("button", { name: "Start fresh" }));
    expect(screen.queryByTestId("backup-start-fresh")).toBeNull();
    await tap("Start fresh");
    expect(screen.getByTestId("backup-start-fresh")).toBeTruthy();
  });
});

describe("one choice at a time", () => {
  it("holds every button on the offer while the phone asks for the passkey", async () => {
    let finish: (value: BackupMade) => void = () => {};
    turnOn.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await open("offer");
    await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
    const making = fireEvent.press(screen.getByTestId("backup-turn-on"));
    await jest.advanceTimersByTimeAsync(0);
    const ids = ["backup-turn-on", "backup-use-key", "backup-not-now"];
    for (const id of ids) expect(screen.getByTestId(id)).toBeDisabled();
    finish({ ok: false, why: "declined" });
    await making;
    for (const id of ids) expect(screen.getByTestId(id)).toBeEnabled();
  });

  it("holds every button while restoring", async () => {
    let finish: (value: { ok: false; why: "declined" }) => void = () => {};
    withPasskey.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await open("restore");
    await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
    const restoring = fireEvent.press(screen.getByTestId("backup-restore-passkey"));
    await jest.advanceTimersByTimeAsync(0);
    for (const id of ["backup-restore-passkey", "backup-use-key", "backup-start-fresh-open"]) expect(screen.getByTestId(id)).toBeDisabled();
    expect(screen.getByText("Restoring your messages…")).toBeTruthy();
    finish({ ok: false, why: "declined" });
    await restoring;
  });
});
