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
  backend: { backupStatus: jest.fn(), backupKey: jest.fn(), turnOnBackup: jest.fn(), makeNewKey: jest.fn(), turnOffBackup: jest.fn() },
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
    status.mockResolvedValue({ state: "off", passkey: false });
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
    status.mockResolvedValue({ state: "on", passkey: true });
    await tap("Done");
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
    expect(screen.getByTestId("messages-backup-settings")).toBeTruthy();
  });

  it("doesn't say backup is on while the server hasn't confirmed it", async () => {
    status.mockResolvedValue({ state: "waiting", passkey: true });
    await render(<MessagesBackup />);
    expect(await screen.findByText("Backup isn't on yet")).toBeTruthy();
    expect(screen.getByText(/couldn't confirm that your backup was stored/)).toBeTruthy();
    expect(screen.queryByText("Backup is on.")).toBeNull();
  });

  it("shows a key to keep, to someone who turned backup on with a passkey", async () => {
    status.mockResolvedValue({ state: "on", passkey: true });
    jest.mocked(backend.backupKey).mockResolvedValueOnce({ ok: false, why: "unreadable" }).mockResolvedValueOnce({ ok: true, key: KEY });
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Get a key to keep"));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't read your key on this phone. Try again.");
    await fireEvent.press(screen.getByText("Get a key to keep"));
    expect(screen.getByText("Your Messages key")).toBeTruthy();
    expect(screen.getByTestId("messages-key")).toBeTruthy();
    expect(backend.makeNewKey).not.toHaveBeenCalled();
    await tap("Done");
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
  });

  it("shows no key, and backup off, once another phone changed the backup", async () => {
    status.mockResolvedValue({ state: "on", passkey: true });
    jest.mocked(backend.backupKey).mockResolvedValue({ ok: false, why: "changed" });
    await render(<MessagesBackup />);
    const getKey = await screen.findByText("Get a key to keep");
    status.mockResolvedValue({ state: "off", passkey: false });
    await fireEvent.press(getKey);
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your backup was changed or turned off on another phone, so this phone's key no longer opens it. Check Messages backup on that phone.",
    );
    expect(screen.queryByTestId("messages-key")).toBeNull();
  });

  it("makes a new key, saying the old one stops working, and turns backup off", async () => {
    status.mockResolvedValue({ state: "on", passkey: false });
    jest.mocked(backend.turnOffBackup).mockResolvedValue({ ok: true });
    const alert = jest.spyOn(Alert, "alert");
    await render(<MessagesBackup />);
    await fireEvent.press(await screen.findByText("Make a new key"));
    expect(screen.getByText(/Your old key stops working/)).toBeTruthy();
    await tap("Cancel");
    expect(backend.makeNewKey).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Turn off backup"));
    const buttons = alert.mock.calls[0][2] as AlertButton[];
    status.mockResolvedValue({ state: "off", passkey: false });
    await buttons.find((b) => b.style === "destructive")!.onPress!();
    expect(backend.turnOffBackup).toHaveBeenCalled();
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
  });
});
