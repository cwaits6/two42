import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { AccessibilityInfo, Share, StyleSheet } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { colors } from "@/theme/tokens";

import { credentials } from "../../../../modules/two42-credentials";

import { ARRIVING_MS, BackupFlow } from "./BackupFlow";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("../../../../modules/two42-credentials", () => ({ credentials: { savePassword: jest.fn() } }));
jest.mock("@/config", () => ({ API_URL: "https://app.two42.io" }));
jest.mock("@/services", () => ({
  backend: {
    turnOnBackup: jest.fn(),
    dismissBackupOffer: jest.fn(async () => {}),
    restoreBackup: jest.fn(),
    startFresh: jest.fn(async () => {}),
  },
}));

const KEY = "ABCDEFGHJKMNPQRSTVWXYZ23";
const WARNING =
  "Anyone who has this key and can sign in to your account can read your messages. Keep it only where you alone can open it.";

const DASHED = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23";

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
const restore = jest.mocked(backend.restoreBackup);
const savePassword = jest.mocked(credentials!.savePassword);

/** A press once the page has been up long enough to take one. */
async function press(target: Parameters<typeof fireEvent.press>[0]) {
  await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
  await fireEvent.press(target);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  jest.mocked(backend.dismissBackupOffer).mockResolvedValue(undefined);
  jest.mocked(backend.startFresh).mockResolvedValue(undefined);
  turnOn.mockResolvedValue({ ok: true, key: KEY });
});

afterEach(() => jest.useRealTimers());

const labels = () => screen.getAllByRole("button").map((button) => button.props.accessibilityLabel);
const mainButtons = () =>
  screen
    .getAllByRole("button")
    .filter((button) => StyleSheet.flatten(button.props.style).backgroundColor === colors.clay)
    .map((button) => button.props.accessibilityLabel);

async function openOffer(onDone = jest.fn()) {
  await render(<BackupFlow viewer={viewer} prompt="offer" onDone={onDone} />);
  return onDone;
}

/** The page after a save that ended this way. */
async function trySave(result: "saved" | "asked" | "declined" | "failed") {
  savePassword.mockResolvedValue({ result });
  const onDone = await openOffer();
  await press(screen.getByText("Save to password app"));
  return onDone;
}

async function openOtherWays(onDone = jest.fn()) {
  await openOffer(onDone);
  await press(screen.getByText("Other ways to keep it"));
  return onDone;
}

describe("the offer", () => {
  it("names no password app, and keeps the other ways behind one choice", async () => {
    await openOffer();
    expect(screen.getByText("Keep your messages if you get a new phone")).toBeTruthy();
    expect(labels()).toEqual(["Save to password app", "Other ways to keep it", "Not now"]);
    expect(mainButtons()).toEqual(["Save to password app"]);
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.queryByText(/recovery code|iCloud|Google|Keychain/i)).toBeNull();
    // The key is shown only once it has been made.
    expect(screen.queryByTestId("messages-key")).toBeNull();
  });

  it("Not now skips with no warning and makes no key", async () => {
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="remind" onDone={onDone} />);
    await press(screen.getByText("Not now"));
    expect(backend.dismissBackupOffer).toHaveBeenCalledWith(viewer);
    expect(onDone).toHaveBeenCalled();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("saves the key under the web app's host, never the sign-in email", async () => {
    const onDone = await trySave("saved");
    expect(savePassword).toHaveBeenCalledWith("app.two42.io", "Messages key (Henry Mockingham)", DASHED, "two42 Messages Backup Key");
    expect(screen.getByText("Your key is saved")).toBeTruthy();
    expect(mainButtons()).toEqual(["Done"]);
    await press(screen.getByText("Done"));
    expect(onDone).toHaveBeenCalled();
  });

  it("asks when the phone doesn't say whether the key was saved, and takes Yes as the answer", async () => {
    const onDone = await trySave("asked");
    expect(screen.getByText("Did your password app save your key?")).toBeTruthy();
    expect(
      screen.getByText(
        "Your phone doesn't tell two42 what you chose. If you're not sure, look in your password app for \"Messages key\" and check that it has the key below. An older key won't open this backup. If nothing opened, choose No.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Your key is saved")).toBeNull();
    expect(labels()).toEqual(["Yes, it's saved", "No, it isn't"]);
    expect(mainButtons()).toEqual(["Yes, it's saved"]);
    expect(onDone).not.toHaveBeenCalled();
    await press(screen.getByText("Yes, it's saved"));
    expect(onDone).toHaveBeenCalled();
  });

  it("shows the new key where it asks, to tell it from an older one saved under the same name", async () => {
    await trySave("asked");
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    for (const group of DASHED.split("-")) expect(screen.getByText(group)).toBeTruthy();
  });

  it("No leads to adding the same key by hand", async () => {
    await trySave("asked");
    await press(screen.getByText("No, it isn't"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.getByText("Copy the key and add it to your password app yourself, or keep it another way.")).toBeTruthy();
    for (const group of DASHED.split("-")) expect(screen.getByText(group)).toBeTruthy();
    expect(turnOn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["failed", "Your phone couldn't open a save sheet. Copy the key and add it to your password app yourself."],
    ["declined", "Copy the key and add it to your password app yourself, or keep it another way."],
  ] as const)("a save that %s gives steps for adding the key by hand, and no second Save", async (result, body) => {
    await trySave(result);
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.getByText(body)).toBeTruthy();
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    expect(screen.getByText("Tap Copy key.")).toBeTruthy();
    expect(
      screen.getByText(
        "Open your password app and add a new password. If it already has a Messages key of yours, change that one instead.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Paste the key as the password. Enter app.two42.io as the website and Messages key (Henry Mockingham) as the username.",
      ),
    ).toBeTruthy();
    expect(labels()).toEqual(["Copy key", "Done", "Other ways to keep it"]);
    expect(mainButtons()).toEqual(["Copy key"]);
    expect(screen.queryByText(/Proton|Bitwarden|1Password|Apple|iCloud|Google|Keychain/i)).toBeNull();
  });

  // The phone flow crops its screenshots to these parts.
  it("keeps the key out of every part of a page that is screenshotted", async () => {
    const noKeyIn = (...parts: string[]) => {
      expect(screen.getByTestId("messages-key")).toBeTruthy();
      for (const part of parts) {
        const inside = within(screen.getByTestId(part));
        expect(inside.queryByTestId("messages-key")).toBeNull();
        for (const group of DASHED.split("-")) expect(inside.queryByText(new RegExp(group))).toBeNull();
      }
    };
    await trySave("asked");
    noKeyIn("backup-ask", "backup-ask-buttons");
    await press(screen.getByText("No, it isn't"));
    noKeyIn("backup-not-saved", "backup-by-hand");
    await press(screen.getByText("Other ways to keep it"));
    await press(screen.getByText("Write it down"));
    noKeyIn("backup-write-down-buttons");
  });

  it("moves VoiceOver to the title of each page that takes the last one's place", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => {});
    savePassword.mockResolvedValue({ result: "asked" });
    await openOffer();
    await act(async () => jest.advanceTimersByTime(1000));
    expect(focus).not.toHaveBeenCalled();
    for (const [at, choice] of ["Save to password app", "No, it isn't", "Other ways to keep it", "Back"].entries()) {
      await press(screen.getByText(choice));
      await act(async () => jest.advanceTimersByTime(1000));
      expect(focus).toHaveBeenCalledTimes(at + 1);
      expect(focus).toHaveBeenLastCalledWith(expect.anything(), "focus");
    }
  });
});

describe("copying the key", () => {
  it("shows something after every tap, and never moves Done under it", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    await trySave("failed");
    await press(screen.getByText("Copy key"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(DASHED);
    expect(announce).toHaveBeenCalledWith("Copied");
    expect(labels()).toEqual(["Copied", "Done", "Other ways to keep it"]);
    expect(mainButtons()).toEqual(["Done"]);
    await press(screen.getByText("Copied"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(1);

    await act(async () => jest.advanceTimersByTime(2000));
    expect(labels()).toEqual(["Copy again", "Done", "Other ways to keep it"]);
    await press(screen.getByText("Copy again"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Copied")).toBeTruthy();
    expect(mainButtons()).toEqual(["Done"]);
  });

  it("Done leaves the page once the key has been copied", async () => {
    const onDone = await trySave("failed");
    await press(screen.getByText("Copy key"));
    expect(onDone).not.toHaveBeenCalled();
    await press(screen.getByText("Done"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("says so each time the key couldn't be copied", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const failure = "Couldn't copy the key. Write it down instead.";
    await trySave("failed");
    jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("no clipboard"));
    await press(screen.getByText("Copy key"));
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    await press(screen.getByText("Copy key"));
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    expect(announce.mock.calls).toEqual([[failure], [failure]]);
    expect(mainButtons()).toEqual(["Copy key"]);
    await press(screen.getByText("Copy key"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Copied")).toBeTruthy();
  });
});

describe("the other ways", () => {
  it("has one main button, and the warning under Save somewhere else", async () => {
    await openOtherWays();
    expect(screen.getByText("Other ways to keep your key")).toBeTruthy();
    expect(labels()).toEqual(["Write it down", "Save somewhere else", "Back"]);
    expect(mainButtons()).toEqual(["Write it down"]);
    expect(screen.getByText(WARNING)).toBeTruthy();
    await press(screen.getByText("Back"));
    expect(screen.getByText("Not now")).toBeTruthy();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("Back returns to the key once there is one, never to the offer", async () => {
    await trySave("declined");
    await press(screen.getByText("Other ways to keep it"));
    await press(screen.getByText("Back"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.queryByText("Not now")).toBeNull();
  });

  it("Save somewhere else opens the share sheet with the key alone", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    const onDone = await openOtherWays();
    await press(screen.getByText("Save somewhere else"));
    expect(share).toHaveBeenCalledWith({ message: DASHED });
    expect(onDone).toHaveBeenCalled();
  });

  it("a share closed twice leads back to the same key each time", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    const onDone = await openOtherWays();
    await press(screen.getByText("Save somewhere else"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.queryByText(/couldn't open a save sheet/)).toBeNull();
    await press(screen.getByText("Other ways to keep it"));
    await press(screen.getByText("Save somewhere else"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(share).toHaveBeenCalledTimes(2);
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("closing the share sheet doesn't say the phone couldn't open a save sheet, even after that happened", async () => {
    jest.spyOn(Share, "share").mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    await trySave("failed");
    expect(screen.getByText(/couldn't open a save sheet/)).toBeTruthy();
    await press(screen.getByText("Other ways to keep it"));
    await press(screen.getByText("Save somewhere else"));
    expect(screen.getByText("Copy the key and add it to your password app yourself, or keep it another way.")).toBeTruthy();
    expect(screen.queryByText(/couldn't open a save sheet/)).toBeNull();
  });

  it("Write it down shows the key in six groups with Done and Copy key only", async () => {
    const share = jest.spyOn(Share, "share");
    await openOtherWays();
    await press(screen.getByText("Write it down"));
    expect(screen.getByText("Your Messages key")).toBeTruthy();
    for (const group of DASHED.split("-")) expect(screen.getByText(group)).toBeTruthy();
    expect(labels()).toEqual(["Done", "Copy key"]);
    expect(mainButtons()).toEqual(["Done"]);
    expect(
      screen.getByText(
        "To add the key to a password app yourself, copy it and enter app.two42.io as the website and Messages key (Henry Mockingham) as the username.",
      ),
    ).toBeTruthy();
    await press(screen.getByText("Copy key"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(DASHED);
    expect(screen.getByText("Copied")).toBeTruthy();
    expect(mainButtons()).toEqual(["Done"]);
    expect(share).not.toHaveBeenCalled();
  });
});

describe("turning backup on", () => {
  it.each(["Save to password app", "Save somewhere else", "Write it down"])(
    "says so when %s couldn't turn on backup, and a second press works",
    async (choice) => {
      savePassword.mockResolvedValue({ result: "saved" });
      const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
      turnOn.mockResolvedValueOnce({ ok: false, message: "Couldn’t back up your messages. Try again." });
      const onDone = choice === "Save to password app" ? await openOffer() : await openOtherWays();
      await press(screen.getByText(choice));
      expect(await screen.findByText("Couldn’t back up your messages. Try again.")).toBeTruthy();
      expect(savePassword).not.toHaveBeenCalled();
      expect(share).not.toHaveBeenCalled();
      expect(onDone).not.toHaveBeenCalled();

      await press(screen.getByText(choice));
      expect(turnOn).toHaveBeenCalledTimes(2);
      if (choice === "Save to password app") expect(await screen.findByText("Your key is saved")).toBeTruthy();
      else if (choice === "Save somewhere else") expect(onDone).toHaveBeenCalled();
      else expect(await screen.findByText("Your Messages key")).toBeTruthy();
      expect(screen.queryByText("Couldn’t back up your messages. Try again.")).toBeNull();
    },
  );
});

describe("moving between pages", () => {
  it("leaves an error on the page it happened on", async () => {
    turnOn.mockResolvedValueOnce({ ok: false, message: "Couldn’t back up your messages. Try again." });
    await openOffer();
    await press(screen.getByText("Save to password app"));
    expect(screen.getByRole("alert")).toBeTruthy();
    await press(screen.getByText("Other ways to keep it"));
    expect(screen.getByText("Other ways to keep your key")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Cancel leaves without making a key", async () => {
    const onCancel = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="offer" title="Save your Messages key" onCancel={onCancel} onDone={jest.fn()} />);
    await press(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("ignores the second tap of a double tap on the page that just appeared", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    await render(<BackupFlow viewer={viewer} prompt="offer" title="Save your Messages key" onCancel={jest.fn()} onDone={jest.fn()} />);
    await press(screen.getByText("Other ways to keep it"));
    await fireEvent.press(screen.getByText("Save somewhere else"));
    expect(turnOn).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    await press(screen.getByText("Save somewhere else"));
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
  });
});

describe("restoring", () => {
  it("has one main button on Restore and on Start fresh", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    expect(mainButtons()).toEqual(["Restore messages"]);
    await press(screen.getByText("Start fresh"));
    expect(mainButtons()).toEqual(["Start fresh"]);
  });

  it("asks for the key in a password field AutoFill can fill", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    const field = screen.getByTestId("backup-key-field");
    expect(field.props.textContentType).toBe("password");
    expect(field.props.autoComplete).toBe("current-password");
    expect(field.props.secureTextEntry).toBe(true);
  });

  it("Show key shows the typed key, and Hide key hides it again", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await press(screen.getByText("Show key"));
    expect(screen.getByTestId("backup-key-field").props.secureTextEntry).toBe(false);
    await press(screen.getByText("Hide key"));
    expect(screen.getByTestId("backup-key-field").props.secureTextEntry).toBe(true);
  });

  it("Back on Start fresh returns to restoring, with nothing changed", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await press(screen.getByText("Start fresh"));
    await press(screen.getByText("Back"));
    expect(screen.getByTestId("backup-key-field")).toBeTruthy();
    expect(backend.startFresh).not.toHaveBeenCalled();
  });

  it("restores with the right key", async () => {
    restore.mockResolvedValue({ ok: true });
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={onDone} />);
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    await press(screen.getByText("Restore messages"));
    expect(restore).toHaveBeenCalledWith(viewer, "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    expect(onDone).toHaveBeenCalled();
  });

  it("says a wrong key doesn't match", async () => {
    restore.mockResolvedValue({ ok: false, why: "wrong_key" });
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "nope");
    await press(screen.getByText("Restore messages"));
    expect(await screen.findByText("That key doesn't match.")).toBeTruthy();
  });

  it("shows when restoring can be tried again after five tries", async () => {
    restore.mockResolvedValue({ ok: false, why: "wait", until: "2026-12-18T20:45:00Z" });
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "ABCD");
    await press(screen.getByText("Restore messages"));
    expect(await screen.findByText("Too many tries. You can try again at 3:45 PM.")).toBeTruthy();
  });

  it("Start fresh says what happens, then offers a backup of what comes next", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await press(screen.getByText("Start fresh"));
    expect(
      screen.getByText(
        "You'll get new messages from now on. Older messages can't be shown here because only your old phone could read them.",
      ),
    ).toBeTruthy();
    await press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(backend.startFresh).toHaveBeenCalledWith(viewer);
    expect(await screen.findByText("Keep your messages if you get a new phone")).toBeTruthy();
  });

  it("says so when Start fresh couldn't be saved, and lets the person try again", async () => {
    jest.mocked(backend.startFresh).mockRejectedValueOnce(new Error("disk full"));
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await press(screen.getByText("Start fresh"));
    await press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save that on this phone. Try again.");
    await press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(await screen.findByText("Keep your messages if you get a new phone")).toBeTruthy();
  });
});

describe("one choice at a time", () => {
  it("holds the offer's other buttons while a save is running", async () => {
    let finish: (value: { result: "asked" }) => void = () => {};
    savePassword.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await openOffer();
    await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
    const saving = fireEvent.press(screen.getByText("Save to password app"));
    await jest.advanceTimersByTimeAsync(0);
    expect(savePassword).toHaveBeenCalledTimes(1);
    for (const id of ["backup-password-app", "backup-other-ways", "backup-not-now"]) {
      expect(screen.getByTestId(id)).toBeDisabled();
    }
    finish({ result: "asked" });
    await saving;
    expect(screen.getByText("Did your password app save your key?")).toBeTruthy();
  });

  it.each([
    ["Other ways", undefined, ["backup-write-it-down", "backup-somewhere-else", "backup-other-ways-back"]],
    ["the offer in Settings", jest.fn(), ["backup-password-app", "backup-other-ways", "backup-cancel"]],
  ])("holds every button on %s while the key is being made", async (_page, onCancel, ids) => {
    let finish: (value: { ok: false; message: string }) => void = () => {};
    turnOn.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await render(<BackupFlow viewer={viewer} prompt="offer" onCancel={onCancel} onDone={jest.fn()} />);
    if (!onCancel) await press(screen.getByText("Other ways to keep it"));
    await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
    const making = fireEvent.press(screen.getByTestId(ids[0]));
    await jest.advanceTimersByTimeAsync(0);
    expect(turnOn).toHaveBeenCalledTimes(1);
    for (const id of ids) expect(screen.getByTestId(id)).toBeDisabled();
    finish({ ok: false, message: "Couldn’t back up your messages. Try again." });
    await making;
    for (const id of ids) expect(screen.getByTestId(id)).toBeEnabled();
  });

  it("ignores a key choice while Not now is still being saved", async () => {
    let finish = () => {};
    jest.mocked(backend.dismissBackupOffer).mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={onDone} />);
    const notNow = screen.getByText("Not now");
    const save = screen.getByText("Save to password app");
    await act(async () => jest.advanceTimersByTime(ARRIVING_MS));
    const dismissing = fireEvent.press(notNow);
    await jest.advanceTimersByTimeAsync(0);
    expect(backend.dismissBackupOffer).toHaveBeenCalled();
    finish();
    fireEvent.press(save);
    await dismissing;
    expect(turnOn).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it("opens Messages when Not now couldn't be saved", async () => {
    jest.mocked(backend.dismissBackupOffer).mockRejectedValueOnce(new Error("disk full"));
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={onDone} />);
    await press(screen.getByText("Not now"));
    expect(onDone).toHaveBeenCalled();
  });
});
