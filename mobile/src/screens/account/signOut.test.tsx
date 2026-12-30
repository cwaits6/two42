import { act, fireEvent, render, screen } from "@testing-library/react-native";

import type { SignOutChoice } from "@/data/messages/types";
import { backend, session } from "@/services";

import { SignOut } from "./SignOut";

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/services", () => ({
  backend: { signOutChoice: jest.fn() },
  session: { get: () => ({ status: "signedIn", userId: "me" }), signOut: jest.fn(async () => ({ ok: true })) },
}));

const LOCKS = "Your messages stay locked on this phone for 90 days. If you remove the phone's passcode, they can't be opened again.";
const DELETES = "This phone has no passcode, so signing out deletes your messages from it. To keep them, set a passcode first.";
const CHOICE = "Delete my messages from this phone";

const signOutChoice = jest.mocked(backend.signOutChoice);
const signOut = jest.mocked(session.signOut);
const onCancel = jest.fn();
const onBusy = jest.fn();

async function show(choice: SignOutChoice) {
  signOutChoice.mockResolvedValue(choice);
  await render(<SignOut userId="me" onCancel={onCancel} onBusy={onBusy} />);
  await act(async () => {});
}

beforeEach(() => jest.clearAllMocks());

describe("the sign-out page", () => {
  it("on a phone with a passcode, says the messages stay locked and keeps them unless asked", async () => {
    await show("lock");
    expect(screen.getByText("Sign out of two42?")).toBeTruthy();
    expect(screen.getByText(LOCKS)).toBeTruthy();
    expect(screen.queryByText(DELETES)).toBeNull();
    expect(screen.getByText(CHOICE)).toBeTruthy();
    expect(screen.getByText("Choose this if you share this phone or are giving it away.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(signOut).toHaveBeenCalledWith({ deleteMessages: false });
  });

  it("deletes them when the choice is on", async () => {
    await show("lock");
    await fireEvent(screen.getByTestId("sign-out-delete-messages"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(signOut).toHaveBeenCalledWith({ deleteMessages: true });
  });

  it("on a phone with no passcode, says they are deleted, with no choice", async () => {
    await show("delete");
    expect(screen.getByText(DELETES)).toBeTruthy();
    expect(screen.queryByText(LOCKS)).toBeNull();
    expect(screen.queryByText(CHOICE)).toBeNull();
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(signOut).toHaveBeenCalledWith({ deleteMessages: true });
  });

  it("says nothing about messages when the phone holds none", async () => {
    await show("none");
    expect(screen.queryByText(LOCKS)).toBeNull();
    expect(screen.queryByText(DELETES)).toBeNull();
    expect(screen.queryByText(CHOICE)).toBeNull();
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(signOut).toHaveBeenCalledWith({ deleteMessages: false });
  });

  it.each<SignOutChoice>(["lock", "delete"])("Cancel signs nobody out (%s)", async (choice) => {
    await show(choice);
    await fireEvent.press(screen.getByTestId("sign-out-cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it.each<[string, SignOutChoice, SignOutChoice, string, boolean]>([
    ["removed", "lock", "delete", DELETES, true],
    ["set", "delete", "lock", LOCKS, false],
  ])("shows the other sentence and waits for another tap when the passcode was %s meanwhile", async (_, before, after, line, deletes) => {
    await show(before);
    signOutChoice.mockResolvedValue(after);
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(screen.getByText(line)).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(signOut).toHaveBeenCalledWith({ deleteMessages: deletes });
  });

  it("signs nobody out when the check at the tap fails, and reads again", async () => {
    await show("lock");
    signOutChoice.mockRejectedValueOnce(new Error("disk"));
    signOutChoice.mockResolvedValue("delete");
    await fireEvent.press(screen.getByTestId("sign-out-confirm"));
    expect(signOut).not.toHaveBeenCalled();
    expect(await screen.findByText(DELETES)).toBeTruthy();
  });

  it("offers no sign-out while it can't say what would happen to the messages, and reads again on request", async () => {
    signOutChoice.mockRejectedValueOnce(new Error("disk"));
    signOutChoice.mockResolvedValue("lock");
    await render(<SignOut userId="me" onCancel={onCancel} onBusy={onBusy} />);
    await fireEvent.press(await screen.findByText("Try again"));
    expect(await screen.findByText(LOCKS)).toBeTruthy();
  });
});
