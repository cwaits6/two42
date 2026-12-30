import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import ProfileMenu from "@/app/(member)/profile/index";
import { backend, session } from "@/services";

const mockPush = jest.fn();

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(() => null, { Button: () => null });
  return { Stack: { Screen: () => null, Toolbar }, router: { push: jest.fn() }, useRouter: () => ({ push: mockPush, back: jest.fn() }) };
});
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "me", orgId: "o1", role: "member" }) }));
jest.mock("@/screens/churchAdmin/useRequestsWaiting", () => ({ useRequestsWaiting: () => null }));
jest.mock("@/shared/openWeb", () => ({ HELP_URL: "https://docs.two42.io", openWeb: jest.fn() }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null }));
jest.mock("@/services", () => ({
  backend: { signOutChoice: jest.fn() },
  session: { get: () => ({ status: "signedIn", userId: "me" }), signOut: jest.fn(async () => ({ ok: true })) },
}));

const choice = jest.mocked(backend.signOutChoice);
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

async function tapSignOut() {
  await render(<ProfileMenu />);
  await fireEvent.press(screen.getByTestId("profile-sign-out"));
  await act(async () => {});
}

beforeEach(() => jest.clearAllMocks());

describe("Profile › Sign out", () => {
  it.each(["lock", "delete"] as const)("opens its page when signing out would %s messages", async (answer) => {
    choice.mockResolvedValue(answer);
    await tapSignOut();
    expect(mockPush.mock.calls).toEqual([["/profile/sign-out"]]);
    expect(alert).not.toHaveBeenCalled();
    expect(session.signOut).not.toHaveBeenCalled();
  });

  it("opens its page when the phone can't say what it holds", async () => {
    choice.mockRejectedValue(new Error("disk"));
    await tapSignOut();
    expect(mockPush).toHaveBeenCalledWith("/profile/sign-out");
    expect(alert).not.toHaveBeenCalled();
  });

  it("asks once, with no page, when the phone holds no messages", async () => {
    choice.mockResolvedValue("none");
    await tapSignOut();
    expect(mockPush).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2] as AlertButton[];
    await act(async () => buttons.find((b) => b.text === "Sign out")!.onPress!());
    expect(session.signOut).toHaveBeenCalledTimes(1);
  });
});
