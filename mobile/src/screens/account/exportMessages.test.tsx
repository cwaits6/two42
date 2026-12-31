import { act, fireEvent, render, screen } from "@testing-library/react-native";

import ExportMessages from "@/app/(member)/profile/export-messages";
import Settings from "@/app/(member)/profile/settings";
import { MESSAGES_EXPORT_FILE } from "@/data/messages/export";
import { backend, session } from "@/services";
import { failureMessage } from "@/shared/errorCopy";

import { shareDataFile } from "./shareDataFile";

const mockPush = jest.fn();
let mockMessagesOn = true;

jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useFocusEffect: () => {},
}));
jest.mock("@/services", () => ({
  account: { signInEmail: jest.fn(async () => "henry@example.test") },
  backend: { ...jest.requireActual("@/screens/messages/lock/testOpenLock").openLock(), passkeys: { ready: jest.fn(async () => ({ on: false, can: false })), state: jest.fn(), delete: jest.fn() }, exportOwnData: jest.fn(), exportMessages: jest.fn() },
  session: { get: jest.fn(() => ({ status: "signedIn", userId: "u1", recovering: false })) },
}));
jest.mock("@/screens/messages/messagesState", () => ({ useMessagesEnabled: () => mockMessagesOn }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", orgId: "o1", role: "member" }) }));
jest.mock("./shareDataFile", () => ({ shareDataFile: jest.fn() }));

const exportMessages = jest.mocked(backend.exportMessages);
const sessionNow = jest.mocked(session.get);
const share = jest.mocked(shareDataFile);

beforeEach(() => {
  jest.clearAllMocks();
  mockMessagesOn = true;
  sessionNow.mockReturnValue({ status: "signedIn", userId: "u1", recovering: false });
});

describe("Settings › Messages", () => {
  it("opens Export my messages while the church has Messages on", async () => {
    await render(<Settings />);
    expect(screen.getByText("Messages")).toBeTruthy();
    await fireEvent.press(screen.getByText("Export my messages"));
    expect(mockPush).toHaveBeenCalledWith("/profile/export-messages");
  });

  it("isn't there when the church has Messages off", async () => {
    mockMessagesOn = false;
    await render(<Settings />);
    expect(screen.queryByTestId("messages-settings")).toBeNull();
    expect(screen.queryByText("Export my messages")).toBeNull();
  });
});

describe("Export my messages", () => {
  it("says the file is made on the phone and never sent to two42", async () => {
    await render(<ExportMessages />);
    expect(screen.getByText(/never sent to two42/)).toBeTruthy();
    expect(screen.getByText(/photos aren’t included/)).toBeTruthy();
  });

  it("hands the file the phone made to the share sheet under its own name", async () => {
    exportMessages.mockResolvedValue({ ok: true, json: '{"conversations":[]}' });
    share.mockResolvedValue(true);
    await render(<ExportMessages />);
    await fireEvent.press(screen.getByTestId("export-messages"));
    expect(exportMessages).toHaveBeenCalledWith({ userId: "u1", orgId: "o1", role: "member" });
    expect(share).toHaveBeenCalledWith('{"conversations":[]}', MESSAGES_EXPORT_FILE, expect.any(Function));
    expect(share.mock.calls[0][2]?.()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows why when the export fails, and opens no sheet", async () => {
    exportMessages.mockResolvedValue({ ok: false, message: "Couldn’t export your messages." });
    await render(<ExportMessages />);
    await fireEvent.press(screen.getByTestId("export-messages"));
    expect(await screen.findByText("Couldn’t export your messages.")).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
  });

  it("says so when the file couldn't be offered", async () => {
    exportMessages.mockResolvedValue({ ok: true, json: "{}" });
    share.mockResolvedValue(false);
    await render(<ExportMessages />);
    await fireEvent.press(screen.getByTestId("export-messages"));
    expect(await screen.findByText(failureMessage("export your messages"))).toBeTruthy();
  });

  it("offers no sheet when someone else signed in while it ran", async () => {
    let finish: (value: { ok: true; json: string }) => void = () => {};
    exportMessages.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<ExportMessages />);
    await fireEvent.press(screen.getByTestId("export-messages"));
    sessionNow.mockReturnValue({ status: "signedIn", userId: "u2", recovering: false });
    await act(async () => finish({ ok: true, json: "{}" }));
    expect(share).not.toHaveBeenCalled();
  });
});
