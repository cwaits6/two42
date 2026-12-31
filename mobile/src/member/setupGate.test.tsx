import { act, fireEvent, screen } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Pressable, Text } from "react-native";

import MemberLayout from "@/app/(member)/_layout";
import Landing from "@/app/(member)/index";
import Pending from "@/app/(member)/pending";
import SetupLayout from "@/app/(member)/setup/_layout";
import type { GroupMembership, OwnProfile, Viewer } from "@/data/types";
import { syncRegistration } from "@/push/notifications";
import { useSetup } from "@/screens/setup/SetupContext";
import { forgetLockAnswer } from "@/screens/messages/lock/lockState";
import { backend, session, signInId } from "@/services";
import { openWeb } from "@/shared/openWeb";

import { useMember } from "./MemberContext";

jest.mock("expo-notifications", () => ({
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }),
}));
jest.mock("@/push/notifications", () => ({
  syncRegistration: jest.fn(async () => "off"),
  shouldExplain: jest.fn(async () => false),
}));
jest.mock("@/shared/openWeb", () => ({ HELP_URL: "https://docs.two42.io", openWeb: jest.fn() }));
jest.mock("@/auth/signOutHere", () => ({ signOutHere: jest.fn() }));
jest.mock("@/services", () => {
  const { createStore } = jest.requireActual("@/shared/store");
  return {
    session: Object.assign(createStore({ status: "signedIn", userId: "u1", recovering: false }), { takePasswordSignIn: jest.fn(() => false) }),
    backend: {
      ...jest.requireActual("@/screens/messages/lock/testOpenLock").openLock(),
      restoreAfterSignIn: jest.fn(async () => undefined),
      passkeys: { ready: jest.fn(async () => ({ on: true, can: true })), claimOffer: jest.fn(async () => true), forgetSignIn: jest.fn() },
      viewer: jest.fn(),
      memberships: jest.fn(),
      ownProfile: jest.fn(),
      ownProfileRecords: jest.fn(),
      ownHousehold: jest.fn(),
      auth: { getUser: jest.fn() },
    },
    pushDevices: null,
    signInId: createStore(null),
    activeGroup: { resolve: jest.fn(async (ids: string[]) => ids[0] ?? null), select: jest.fn(), get: jest.fn(() => null) },
  };
});

const mocked = jest.mocked(backend);
const unlock = jest.spyOn(backend, "unlockMessages");

const viewer = (role: Viewer["role"], setupCompleted: boolean): Viewer => ({
  userId: "u1",
  orgId: "o1",
  role,
  setupCompleted,
  firstName: "Riley",
  preferredName: null,
  lastName: "Sampleton",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
});
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

/** Stands in for the setup steps under the real setup layout: Finish setup ends in a reread of the member. */
function SetupStub() {
  const { reload } = useMember();
  const { email, household } = useSetup();
  return (
    <Pressable onPress={reload}>
      <Text>Setup screens</Text>
      <Text>{`${email}, ${household?.name ?? "no household"}`}</Text>
    </Pressable>
  );
}

const page = (name: string) =>
  function Page() {
    return <Text>{name}</Text>;
  };

const open = (initialUrl: string) =>
  renderRouter(
    {
      "(member)/_layout": MemberLayout,
      "(member)/index": Landing,
      "(member)/setup/_layout": SetupLayout,
      "(member)/setup/index": SetupStub,
      "(member)/setup/gender": page("Gender step"),
      "(member)/setup/contact": page("Contact step"),
      "(member)/setup/household": page("Household step"),
      "(member)/setup/work": page("Work step"),
      "(member)/setup/add-person": page("Add person"),
      "(member)/g/[groupId]": page("Group tabs"),
      "(member)/pending": Pending,
      "(member)/pending-profile": page("Pending profile"),
      "(member)/no-group": page("No group"),
      "(member)/switch-group": page("Switch group"),
      "(member)/notifications-intro": page("Notifications intro"),
    },
    { initialUrl },
  );

beforeEach(() => {
  jest.clearAllMocks();
  forgetLockAnswer();
  signInId.set(null);
  mocked.memberships.mockResolvedValue([group]);
  mocked.ownProfile.mockResolvedValue({
    profile: { id: "u1", first_name: "Riley", last_name: "Sampleton", family_id: "h1", avatar_url: null } as OwnProfile,
    email: "profile@example.test",
  });
  mocked.ownProfileRecords.mockResolvedValue({ settings: {}, values: {}, noticeDue: false });
  mocked.ownHousehold.mockResolvedValue({ family_name: "Sampleton Family" } as Awaited<ReturnType<typeof backend.ownHousehold>>);
  jest.mocked(backend.auth.getUser).mockResolvedValue({
    data: { user: { id: "u1", email: "riley.sampleton@example.test" } },
    error: null,
  });
});

describe("first-time setup comes before everything else", () => {
  it("takes a member who hasn't finished setup to it, not Home", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", false));
    await open("/");
    expect(await screen.findByText("Setup screens")).toBeTruthy();
    expect(screen.queryByText("Group tabs")).toBeNull();
    // The sign-in address, and the household a member who left part-way is already in.
    expect(screen.getByText("riley.sampleton@example.test, Sampleton Family")).toBeTruthy();
  });

  it("offers Try again and Sign out when the profile can't be read", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", false));
    mocked.ownProfile.mockResolvedValue(null);
    await open("/");
    expect(await screen.findByText("Couldn’t load your profile.")).toBeTruthy();
    expect(screen.getByText("Sign out")).toBeTruthy();
    expect(screen.queryByText("Group tabs")).toBeNull();
  });

  it("takes them to setup from a link into a group too", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", false));
    await open("/g/g1");
    expect(await screen.findByText("Setup screens")).toBeTruthy();
    expect(screen.queryByText("Group tabs")).toBeNull();
  });

  it("opens Home for a member who has finished, and keeps setup closed to them", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", true));
    await open("/setup");
    expect(await screen.findByText("Group tabs")).toBeTruthy();
    expect(screen.queryByText("Setup screens")).toBeNull();
  });

  it("lands on Home once the member read says setup is finished", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", false));
    await open("/");
    const setup = await screen.findByText("Setup screens");
    mocked.viewer.mockResolvedValue(viewer("member", true));
    await act(async () => {
      fireEvent.press(setup);
    });
    expect(await screen.findByText("Group tabs")).toBeTruthy();
    expect(screen.queryByText("Setup screens")).toBeNull();
  });
});

describe("after a sign-in", () => {
  it("offers a passkey before setup or Home, and tells two42 nothing until it is answered", async () => {
    jest.mocked(session.takePasswordSignIn).mockReturnValueOnce(true);
    mocked.viewer.mockResolvedValue(viewer("member", false));
    await open("/");
    expect(await screen.findByTestId("passkey-offer")).toBeTruthy();
    expect(screen.queryByText("Setup screens")).toBeNull();
    expect(syncRegistration).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Not now"));
    expect(await screen.findByText("Setup screens")).toBeTruthy();
  });

  it("opens locked messages first, then offers the passkey, then Home, one at a time", async () => {
    jest.mocked(session.takePasswordSignIn).mockReturnValueOnce(true);
    let answer = (_state: "open" | "locked") => undefined as void;
    unlock.mockClear();
    unlock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    mocked.viewer.mockResolvedValue(viewer("member", true));
    await open("/");
    await act(async () => undefined);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("passkey-offer")).toBeNull();
    expect(screen.queryByText("Group tabs")).toBeNull();
    await act(async () => answer("open"));
    expect(await screen.findByTestId("passkey-offer")).toBeTruthy();
    expect(screen.queryByText("Group tabs")).toBeNull();
    await fireEvent.press(screen.getByText("Not now"));
    expect(await screen.findByText("Group tabs")).toBeTruthy();
    expect(screen.queryByTestId("passkey-offer")).toBeNull();
    // Asked again as the member area opens, by itself both times: the phone shows one prompt for a sign-in.
    expect(unlock.mock.calls.every(([, tryAgain]) => tryAgain === false)).toBe(true);
  });

  it("tries what a passkey brought on the Messages backup, once", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", true));
    await open("/");
    await screen.findByText("Group tabs");
    expect(mocked.restoreAfterSignIn.mock.calls).toEqual([[viewer("member", true)]]);
    expect(screen.queryByTestId("passkey-offer")).toBeNull();
  });
});

describe("this phone's notification setting", () => {
  it("is told to two42 once the member is ready, and again on each return to the app", async () => {
    const listen = jest.spyOn(AppState, "addEventListener");
    mocked.viewer.mockResolvedValue(viewer("member", true));
    await open("/");
    await screen.findByText("Group tabs");
    expect(syncRegistration).toHaveBeenCalledTimes(1);
    const change = async (next: "active" | "background") =>
      act(async () => listen.mock.calls.filter(([type]) => type === "change").forEach(([, handler]) => handler(next)));
    await change("background");
    expect(syncRegistration).toHaveBeenCalledTimes(1);
    await change("active");
    expect(syncRegistration).toHaveBeenCalledTimes(2);
  });

  it("is told again under the new sign-in after a password change", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", true));
    signInId.set("s1");
    await open("/");
    await screen.findByText("Group tabs");
    expect(syncRegistration).toHaveBeenCalledTimes(1);
    await act(async () => signInId.set("s2"));
    expect(syncRegistration).toHaveBeenCalledTimes(2);
  });

  it("waits until first-time setup is finished", async () => {
    mocked.viewer.mockResolvedValue(viewer("member", false));
    await open("/");
    await screen.findByText("Setup screens");
    expect(syncRegistration).not.toHaveBeenCalled();
  });
});

describe("messages locked on this phone", () => {
  it("are opened as an approved member signs in, before any Messages screen", async () => {
    unlock.mockClear();
    mocked.viewer.mockResolvedValue(viewer("member", true));
    await open("/");
    await screen.findByText("Group tabs");
    expect(unlock.mock.calls).toEqual([[viewer("member", true), false]]);
  });

  it.each([
    ["for a person waiting for approval", viewer("pending", false), "My profile"],
    ["during first-time setup", viewer("member", false), "Setup screens"],
  ])("ask for nothing %s", async (_, who, text) => {
    mocked.viewer.mockResolvedValue(who);
    if (who.role === "pending") mocked.memberships.mockResolvedValue([]);
    await open("/");
    await screen.findByText(text);
    expect(unlock).not.toHaveBeenCalled();
  });
});

describe("a person waiting for approval", () => {
  it("is not sent to setup, and My profile opens the app's own screen", async () => {
    mocked.viewer.mockResolvedValue(viewer("pending", false));
    mocked.memberships.mockResolvedValue([]);
    await open("/");
    await fireEvent.press(await screen.findByText("My profile"));
    expect(await screen.findByText("Pending profile")).toBeTruthy();
    expect(openWeb).not.toHaveBeenCalled();
  });
});
