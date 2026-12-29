import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { AccessibilityInfo, Share, StyleSheet } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { colors } from "@/theme/tokens";

import { credentials } from "../../../../modules/two42-credentials";

import { BackupFlow } from "./BackupFlow";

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

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  jest.mocked(backend.dismissBackupOffer).mockResolvedValue(undefined);
  jest.mocked(backend.startFresh).mockResolvedValue(undefined);
  turnOn.mockResolvedValue({ ok: true, key: KEY });
});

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
  await fireEvent.press(screen.getByText("Save to password app"));
  return onDone;
}

async function openOtherWays(onDone = jest.fn()) {
  await openOffer(onDone);
  await fireEvent.press(screen.getByText("Other ways to keep it"));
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
    await fireEvent.press(screen.getByText("Not now"));
    expect(backend.dismissBackupOffer).toHaveBeenCalledWith(viewer);
    expect(onDone).toHaveBeenCalled();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("saves the key under the web app's host, never the sign-in email", async () => {
    const onDone = await trySave("saved");
    expect(savePassword).toHaveBeenCalledWith("app.two42.io", "Messages key (Henry Mockingham)", DASHED);
    expect(screen.getByText("Your key is saved")).toBeTruthy();
    expect(mainButtons()).toEqual(["Done"]);
    await fireEvent.press(screen.getByText("Done"));
    expect(onDone).toHaveBeenCalled();
  });

  it("asks when the phone doesn't say whether the key was saved, and takes Yes as the answer", async () => {
    const onDone = await trySave("asked");
    expect(screen.getByText("Did your password app save your key?")).toBeTruthy();
    expect(screen.queryByText("Your key is saved")).toBeNull();
    expect(labels()).toEqual(["Yes, it's saved", "No, it isn't"]);
    expect(mainButtons()).toEqual(["Yes, it's saved"]);
    expect(onDone).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Yes, it's saved"));
    expect(onDone).toHaveBeenCalled();
  });

  it("No leads to adding the same key by hand", async () => {
    await trySave("asked");
    await fireEvent.press(screen.getByText("No, it isn't"));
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
    expect(screen.getByText("Open your password app and add a new password.")).toBeTruthy();
    expect(
      screen.getByText("Paste the key as the password. Enter app.two42.io as the website and Messages key as the username."),
    ).toBeTruthy();
    expect(labels()).toEqual(["Copy key", "Done", "Other ways to keep it"]);
    expect(mainButtons()).toEqual(["Copy key"]);
    expect(screen.queryByText(/Proton|Bitwarden|1Password|Apple|iCloud|Google|Keychain/i)).toBeNull();
  });

  it("moves VoiceOver to the title of the page that took the last one's place", async () => {
    jest.useFakeTimers();
    try {
      const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => {});
      await openOffer();
      await act(async () => jest.advanceTimersByTime(1000));
      expect(focus).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText("Other ways to keep it"));
      await act(async () => jest.advanceTimersByTime(1000));
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledWith(expect.anything(), "focus");
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("copying the key", () => {
  it("shows something after every tap, and never moves Done under it", async () => {
    jest.useFakeTimers();
    try {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
      await trySave("failed");
      await fireEvent.press(screen.getByText("Copy key"));
      expect(Clipboard.setStringAsync).toHaveBeenCalledWith(DASHED);
      expect(announce).toHaveBeenCalledWith("Copied");
      expect(labels()).toEqual(["Copied", "Done", "Other ways to keep it"]);
      expect(mainButtons()).toEqual(["Done"]);
      await fireEvent.press(screen.getByText("Copied"));
      expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(1);

      await act(async () => jest.advanceTimersByTime(2000));
      expect(labels()).toEqual(["Copy again", "Done", "Other ways to keep it"]);
      await fireEvent.press(screen.getByText("Copy again"));
      expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Copied")).toBeTruthy();
      expect(mainButtons()).toEqual(["Done"]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("says so each time the key couldn't be copied", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const failure = "Couldn't copy the key. Write it down instead.";
    await trySave("failed");
    jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("no clipboard"));
    await fireEvent.press(screen.getByText("Copy key"));
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    await fireEvent.press(screen.getByText("Copy key"));
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    expect(announce.mock.calls).toEqual([[failure], [failure]]);
    expect(mainButtons()).toEqual(["Copy key"]);
    await fireEvent.press(screen.getByText("Copy key"));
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
    await fireEvent.press(screen.getByText("Back"));
    expect(screen.getByText("Not now")).toBeTruthy();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("Back returns to the key once there is one, never to the offer", async () => {
    await trySave("declined");
    await fireEvent.press(screen.getByText("Other ways to keep it"));
    await fireEvent.press(screen.getByText("Back"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.queryByText("Not now")).toBeNull();
  });

  it("Save somewhere else opens the share sheet with the key alone", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    const onDone = await openOtherWays();
    await fireEvent.press(screen.getByText("Save somewhere else"));
    expect(share).toHaveBeenCalledWith({ message: DASHED });
    expect(onDone).toHaveBeenCalled();
  });

  it("a share closed twice leads back to the same key each time", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    const onDone = await openOtherWays();
    await fireEvent.press(screen.getByText("Save somewhere else"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.queryByText(/couldn't open a save sheet/)).toBeNull();
    await fireEvent.press(screen.getByText("Other ways to keep it"));
    await fireEvent.press(screen.getByText("Save somewhere else"));
    expect(screen.getByText("Your key wasn't saved")).toBeTruthy();
    expect(share).toHaveBeenCalledTimes(2);
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("Write it down shows the key in six groups with Done and Copy key only", async () => {
    const share = jest.spyOn(Share, "share");
    await openOtherWays();
    await fireEvent.press(screen.getByText("Write it down"));
    expect(screen.getByText("Your Messages key")).toBeTruthy();
    for (const group of DASHED.split("-")) expect(screen.getByText(group)).toBeTruthy();
    expect(labels()).toEqual(["Done", "Copy key"]);
    expect(mainButtons()).toEqual(["Done"]);
    await fireEvent.press(screen.getByText("Copy key"));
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
      await fireEvent.press(screen.getByText(choice));
      expect(await screen.findByText("Couldn’t back up your messages. Try again.")).toBeTruthy();
      expect(savePassword).not.toHaveBeenCalled();
      expect(share).not.toHaveBeenCalled();
      expect(onDone).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByText(choice));
      expect(turnOn).toHaveBeenCalledTimes(2);
      if (choice === "Save to password app") expect(await screen.findByText("Your key is saved")).toBeTruthy();
      else if (choice === "Save somewhere else") expect(onDone).toHaveBeenCalled();
      else expect(await screen.findByText("Your Messages key")).toBeTruthy();
      expect(screen.queryByText("Couldn’t back up your messages. Try again.")).toBeNull();
    },
  );
});

describe("restoring", () => {
  it("has one main button on Restore and on Start fresh", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    expect(mainButtons()).toEqual(["Restore messages"]);
    await fireEvent.press(screen.getByText("Start fresh"));
    expect(mainButtons()).toEqual(["Start fresh"]);
  });

  it("asks for the key in a password field AutoFill can fill", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    const field = screen.getByTestId("backup-key-field");
    expect(field.props.textContentType).toBe("password");
    expect(field.props.autoComplete).toBe("current-password");
    expect(field.props.secureTextEntry).toBe(true);
  });

  it("restores with the right key", async () => {
    restore.mockResolvedValue({ ok: true });
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={onDone} />);
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    await fireEvent.press(screen.getByText("Restore messages"));
    expect(restore).toHaveBeenCalledWith(viewer, "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    expect(onDone).toHaveBeenCalled();
  });

  it("says a wrong key doesn't match", async () => {
    restore.mockResolvedValue({ ok: false, why: "wrong_key" });
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "nope");
    await fireEvent.press(screen.getByText("Restore messages"));
    expect(await screen.findByText("That key doesn't match.")).toBeTruthy();
  });

  it("shows when restoring can be tried again after five tries", async () => {
    restore.mockResolvedValue({ ok: false, why: "wait", until: "2026-12-18T20:45:00Z" });
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId("backup-key-field"), "ABCD");
    await fireEvent.press(screen.getByText("Restore messages"));
    expect(await screen.findByText("Too many tries. You can try again at 3:45 PM.")).toBeTruthy();
  });

  it("Start fresh says what happens, then offers a backup of what comes next", async () => {
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await fireEvent.press(screen.getByText("Start fresh"));
    expect(
      screen.getByText(
        "You'll get new messages from now on. Older messages can't be shown here because only your old phone could read them.",
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(backend.startFresh).toHaveBeenCalledWith(viewer);
    expect(await screen.findByText("Keep your messages if you get a new phone")).toBeTruthy();
  });

  it("says so when Start fresh couldn't be saved, and lets the person try again", async () => {
    jest.mocked(backend.startFresh).mockRejectedValueOnce(new Error("disk full"));
    await render(<BackupFlow viewer={viewer} prompt="restore" onDone={jest.fn()} />);
    await fireEvent.press(screen.getByText("Start fresh"));
    await fireEvent.press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save that on this phone. Try again.");
    await fireEvent.press(screen.getByTestId("backup-start-fresh-confirm"));
    expect(await screen.findByText("Keep your messages if you get a new phone")).toBeTruthy();
  });
});

describe("one choice at a time", () => {
  it("ignores a key choice while Not now is still being saved", async () => {
    let finish = () => {};
    jest.mocked(backend.dismissBackupOffer).mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={onDone} />);
    const notNow = screen.getByText("Not now");
    const save = screen.getByText("Save to password app");
    const dismissing = fireEvent.press(notNow);
    await new Promise((resolve) => setTimeout(resolve, 0));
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
    await fireEvent.press(screen.getByText("Not now"));
    expect(onDone).toHaveBeenCalled();
  });
});
