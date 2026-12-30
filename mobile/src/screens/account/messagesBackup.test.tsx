import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import MessagesBackup from "@/app/(member)/profile/messages-backup";
import Settings from "@/app/(member)/profile/settings";
import { ARRIVING_MS } from "@/screens/messages/backup/Page";
import { backend } from "@/services";

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useFocusEffect: () => {},
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("@/services", () => ({
  account: { signInEmail: jest.fn(async () => "henry@example.test") },
  backend: { ...jest.requireActual("@/screens/messages/lock/testOpenLock").openLock(), passkeys: { ready: jest.fn(async () => ({ on: false, can: false })), state: jest.fn(), delete: jest.fn() }, backupStatus: jest.fn(), backupKey: jest.fn(), turnOnBackup: jest.fn(), makeNewKey: jest.fn(), turnOffBackup: jest.fn(), restoreWithPasskey: jest.fn(), keySeen: jest.fn(async () => {}) },
  session: { get: jest.fn(() => ({ status: "signedIn", userId: "u1", recovering: false })) },
}));
jest.mock("@/screens/messages/messagesState", () => ({ useMessagesEnabled: () => true }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", orgId: "o1", role: "member" }) }));
jest.mock("./shareDataFile", () => ({ shareDataFile: jest.fn() }));

const HELP = "Saved on two42, encrypted. Only your passkey or your Messages key can open it.";
const KEY = "ABCDEFGHJKMNPQRSTVWXYZ23";
const status = jest.mocked(backend.backupStatus);

/** A press once a page that just appeared takes one. */
async function tap(label: string) {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50)));
  await fireEvent.press(screen.getByRole("button", { name: label }));
}

beforeEach(() => jest.clearAllMocks());

describe("Settings › Messages", () => {
  it("says where the backup is kept, and opens Messages backup", async () => {
    await render(<Settings />);
    expect(screen.getByText(HELP)).toBeTruthy();
    await fireEvent.press(screen.getByText("Messages backup"));
    expect(mockPush).toHaveBeenCalledWith("/profile/messages-backup");
  });
});

describe("Messages backup", () => {
  it("turns backup on later, after Not now, with the same choices as the offer", async () => {
    status.mockResolvedValue({ state: "off", passkeys: 0 });
    jest.mocked(backend.turnOnBackup).mockResolvedValue({ ok: true, key: KEY, stored: true });
    await render(<MessagesBackup />);
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
    expect(screen.getByText(HELP)).toBeTruthy();
    await fireEvent.press(screen.getByText("Turn on backup"));
    expect(screen.getByText("Keep your messages if you get a new phone.")).toBeTruthy();
    expect(screen.getByText("Use a key instead")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
    expect(screen.queryByText("Not now")).toBeNull();
    await tap("Turn on backup");
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    await tap("Done");
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
    expect(screen.getByTestId("messages-backup-settings")).toBeTruthy();
  });

  it.each(["passkey", "key"] as const)("offers first to restore a stored backup a %s opens", async (stored) => {
    status.mockResolvedValue({ state: "off", passkeys: 0, stored });
    jest.mocked(backend.restoreWithPasskey).mockResolvedValue({ ok: true });
    await render(<MessagesBackup />);
    expect(await screen.findByText("Backup is off on this phone.")).toBeTruthy();
    expect(screen.getByText("two42 has a backup of your messages that this phone hasn't restored.")).toBeTruthy();
    expect(screen.queryByText("Backup is off.")).toBeNull();
    const labels = () => screen.getAllByRole("button").map((button) => button.props.accessibilityLabel);
    expect(labels()).toEqual(["Restore my messages", "Turn on backup"]);
    await fireEvent.press(screen.getByText("Restore my messages"));
    expect(screen.getByTestId(stored === "passkey" ? "backup-restore" : "backup-restore-key")).toBeTruthy();
    await tap("Cancel");
    if (stored === "key") return;
    await fireEvent.press(await screen.findByText("Restore my messages"));
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    await tap("Restore my messages");
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
  });

  it("says so when it can't tell whether a backup is stored", async () => {
    status.mockResolvedValue({ state: "off", passkeys: 0, stored: "unknown" });
    await render(<MessagesBackup />);
    expect(await screen.findByText("Couldn't check whether two42 has a backup of your messages. Check your connection and try again.")).toBeTruthy();
    expect(screen.queryByText("Restore my messages")).toBeNull();
  });

  it("shows backup off after a new key found that another phone changed it", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 0 });
    jest.mocked(backend.makeNewKey).mockResolvedValue({ ok: false, why: "changed" });
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Make a new key"));
    await tap("Make a new key");
    expect(screen.getByRole("alert")).toHaveTextContent(/^Your backup was changed or turned off on another phone/);
    status.mockResolvedValue({ state: "off", passkeys: 0, stored: "key" });
    await tap("Cancel");
    expect(await screen.findByText("Backup is off on this phone.")).toBeTruthy();
  });

  it("says before making a new key that each of several passkeys has to be confirmed", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 2 });
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Make a new key"));
    expect(screen.getByText(/Your phone asks for each passkey that opens your backup\. A passkey you don't confirm stops opening it\.$/)).toBeTruthy();
  });

  it("doesn't say backup is on while the server hasn't confirmed it", async () => {
    status.mockResolvedValue({ state: "waiting", passkeys: 1 });
    await render(<MessagesBackup />);
    expect(await screen.findByText("Backup isn't on yet")).toBeTruthy();
    expect(screen.getByText(/couldn't confirm that your backup was stored/)).toBeTruthy();
    expect(screen.queryByText("Backup is on.")).toBeNull();
  });

  it("shows a key to keep, to someone who turned backup on with a passkey", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    jest.mocked(backend.backupKey).mockResolvedValueOnce({ ok: false, why: "unreadable" }).mockResolvedValueOnce({ ok: true, key: KEY, stored: true });
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Get a key to keep"));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't read your key on this phone. Try again.");
    await fireEvent.press(screen.getByText("Get a key to keep"));
    expect(screen.getByText("Your Messages key")).toBeTruthy();
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    expect(backend.makeNewKey).not.toHaveBeenCalled();
    await tap("Done");
    expect(backend.keySeen).toHaveBeenCalled();
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
  });

  it("says beside the key that its backup isn't stored yet", async () => {
    status.mockResolvedValue({ state: "waiting", passkeys: 1 });
    jest.mocked(backend.backupKey).mockResolvedValue({ ok: true, key: KEY, stored: false });
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Get a key to keep"));
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    expect(screen.getByText("two42 couldn't confirm that your backup was stored. It tries again while the app is open.")).toBeTruthy();
  });

  it("shows no key, and backup off, once another phone changed the backup", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    jest.mocked(backend.backupKey).mockResolvedValue({ ok: false, why: "changed" });
    await render(<MessagesBackup />);
    const getKey = await screen.findByText("Get a key to keep");
    status.mockResolvedValue({ state: "off", passkeys: 0 });
    await fireEvent.press(getKey);
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your backup was changed or turned off on another phone, so this phone's key no longer opens it. Check Messages backup on that phone.",
    );
    expect(screen.queryByTestId("messages-key")).toBeNull();
  });

  it("notes the key as seen once it is copied, before Done", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    jest.mocked(backend.backupKey).mockResolvedValue({ ok: true, key: KEY, stored: true });
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Get a key to keep"));
    await tap("Copy key");
    expect(backend.keySeen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("messages-key")).toBeTruthy();
  });

  it("leaves the key at once on Done, while an upload still holds the note that it was seen", async () => {
    status.mockResolvedValue({ state: "waiting", passkeys: 0 });
    jest.mocked(backend.backupKey).mockResolvedValue({ ok: true, key: KEY, stored: false });
    jest.mocked(backend.keySeen).mockReturnValueOnce(new Promise(() => {}));
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Get a key to keep"));
    await tap("Done");
    expect(backend.keySeen).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("messages-backup-settings")).toBeTruthy();
  });

  it("says that turning off stopped backup on this phone only, when another phone's backup is stored", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    jest.mocked(backend.turnOffBackup).mockResolvedValue({ ok: true, another: true });
    const alert = jest.spyOn(Alert, "alert");
    alert.mockClear();
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Turn off backup"));
    expect(alert.mock.calls[0][1]).toMatch(/stops on your other phones that share it/);
    status.mockResolvedValue({ state: "off", passkeys: 0, stored: "passkey" });
    await act(async () => (alert.mock.calls[0][2] as AlertButton[]).find((b) => b.style === "destructive")!.onPress!());
    expect(await screen.findByText("Backup is off on this phone.")).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Backup was turned off on this phone only. Another phone has stored a newer backup, and it is still on two42. To delete that one, turn off backup on that phone.",
    );
    // Once the person has been to restore it, the line would no longer be true.
    await fireEvent.press(screen.getByTestId("messages-backup-restore"));
    status.mockResolvedValue({ state: "on", passkeys: 1 });
    await tap("Cancel");
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
    expect(screen.queryByTestId("messages-backup-left-on")).toBeNull();
  });

  it("makes a new key, saying the old one stops working, and turns backup off", async () => {
    status.mockResolvedValue({ state: "on", passkeys: 0 });
    jest.mocked(backend.turnOffBackup).mockResolvedValue({ ok: true });
    const alert = jest.spyOn(Alert, "alert");
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Make a new key"));
    expect(screen.getByText(/Your old key stops working/)).toBeTruthy();
    await tap("Cancel");
    expect(backend.makeNewKey).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Turn off backup"));
    const buttons = alert.mock.calls[0][2] as AlertButton[];
    status.mockResolvedValue({ state: "off", passkeys: 0 });
    await buttons.find((b) => b.style === "destructive")!.onPress!();
    expect(backend.turnOffBackup).toHaveBeenCalled();
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
  });
});
