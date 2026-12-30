import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState, Text, type AppStateStatus } from "react-native";

import type { MessagesNotice as Notice, MessagesNotices } from "@/data/messages/types";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { RestoreMessagesCard } from "@/screens/home/RestoreMessagesCard";
import { backend } from "@/services";

import { WhenUnlocked } from "./LockedMessages";
import { forgetLockAnswer, messagesLock, restoreAsked } from "./lockState";
import { MessagesNotice, PasscodeWarning, useMessagesNotices } from "./MessagesNotices";
import { useUnlockAtSignIn } from "./useMessagesLock";

const mockNavigate = jest.fn();
/** Runs what a screen does each time it comes back into view. */
const mockOnFocus = new Set<() => void>();

jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ navigate: mockNavigate }),
  useFocusEffect: (run: () => void | (() => void)) => {
    jest.requireActual("react").useEffect(() => {
      let stop = run();
      const again = () => {
        stop?.();
        stop = run();
      };
      mockOnFocus.add(again);
      return () => {
        mockOnFocus.delete(again);
        stop?.();
      };
    }, [run]);
  },
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null }));
jest.mock("@/services", () => ({
  backend: {
    unlockMessages: jest.fn(),
    messagesNotices: jest.fn(),
    noticeShown: jest.fn(async () => {}),
    dismissPasscodeWarning: jest.fn(async () => {}),
    offerRestoreOnHome: jest.fn(),
    dismissRestoreOnHome: jest.fn(async () => {}),
  },
}));

const viewer = { userId: "me", timeZone: "America/Chicago" } as Viewer;
const other = { userId: "someone", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const WARNING = "Set a passcode on this phone, or your messages may be deleted from it if you're signed out.";

const unlock = jest.mocked(backend.unlockMessages);
const notices = jest.mocked(backend.messagesNotices);
const offer = jest.mocked(backend.offerRestoreOnHome);

let changes: ((state: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, "addEventListener").mockImplementation((_, run) => {
  changes.push(run as (state: AppStateStatus) => void);
  return { remove: () => (changes = changes.filter((c) => c !== run)) } as unknown as ReturnType<typeof AppState.addEventListener>;
});
const comeBack = () => act(async () => changes.forEach((run) => run("active")));
const refocus = () => act(async () => [...mockOnFocus].forEach((run) => run()));

beforeEach(() => {
  jest.clearAllMocks();
  forgetLockAnswer();
  unlock.mockResolvedValue("open");
  notices.mockResolvedValue({ notice: null, warning: "none" });
  offer.mockResolvedValue(false);
});

describe("a screen that shows messages", () => {
  const page = (who = viewer) => (
    <WhenUnlocked viewer={who}>
      <Text>the messages</Text>
    </WhenUnlocked>
  );

  it("says they are locked after a canceled prompt, and Try again brings them back", async () => {
    unlock.mockResolvedValueOnce("locked");
    await render(page());
    expect(await screen.findByText("Your messages are locked on this phone.")).toBeTruthy();
    expect(screen.queryByText("the messages")).toBeNull();
    expect(unlock).toHaveBeenLastCalledWith(viewer, false);
    await fireEvent.press(screen.getByText("Try again"));
    expect(unlock).toHaveBeenLastCalledWith(viewer, true);
    expect(await screen.findByText("the messages")).toBeTruthy();
  });

  it("stays locked when the lock can't be read", async () => {
    unlock.mockRejectedValue(new Error("module"));
    await render(page());
    expect(await screen.findByText("Your messages are locked on this phone.")).toBeTruthy();
  });

  it("shares one prompt with the sign-in", async () => {
    let answer: (state: "open" | "locked") => void = () => {};
    unlock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    function SignedIn() {
      useUnlockAtSignIn(viewer, true);
      return page();
    }
    await render(<SignedIn />);
    expect(unlock).toHaveBeenCalledTimes(1);
    await act(async () => answer("open"));
    expect(screen.getByText("the messages")).toBeTruthy();
  });

  it("never takes one person's answer for another's", async () => {
    messagesLock.set({ viewerId: "me", state: "open" });
    unlock.mockResolvedValue("locked");
    await render(page(other));
    expect(screen.queryByText("the messages")).toBeNull();
    expect(await screen.findByText("Your messages are locked on this phone.")).toBeTruthy();
  });
});

describe("the prompt at sign-in", () => {
  function App({ who, ready }: { who: Viewer | null; ready: boolean }) {
    useUnlockAtSignIn(who, ready);
    return null;
  }

  it("waits until the person is through setup, and is asked again when the app comes back", async () => {
    const shown = await render(<App who={viewer} ready={false} />);
    expect(unlock).not.toHaveBeenCalled();
    await shown.rerender(<App who={viewer} ready />);
    expect(unlock).toHaveBeenCalledTimes(1);
    await comeBack();
    expect(unlock).toHaveBeenCalledTimes(2);
    expect(unlock).toHaveBeenLastCalledWith(viewer, false);
  });
});

describe("what Messages says about this phone", () => {
  function Told() {
    const { notices: shown, dismiss } = useMessagesNotices(viewer);
    return (
      <>
        <MessagesNotice notice={shown.notice} />
        <PasscodeWarning warning={shown.warning} onDismiss={dismiss} />
      </>
    );
  }
  const says = (next: Partial<MessagesNotices>) => notices.mockResolvedValue({ notice: null, warning: "none", ...next });

  it.each<[Notice, string]>([
    ["noPasscode", "Your messages were deleted from this phone because you were signed out and it had no passcode."],
    ["passcodeRemoved", "Your older messages can't be opened on this phone because its passcode was removed."],
    ["expired", "Your older messages were deleted from this phone after 90 days."],
  ])("says once why older messages are gone (%s)", async (notice, line) => {
    notices.mockResolvedValueOnce({ notice, warning: "none" });
    await render(<Told />);
    expect(await screen.findByText(line)).toBeTruthy();
    expect(backend.noticeShown).toHaveBeenCalledWith(viewer);
    // Still there after a glance at another app, gone at the next visit.
    await comeBack();
    expect(screen.getByText(line)).toBeTruthy();
    await refocus();
    expect(screen.queryByText(line)).toBeNull();
    expect(backend.noticeShown).toHaveBeenCalledTimes(1);
  });

  it("points to backup in the early warning only while backup is off", async () => {
    says({ warning: "backupOn" });
    const first = await render(<Told />);
    expect(await screen.findByText(WARNING)).toBeTruthy();
    await first.unmount();
    says({ warning: "backupOff" });
    await render(<Told />);
    expect(await screen.findByText(`${WARNING} You can also turn on Messages backup in Settings.`)).toBeTruthy();
  });

  it("takes the warning away on Dismiss", async () => {
    says({ warning: "backupOn" });
    await render(<Told />);
    await screen.findByText(WARNING);
    says({});
    await fireEvent.press(screen.getByText("Dismiss"));
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(backend.dismissPasscodeWarning).toHaveBeenCalledWith(viewer);
    await refocus();
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("keeps the warning away when a read from before Dismiss lands after it", async () => {
    says({ warning: "backupOn" });
    await render(<Told />);
    await screen.findByText(WARNING);
    let land: (next: MessagesNotices) => void = () => {};
    notices.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await comeBack();
    await fireEvent.press(screen.getByText("Dismiss"));
    await act(async () => land({ notice: null, warning: "backupOn" }));
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("takes the warning away by itself once a passcode is set in the phone's Settings", async () => {
    says({ warning: "backupOn" });
    await render(<Told />);
    await screen.findByText(WARNING);
    says({});
    await comeBack();
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(backend.dismissPasscodeWarning).not.toHaveBeenCalled();
  });

  it("shows nothing on a phone with a passcode", async () => {
    await render(<Told />);
    await act(async () => {});
    expect(screen.queryByText(/passcode/)).toBeNull();
  });
});

describe("Restore my messages on Home", () => {
  const card = () => (
    <GroupContext.Provider value={{ viewer, group }}>
      <RestoreMessagesCard />
    </GroupContext.Provider>
  );

  it("opens Messages with the restore started", async () => {
    messagesLock.set({ viewerId: "me", state: "open" });
    offer.mockResolvedValue(true);
    await render(card());
    await fireEvent.press(await screen.findByText("Restore my messages"));
    expect(restoreAsked.get()).toBe("me");
    expect(mockNavigate).toHaveBeenCalledWith("/g/g1/messages");
  });

  it("goes away on Not now", async () => {
    messagesLock.set({ viewerId: "me", state: "open" });
    offer.mockResolvedValue(true);
    await render(card());
    await fireEvent.press(await screen.findByText("Not now"));
    expect(screen.queryByText("Restore my messages")).toBeNull();
    expect(backend.dismissRestoreOnHome).toHaveBeenCalledWith(viewer);
  });

  it("isn't offered while the messages here are only locked, nor when the backup can't be checked", async () => {
    messagesLock.set({ viewerId: "me", state: "locked" });
    offer.mockRejectedValue(new Error("offline"));
    await render(card());
    expect(offer).not.toHaveBeenCalled();
    await act(async () => messagesLock.set({ viewerId: "me", state: "open" }));
    expect(offer).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Restore my messages")).toBeNull();
  });
});
