import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, Text, type AlertButton } from "react-native";

import type { Passkey } from "@/auth/passkeys";
import { ReadError } from "@/data/backend";
import type { Viewer } from "@/data/types";
import { backend, session } from "@/services";
import { pageMemory } from "@/shared/pageMemory";

import SignIn from "../../app/sign-in";
import UpdatePassword from "../../app/update-password";
import Settings from "../../app/(member)/profile/settings";

import { ARRIVING_MS } from "@/screens/messages/backup/Page";
import { forgetLockAnswer } from "@/screens/messages/lock/lockState";

import { passkeyIcon, passkeyWords } from "./passkeyCopy";
import { PasskeyList } from "./PasskeyList";
import { PasskeyOffer } from "./PasskeyOffer";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));
jest.mock("expo-router", () => {
  const { Text: Words } = jest.requireActual("react-native");
  const { useEffect } = jest.requireActual("react");
  return {
    Redirect: ({ href }: { href: string }) => <Words>{`to ${href}`}</Words>,
    Link: ({ children }: { children: unknown }) => children,
    Stack: { Screen: () => null },
    useRouter: () => ({ push: mockPush }),
    useFocusEffect: (run: () => void) => useEffect(run, [run]),
  };
});
const mockPush = jest.fn();
jest.mock("@/services", () => ({
  account: { signInEmail: jest.fn(async () => "maya@example.test"), changePassword: jest.fn(async () => ({ ok: true })) },
  backend: {
    passkeys: { ready: jest.fn(), state: jest.fn(), claimOffer: jest.fn(), add: jest.fn(), delete: jest.fn(), signIn: jest.fn() },
    backupOnHere: jest.fn(),
    unlockMessages: jest.fn(),
    backupKey: jest.fn(),
    keySeen: jest.fn(async () => undefined),
  },
  session: { signIn: jest.fn(), signInWithPasskey: jest.fn(), takePasswordSignIn: jest.fn(), updatePassword: jest.fn(), finishRecovery: jest.fn() },
}));
let mockRole = "member";
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "u1", role: mockRole }) }));
jest.mock("@/screens/messages/messagesState", () => ({ useMessagesEnabled: () => false }));
jest.mock("@/screens/account/shareDataFile", () => ({ shareDataFile: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));

const passkeys = jest.mocked(backend.passkeys);
const viewer = { userId: "u1", role: "member", setupCompleted: true, timeZone: "America/New_York" } as Viewer;
const PASSKEY: Passkey = { id: "p1", name: "Apple Passwords", createdAt: "2027-01-02T15:00:00Z", lastUsedAt: "2027-01-03T15:00:00Z", opensBackup: false };
const OPENS = "This passkey also opens your Messages backup. Get a key in the phone app first, or keep the passkey in your password app.";

const has = (...found: Passkey[]) => passkeys.state.mockResolvedValue({ passkeys: found, deletedOpensBackup: false, offerDue: false });
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
const alerted = () => jest.mocked(Alert.alert).mock.lastCall as unknown as [string, string, AlertButton[]];
const answer = (text: string) => act(async () => alerted()[2].find((b) => b.text === text)?.onPress?.());

beforeEach(() => {
  jest.clearAllMocks();
  mockRole = "member";
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  passkeys.ready.mockResolvedValue({ on: true, can: true });
  passkeys.claimOffer.mockResolvedValue(true);
  passkeys.add.mockResolvedValue({ ok: true, opensBackup: null });
  passkeys.delete.mockResolvedValue(true);
  jest.mocked(backend.backupOnHere).mockResolvedValue(false);
  forgetLockAnswer();
  jest.mocked(backend.unlockMessages).mockResolvedValue("open");
  jest.mocked(session.takePasswordSignIn).mockReturnValue(true);
  jest.mocked(session.updatePassword).mockResolvedValue({ ok: true });
  has();
});

describe("the sign-in page", () => {
  it("offers Face ID, and says how to sign in without a passkey", async () => {
    await render(<SignIn />);
    expect(await screen.findByText("Sign in with a passkey")).toBeTruthy();
    expect(screen.getByText("No passkey? Sign in with your email and password.")).toBeTruthy();
  });

  it.each([{ on: false, can: true }, { on: true, can: false }])("shows nothing of it when %j, and the password still works", async (ready) => {
    passkeys.ready.mockResolvedValue(ready);
    jest.mocked(session.signIn).mockResolvedValue({ ok: true });
    await render(<SignIn />);
    await act(async () => undefined);
    expect(screen.queryByText(/Face ID|passkey/i)).toBeNull();
    await fireEvent.changeText(screen.getByTestId("sign-in-email"), "maya@example.test");
    await fireEvent.changeText(screen.getByTestId("sign-in-password"), "right");
    await fireEvent.press(screen.getByTestId("sign-in-submit"));
    expect(session.signIn).toHaveBeenCalledWith("maya@example.test", "right");
  });

  it("stays as it was after a cancel", async () => {
    jest.mocked(session.signInWithPasskey).mockResolvedValue({ ok: false, message: null });
    await render(<SignIn />);
    await fireEvent.changeText(screen.getByTestId("sign-in-email"), "maya@example.test");
    await press("Sign in with a passkey");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("sign-in-email").props.value).toBe("maya@example.test");
  });

  it("says what went wrong otherwise", async () => {
    jest.mocked(session.signInWithPasskey).mockResolvedValue({ ok: false, message: "That passkey no longer signs you in." });
    await render(<SignIn />);
    await press("Sign in with a passkey");
    expect(await screen.findByText("That passkey no longer signs you in.")).toBeTruthy();
  });
});

describe("the offer after a password sign-in", () => {
  const open = (who: Viewer = viewer) =>
    render(
      <PasskeyOffer viewer={who}>
        <Text>Home</Text>
      </PasskeyOffer>,
    );

  it("waits for the prompt that opens locked messages, and shows nothing else beside it", async () => {
    let answer = (_state: "open" | "locked") => undefined as void;
    jest.mocked(backend.unlockMessages).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    await act(async () => undefined);
    expect(backend.unlockMessages).toHaveBeenCalledWith(viewer, false);
    expect(passkeys.claimOffer).not.toHaveBeenCalled();
    expect(screen.queryByTestId("passkey-offer")).toBeNull();
    expect(screen.queryByText("Home")).toBeNull();
    await act(async () => answer("open"));
    expect(await screen.findByTestId("passkey-offer")).toBeTruthy();
    expect(screen.queryByText("Home")).toBeNull();
  });

  it.each([
    ["a person waiting for approval", { ...viewer, role: "pending" } as Viewer, { on: true, can: true }],
    ["first-time setup", { ...viewer, setupCompleted: false } as Viewer, { on: true, can: true }],
    ["passkeys that are off", viewer, { on: false, can: true }],
  ])("leaves that prompt to the member area for %s", async (_, who, ready) => {
    passkeys.ready.mockResolvedValue(ready);
    await open(who);
    await act(async () => undefined);
    expect(backend.unlockMessages).not.toHaveBeenCalled();
  });

  it("comes before anything else, and Not now goes on", async () => {
    await open();
    expect(await screen.findByText("Sign in with a passkey next time.")).toBeTruthy();
    expect(screen.queryByText("Home")).toBeNull();
    await press("Not now");
    expect(screen.getByText("Home")).toBeTruthy();
    expect(passkeys.add).not.toHaveBeenCalled();
  });

  it("goes on once the passkey is added, stays after a cancel, and says why one was refused", async () => {
    passkeys.add.mockResolvedValueOnce({ ok: false, why: "cancelled" }).mockResolvedValueOnce({ ok: false, why: "failed" });
    await open();
    await press("Add a passkey");
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Add a passkey");
    expect(screen.getByText("Couldn't add a passkey. Try again.")).toBeTruthy();
    await press("Add a passkey");
    expect(screen.getByText("Home")).toBeTruthy();
  });

  it("says so, and offers a key, when the new passkey doesn't open the backup", async () => {
    passkeys.add.mockResolvedValueOnce({ ok: true, opensBackup: false });
    await open();
    await press("Add a passkey");
    expect(await screen.findByTestId("passkey-closed")).toBeTruthy();
    expect(screen.queryByText("Home")).toBeNull();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50))));
    await press("Not now");
    expect(screen.getByText("Home")).toBeTruthy();
  });

  it("isn't made, or used up, without a password sign-in, with passkeys off, or on a phone that can't use one", async () => {
    jest.mocked(session.takePasswordSignIn).mockReturnValueOnce(false);
    const first = await open();
    expect(screen.getByText("Home")).toBeTruthy();
    await first.unmount();
    for (const ready of [{ on: false, can: true }, { on: true, can: false }]) {
      passkeys.ready.mockResolvedValueOnce(ready);
      const shown = await open();
      expect(await screen.findByText("Home")).toBeTruthy();
      await shown.unmount();
    }
    expect(passkeys.claimOffer).not.toHaveBeenCalled();
  });

  it("isn't shown when it was used up elsewhere", async () => {
    passkeys.claimOffer.mockResolvedValue(false);
    await open();
    expect(await screen.findByText("Home")).toBeTruthy();
  });
});

describe("the Passkeys page", () => {
  it("lists them with their dates, and adds one", async () => {
    has(PASSKEY, { ...PASSKEY, id: "p2", name: null, lastUsedAt: null });
    await render(<PasskeyList viewer={viewer} />);
    expect(await screen.findByText("Apple Passwords")).toBeTruthy();
    expect(screen.getByText("Passkey")).toBeTruthy();
    expect(screen.getAllByText("Added January 2, 2027")).toHaveLength(2);
    expect(screen.getAllByText(/Last used/)).toHaveLength(1);
    await press("Add a passkey");
    expect(await screen.findByText("Passkey added.")).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    // On opening, again before adding, and after.
    expect(passkeys.state).toHaveBeenCalledTimes(3);
  });

  it("lists and deletes, with no way to add, on a phone that can't use one", async () => {
    passkeys.ready.mockResolvedValue({ on: true, can: false });
    has(PASSKEY);
    await render(<PasskeyList viewer={viewer} />);
    await press(/^Delete Apple Passwords/);
    expect(screen.queryByRole("button", { name: "Add a passkey" })).toBeNull();
    await answer("Delete passkey");
    expect(passkeys.delete).toHaveBeenCalledWith(["p1"]);
    expect(await screen.findByText("Passkey deleted.")).toBeTruthy();
  });

  it("warns before deleting only when it opens the backup", async () => {
    has(PASSKEY, { ...PASSKEY, id: "p2", name: "Proton Pass", opensBackup: true });
    await render(<PasskeyList viewer={viewer} />);
    await press(/^Delete Apple Passwords/);
    expect(alerted().slice(0, 2)).toEqual(["Delete this passkey?", "It stops signing you in right away. You can still sign in with your password."]);
    await press(/^Delete Proton Pass/);
    expect(alerted()[1]).toContain(OPENS);
    expect(passkeys.delete).not.toHaveBeenCalled();
    passkeys.delete.mockResolvedValue(false);
    await answer("Delete passkey");
    expect(await screen.findByText("Couldn't delete the passkey. Try again.")).toBeTruthy();
  });

  it("warns before adding while a deleted passkey opens a backup that isn't on here", async () => {
    passkeys.state.mockResolvedValue({ passkeys: [], deletedOpensBackup: true, offerDue: true });
    const shown = await render(<PasskeyList viewer={viewer} />);
    await press("Add a passkey");
    expect(alerted()[0]).toBe("Restore your messages first?");
    expect(alerted()[2].map((b) => b.text)).toEqual(["Cancel", "Add a passkey"]);
    expect(passkeys.add).not.toHaveBeenCalled();
    await answer("Add a passkey");
    expect(passkeys.add).toHaveBeenCalledTimes(1);
    await shown.unmount();

    jest.mocked(Alert.alert).mockClear();
    jest.mocked(backend.backupOnHere).mockResolvedValue(true);
    await render(<PasskeyList viewer={viewer} />);
    await press("Add a passkey");
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(passkeys.add).toHaveBeenCalledTimes(2);
  });

  it("warns from what the server says when Add is pressed, not from an older list", async () => {
    has({ ...PASSKEY, opensBackup: true });
    await render(<PasskeyList viewer={viewer} />);
    await press(/^Delete Apple Passwords/);
    passkeys.state.mockRejectedValue(new Error("offline"));
    await answer("Delete passkey");
    // Gone from the list even though it couldn't be read again.
    expect(await screen.findByText("You have no passkeys.")).toBeTruthy();
    await press("Add a passkey");
    expect(await screen.findByText("Couldn't add a passkey. Try again.")).toBeTruthy();
    expect(passkeys.add).not.toHaveBeenCalled();
    passkeys.state.mockResolvedValue({ passkeys: [], deletedOpensBackup: true, offerDue: false });
    await press("Add a passkey");
    expect(alerted()[0]).toBe("Restore your messages first?");
    expect(passkeys.add).not.toHaveBeenCalled();
  });

  it("reads the list again after a failed add, and asks an old iPhone for no other try", async () => {
    await render(<PasskeyList viewer={viewer} />);
    await screen.findByText("You have no passkeys.");
    passkeys.add.mockImplementationOnce(async () => {
      has(PASSKEY);
      return { ok: false, why: "failed" };
    });
    await press("Add a passkey");
    expect(await screen.findByText("Apple Passwords")).toBeTruthy();
    expect(screen.getByText("Couldn't add a passkey. Try again.")).toBeTruthy();
    passkeys.add.mockResolvedValueOnce({ ok: false, why: "too_old" });
    await press("Add a passkey");
    expect(await screen.findByText("This iPhone needs iOS 17.4 or later to add another passkey.")).toBeTruthy();
  });

  it("offers a key when the new passkey doesn't open the backup", async () => {
    passkeys.add.mockResolvedValue({ ok: true, opensBackup: false });
    jest.mocked(backend.backupKey).mockResolvedValue({ ok: true, key: "ABCDEFGHJKMNPQRSTVWXYZ23", stored: true });
    await render(<PasskeyList viewer={viewer} />);
    await press("Add a passkey");
    expect(
      await screen.findByText("You can sign in with this passkey, but it doesn't open your Messages backup. Get a key to keep, so you can still restore your messages."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    // The page takes no taps for its first moment.
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50))));
    await press("Get a key to keep");
    expect(await screen.findByText("Your Messages key")).toBeTruthy();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50))));
    await press("Done");
    expect(backend.keySeen).toHaveBeenCalledWith(viewer, "ABCDEFGHJKMNPQRSTVWXYZ23");
    expect(await screen.findByText("You have no passkeys.")).toBeTruthy();
  });

  it.each([
    ["the connection drops", null],
    ["passkeys are switched off", false],
  ])("keeps saying the new passkey doesn't open the backup when %s right after", async (_what, on) => {
    passkeys.add.mockImplementationOnce(async () => {
      passkeys.ready.mockResolvedValue({ on, can: true });
      return { ok: true, opensBackup: false };
    });
    await render(<PasskeyList viewer={viewer} />);
    await press("Add a passkey");
    await act(async () => undefined);
    expect(passkeys.ready).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("passkey-closed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get a key to keep" })).toBeTruthy();
  });

  it("keeps the list, or says it couldn't load, when the phone can't tell whether passkeys are on", async () => {
    has(PASSKEY);
    const shown = await render(<PasskeyList viewer={viewer} />);
    await screen.findByText("Apple Passwords");
    passkeys.ready.mockResolvedValue({ on: null, can: true });
    await press(/^Delete Apple Passwords/);
    await answer("Delete passkey");
    expect(await screen.findByText("Passkey deleted.")).toBeTruthy();
    expect(screen.getByText("You have no passkeys.")).toBeTruthy();
    await shown.unmount();

    const again = await render(<PasskeyList viewer={viewer} />);
    expect(screen.getByText("You have no passkeys.")).toBeTruthy();
    expect(screen.queryByText("Couldn’t load your passkeys.")).toBeNull();
    await again.unmount();

    pageMemory.clear();
    await render(<PasskeyList viewer={viewer} />);
    expect(await screen.findByText("Couldn’t load your passkeys.")).toBeTruthy();
    passkeys.ready.mockResolvedValue({ on: true, can: true });
    await press("Try again");
    expect(await screen.findByText("Apple Passwords")).toBeTruthy();
  });

  it("takes the kept list away when the server refuses it", async () => {
    has(PASSKEY);
    const shown = await render(<PasskeyList viewer={viewer} />);
    await screen.findByText("Apple Passwords");
    await shown.unmount();

    passkeys.state.mockRejectedValue(new ReadError("ref", { code: "42501" }));
    await render(<PasskeyList viewer={viewer} />);
    expect(await screen.findByText("Couldn’t load your passkeys.")).toBeTruthy();
    expect(screen.queryByText("Apple Passwords")).toBeNull();
  });

  it("still lists and deletes while messages are locked here, warns before adding, and opens them before showing a key", async () => {
    jest.mocked(backend.backupOnHere).mockResolvedValue("locked");
    passkeys.state.mockResolvedValue({ passkeys: [PASSKEY], deletedOpensBackup: true, offerDue: false });
    passkeys.add.mockResolvedValue({ ok: true, opensBackup: false });
    jest.mocked(backend.unlockMessages).mockResolvedValue("locked");
    await render(<PasskeyList viewer={viewer} />);
    await screen.findByText("Apple Passwords");
    await press(/^Delete Apple Passwords/);
    await answer("Delete passkey");
    expect(passkeys.delete).toHaveBeenCalledWith(["p1"]);
    expect(backend.unlockMessages).not.toHaveBeenCalled();

    await press("Add a passkey");
    expect(alerted()[0]).toBe("Restore your messages first?");
    await answer("Add a passkey");
    await screen.findByTestId("passkey-closed");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50))));
    await press("Get a key to keep");
    expect(backend.unlockMessages).toHaveBeenCalledWith(viewer, true);
    expect(await screen.findByText("Your messages are locked on this phone.")).toBeTruthy();
    expect(backend.backupKey).not.toHaveBeenCalled();
  });

  it("offers no Add when the list or the backup here can't be read, and goes back to Settings when passkeys are off", async () => {
    jest.mocked(backend.backupOnHere).mockRejectedValue(new Error("locked"));
    const shown = await render(<PasskeyList viewer={viewer} />);
    expect(await screen.findByText("Couldn’t load your passkeys.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a passkey" })).toBeNull();
    await shown.unmount();
    passkeys.ready.mockResolvedValue({ on: false, can: true });
    await render(<PasskeyList viewer={viewer} />);
    expect(await screen.findByText("to /profile/settings")).toBeTruthy();
  });
});

describe("after a password change or reset", () => {
  async function changeInSettings() {
    await render(<Settings />);
    await press("Change password");
    await press("Save password");
  }
  async function reset() {
    await render(<UpdatePassword />);
    await press("Save password");
  }

  it.each([
    ["Settings", changeInSettings, 0],
    ["the reset page", reset, 1],
  ])("%s offers to delete the passkeys, and warns when one opens the backup", async (_where, change, left) => {
    has(PASSKEY, { ...PASSKEY, id: "p2", opensBackup: true });
    await change();
    expect(await screen.findByText("Delete your passkeys too?")).toBeTruthy();
    expect(screen.getByText("If someone else got into your account, they may have added a passkey.")).toBeTruthy();
    expect(screen.getByText(OPENS)).toBeTruthy();
    expect(session.finishRecovery).not.toHaveBeenCalled();
    passkeys.delete.mockResolvedValueOnce(false);
    await press("Delete passkeys");
    expect(screen.getByText("Couldn't delete your passkeys. Try again.")).toBeTruthy();
    await press("Delete passkeys");
    expect(passkeys.delete).toHaveBeenLastCalledWith(["p1", "p2"]);
    expect(session.finishRecovery).toHaveBeenCalledTimes(left);
    // The reset page closes with the session's own move, which this test stands in for.
    expect(screen.queryAllByText("Delete your passkeys too?")).toHaveLength(left);
  });

  it("leaves the reset page once answered, or at once when there is nothing to ask", async () => {
    has(PASSKEY);
    const asked = await render(<UpdatePassword />);
    await press("Save password");
    expect(await screen.findByText("Delete your passkeys too?")).toBeTruthy();
    expect(screen.queryByText(OPENS)).toBeNull();
    await press("Keep them");
    expect(session.finishRecovery).toHaveBeenCalledTimes(1);
    expect(passkeys.delete).not.toHaveBeenCalled();
    await asked.unmount();

    for (const nothing of [
      () => has(),
      () => {
        passkeys.ready.mockResolvedValue({ on: false, can: true });
        passkeys.state.mockRejectedValue(new Error("unread"));
      },
    ]) {
      jest.mocked(session.finishRecovery).mockClear();
      nothing();
      const shown = await render(<UpdatePassword />);
      await press("Save password");
      expect(session.finishRecovery).toHaveBeenCalledTimes(1);
      await shown.unmount();
    }
  });

  it.each([
    ["the list", () => passkeys.state.mockRejectedValue(new Error("unread"))],
    ["whether passkeys are on", () => (has(PASSKEY), passkeys.ready.mockResolvedValue({ on: null, can: true }))],
  ])("says so when %s couldn't be read, tries again, and lets the person go on", async (_what, unread) => {
    unread();
    await reset();
    expect(await screen.findByText("Couldn't check your passkeys")).toBeTruthy();
    expect(screen.getByText(/check later in Settings, under Passkeys\.$/)).toBeTruthy();
    expect(session.finishRecovery).not.toHaveBeenCalled();
    await press("Try again");
    expect(screen.getByText("Couldn't check your passkeys")).toBeTruthy();
    await press("Not now");
    expect(session.finishRecovery).toHaveBeenCalledTimes(1);
    passkeys.ready.mockResolvedValue({ on: true, can: true });
    has(PASSKEY);
    await press("Try again");
    expect(screen.getByText("Delete your passkeys too?")).toBeTruthy();
  });
});

describe("Settings", () => {
  it.each(["member", "pending"])("opens Passkeys while they are on, for a %s", async (role) => {
    mockRole = role;
    await render(<Settings />);
    await press("Passkeys");
    expect(mockPush).toHaveBeenCalledWith("/profile/passkeys");
  });

  it("shows nothing of them while they are off", async () => {
    passkeys.ready.mockResolvedValue({ on: false, can: true });
    await render(<Settings />);
    expect(await screen.findByText("Change password")).toBeTruthy();
    expect(screen.queryByText("Passkeys")).toBeNull();
  });
});

describe("the words for signing in", () => {
  it.each([
    ["face", "Sign in with Face ID", "faceId"],
    ["touch", "Sign in with Touch ID", "touchId"],
    [null, "Sign in with a passkey", "passkey"],
  ] as const)("for %s are %s, beside its icon", (biometry, words, icon) => {
    expect(passkeyIcon(biometry)).toBe(icon);
    expect(passkeyWords(biometry)).toMatchObject({ signIn: words, offer: `${words} next time.` });
  });
});

it("shows the sign-in settings as rows, and says which one is open", async () => {
  await render(<Settings />);
  const password = await screen.findByTestId("change-password");
  expect(password.props.accessibilityState).toMatchObject({ expanded: false });
  await fireEvent.press(password);
  expect(screen.getByTestId("change-password").props.accessibilityState).toMatchObject({ expanded: true });
  expect(screen.getByTestId("open-passkeys").props.accessibilityState?.expanded).toBeUndefined();
});
