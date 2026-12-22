import { fireEvent, render, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { Share } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { credentials } from "../../../../modules/two42-credentials";

import { BackupFlow } from "./BackupFlow";
import { keyHost } from "./keepKey";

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
  jest.clearAllMocks();
  turnOn.mockResolvedValue({ ok: true, key: KEY });
});

describe("the offer", () => {
  it("names no password app, and puts the warning under Save somewhere else", async () => {
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={jest.fn()} />);
    expect(screen.getByText("Keep your messages if you get a new phone")).toBeTruthy();
    expect(screen.getByText("Save to password app")).toBeTruthy();
    expect(screen.getByText("Save somewhere else")).toBeTruthy();
    expect(screen.getByText(WARNING)).toBeTruthy();
    expect(screen.getByText("Write it down instead")).toBeTruthy();
    expect(screen.getByText("Not now")).toBeTruthy();
    expect(screen.queryByText(/recovery code|iCloud|Google|Keychain/i)).toBeNull();
    // The key is shown only under Write it down instead.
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

  it("saves the key to the password app under the web app's host, never the sign-in email", async () => {
    savePassword.mockResolvedValue("saved");
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={jest.fn()} />);
    await fireEvent.press(screen.getByText("Save to password app"));
    expect(savePassword).toHaveBeenCalledWith("app.two42.io", "Messages key (Henry Mockingham)", "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    expect(await screen.findByText("Your key is saved")).toBeTruthy();
  });

  it("shows the key and the other ways to keep it when the password app didn't save it", async () => {
    savePassword.mockResolvedValue("not_saved");
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={jest.fn()} />);
    await fireEvent.press(screen.getByText("Save to password app"));
    expect(await screen.findByText("Your key wasn't saved")).toBeTruthy();
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    expect(screen.getByText("ABCD")).toBeTruthy();
    expect(screen.getByText("Save to password app")).toBeTruthy();
    expect(screen.getByText("Save somewhere else")).toBeTruthy();
    expect(screen.getByText(WARNING)).toBeTruthy();
    expect(screen.getByText("Copy")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    // Trying again keeps the same key.
    savePassword.mockResolvedValue("saved");
    await fireEvent.press(screen.getByText("Save to password app"));
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Your key is saved")).toBeTruthy();
  });

  it("Save somewhere else opens the share sheet with the key alone", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    const onDone = jest.fn();
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={onDone} />);
    await fireEvent.press(screen.getByText("Save somewhere else"));
    expect(share).toHaveBeenCalledWith({ message: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23" });
    expect(onDone).toHaveBeenCalled();
  });

  it("Write it down instead shows the key in six groups with Copy and Done only", async () => {
    const share = jest.spyOn(Share, "share");
    await render(<BackupFlow viewer={viewer} prompt="offer" onDone={jest.fn()} />);
    await fireEvent.press(screen.getByText("Write it down instead"));
    expect(await screen.findByText("Your Messages key")).toBeTruthy();
    for (const group of ["ABCD", "EFGH", "JKMN", "PQRS", "TVWX", "YZ23"]) expect(screen.getByText(group)).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.props.accessibilityLabel)).toEqual(["Copy", "Done"]);
    await fireEvent.press(screen.getByText("Copy"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith("ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    expect(await screen.findByText("Copied")).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
  });

  it.each(["Save to password app", "Save somewhere else", "Write it down instead"])(
    "says so when %s couldn't turn on backup, and a second press works",
    async (choice) => {
      savePassword.mockResolvedValue("saved");
      const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
      turnOn.mockResolvedValueOnce({ ok: false, message: "Couldn’t back up your messages. Try again." });
      const onDone = jest.fn();
      await render(<BackupFlow viewer={viewer} prompt="offer" onDone={onDone} />);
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
    const writeDown = screen.getByText("Write it down instead");
    const dismissing = fireEvent.press(notNow);
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish();
    fireEvent.press(writeDown);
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

describe("the password app's host", () => {
  it("is the web app's own https host, and nothing else", () => {
    expect(keyHost("https://app.two42.io")).toBe("app.two42.io");
    expect(keyHost("http://localhost:3100")).toBeNull();
    expect(keyHost("")).toBeNull();
  });
});
