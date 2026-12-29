import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import MessagesBackup from "@/app/(member)/profile/messages-backup";
import Settings from "@/app/(member)/profile/settings";
import { backend } from "@/services";

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useFocusEffect: () => {},
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("../../../modules/two42-credentials", () => ({ credentials: null }));
jest.mock("@/services", () => ({
  account: { signInEmail: jest.fn(async () => "henry@example.test") },
  backend: { backupOn: jest.fn(), turnOnBackup: jest.fn(), turnOffBackup: jest.fn() },
  session: { get: jest.fn(() => ({ status: "signedIn", userId: "u1", recovering: false })) },
}));
jest.mock("@/screens/messages/messagesState", () => ({ useMessagesEnabled: () => true }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", orgId: "o1", role: "member" }) }));
jest.mock("./shareDataFile", () => ({ shareDataFile: jest.fn() }));

const HELP = "Saved on two42, encrypted. Only your Messages key can open it.";
const backupOn = jest.mocked(backend.backupOn);

beforeEach(() => jest.clearAllMocks());

/** A backup page takes no taps as it appears. */
const pageReady = () =>
  waitFor(() => expect(screen.getByTestId("backup-choices").props.pointerEvents).toBe("auto"));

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
    backupOn.mockResolvedValue(false);
    jest.mocked(backend.turnOnBackup).mockResolvedValue({ ok: true, key: "ABCDEFGHJKMNPQRSTVWXYZ23" });
    await render(<MessagesBackup />);
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
    expect(screen.getByText(HELP)).toBeTruthy();
    await fireEvent.press(screen.getByText("Turn on backup"));
    expect(screen.getByText("Save to password app")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
    expect(screen.queryByText("Not now")).toBeNull();
    await pageReady();
    await fireEvent.press(screen.getByText("Other ways to keep it"));
    await pageReady();
    await fireEvent.press(screen.getByText("Write it down"));
    expect(await screen.findByText("Your Messages key")).toBeTruthy();
    backupOn.mockResolvedValue(true);
    await pageReady();
    await fireEvent.press(screen.getByText("Done"));
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
  });

  it("makes a new key, saying the old one stops working, and turns backup off", async () => {
    backupOn.mockResolvedValue(true);
    jest.mocked(backend.turnOffBackup).mockResolvedValue({ ok: true });
    const alert = jest.spyOn(Alert, "alert");
    await render(<MessagesBackup />);
    expect(await screen.findByText("Backup is on.")).toBeTruthy();
    expect(screen.getByText(/Your old key stops working/)).toBeTruthy();
    expect(screen.getByText("Make a new key")).toBeTruthy();
    await fireEvent.press(screen.getByText("Turn off backup"));
    const buttons = alert.mock.calls[0][2] as AlertButton[];
    backupOn.mockResolvedValue(false);
    await buttons.find((b) => b.style === "destructive")!.onPress!();
    expect(backend.turnOffBackup).toHaveBeenCalled();
    expect(await screen.findByText("Backup is off.")).toBeTruthy();
  });
});
