import { fireEvent, render, screen } from "@testing-library/react-native";

import { session } from "@/services";

import ForgotPassword from "@/app/forgot-password";

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock("@/services", () => ({ session: { sendPasswordReset: jest.fn() } }));

const sendPasswordReset = jest.mocked(session.sendPasswordReset);

async function sendTo(address: string) {
  await render(<ForgotPassword />);
  await fireEvent.changeText(screen.getByLabelText("Email"), address);
  await fireEvent.press(screen.getByText("Send link"));
}

beforeEach(() => sendPasswordReset.mockReset());

describe("sending the reset link again", () => {
  it("says another link is on its way when the resend goes through", async () => {
    sendPasswordReset.mockResolvedValue({ ok: true });
    await sendTo("maya@example.com");
    await fireEvent.press(screen.getByText("Send again"));
    expect(sendPasswordReset).toHaveBeenLastCalledWith("maya@example.com");
    expect(screen.getByText("If an account uses this email, another link is on its way.")).toBeTruthy();
  });

  it("shows the refusal and no confirmation when the resend fails", async () => {
    sendPasswordReset.mockResolvedValueOnce({ ok: true });
    sendPasswordReset.mockResolvedValueOnce({ ok: false, message: "Couldn't reach two42. Check your connection and try again." });
    await sendTo("maya@example.com");
    await fireEvent.press(screen.getByText("Send again"));
    expect(screen.getByText("Couldn't reach two42. Check your connection and try again.")).toBeTruthy();
    expect(screen.queryByText("If an account uses this email, another link is on its way.")).toBeNull();
  });
});
