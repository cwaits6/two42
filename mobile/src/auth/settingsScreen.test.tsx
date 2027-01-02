import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { accountMessages, RESET_TOO_SOON } from "@/auth/account";
import { account } from "@/services";

import Settings from "@/app/(member)/profile/settings";

jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: () => {},
}));
jest.mock("@/services", () => ({
  account: { signInEmail: jest.fn(), sendResetLink: jest.fn(), changePassword: jest.fn(), changeEmail: jest.fn() },
  backend: { exportOwnData: jest.fn(), messagesEnabled: jest.fn(async () => false),
    passkeys: { ready: jest.fn(async () => ({ on: false, can: false })), state: jest.fn(), delete: jest.fn() } },
}));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", role: "member" }) }));
jest.mock("@/screens/account/shareDataFile", () => ({ shareDataFile: jest.fn() }));

const mocked = jest.mocked(account);

beforeEach(() => {
  jest.clearAllMocks();
  mocked.signInEmail.mockResolvedValue("maya@example.com");
});

it("shows the sign-in address", async () => {
  await render(<Settings />);
  expect(await screen.findByText("maya@example.com")).toBeTruthy();
});

it("says to wait when a reset link is asked for again too soon", async () => {
  mocked.sendResetLink.mockResolvedValue({ kind: "wait", text: RESET_TOO_SOON });
  await render(<Settings />);
  await fireEvent.press(await screen.findByText("Change password"));
  await fireEvent.press(screen.getByText("We’ll email you a link to reset it."));
  expect(mocked.sendResetLink).toHaveBeenCalledWith("maya@example.com");
  expect(await screen.findByText(RESET_TOO_SOON)).toBeTruthy();
});

it("shows the confirmation after an email change is sent", async () => {
  mocked.changeEmail.mockResolvedValue({ ok: true });
  await render(<Settings />);
  await fireEvent.press(await screen.findByText("Change email"));
  await fireEvent.changeText(screen.getByLabelText("New email address"), "new@example.com");
  await fireEvent.press(screen.getByText("Send confirmation links"));
  expect(mocked.changeEmail).toHaveBeenCalledWith("maya@example.com", "new@example.com");
  expect(await screen.findByText(accountMessages.emailLinksSent)).toBeTruthy();
  expect(screen.queryByLabelText("New email address")).toBeNull();
});

it.each([
  ["Change password", "Current password"],
  ["Change email", "New email address"],
])("opens %s only over the sign-in address as it is now", async (button, field) => {
  await (await render(<Settings />)).unmount();
  let answer: { land: (email: string) => void; fail: (error: Error) => void } = { land: () => {}, fail: () => {} };
  mocked.signInEmail.mockImplementation(() => new Promise((land, fail) => (answer = { land, fail })));
  await render(<Settings />);
  expect(screen.getByText("maya@example.com")).toBeTruthy();
  await act(async () => answer.fail(new Error("offline")));

  await fireEvent.press(screen.getByText(button));
  expect(screen.getByLabelText("Loading your sign-in details")).toBeTruthy();
  expect(screen.queryByLabelText(field)).toBeNull();
  await act(async () => answer.fail(new Error("offline")));
  expect(screen.getByText("Couldn’t load your sign-in details.")).toBeTruthy();
  expect(screen.queryByLabelText(field)).toBeNull();
  await fireEvent.press(screen.getByText("Try again"));
  await act(async () => answer.land("new@example.com"));
  expect(screen.getByText("new@example.com")).toBeTruthy();
  expect(screen.getByLabelText(field)).toBeTruthy();
});

it("keeps a reopened form open when the cancelled form's save lands", async () => {
  let land: (result: { ok: true }) => void = () => {};
  mocked.changeEmail.mockReturnValue(new Promise((resolve) => (land = resolve)));
  await render(<Settings />);
  await fireEvent.press(await screen.findByText("Change email"));
  await fireEvent.changeText(screen.getByLabelText("New email address"), "new@example.com");
  void fireEvent.press(screen.getByText("Send confirmation links"));
  await fireEvent.press(await screen.findByText("Cancel"));
  await fireEvent.press(screen.getByText("Change email"));
  await act(async () => land({ ok: true }));
  expect(await screen.findByText(accountMessages.emailLinksSent)).toBeTruthy();
  expect(screen.getByLabelText("New email address")).toBeTruthy();
});
