import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Text } from "react-native";

import EditProfile from "@/app/(member)/profile/profile-edit";
import type { GroupMembership, OwnProfile, Viewer } from "@/data/types";
import { backend } from "@/services";
import type { ProfileRecords } from "@/shared/recordsTypes";

import { GroupContext } from "./GroupContext";
import { MemberProvider, useMember } from "./MemberContext";

const calls: string[] = [];
const mockBack = jest.fn(() => void calls.push("back"));

jest.mock("expo-router", () => ({ Stack: { Screen: () => null }, useRouter: () => ({ back: mockBack }) }));
jest.mock("@/screens/pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("@/services", () => {
  const { createStore } = jest.requireActual("@/shared/store");
  return {
    session: createStore({ status: "signedIn", userId: "u1", recovering: false }),
    backend: {
      viewer: jest.fn(),
      memberships: jest.fn(),
      ownProfile: jest.fn(),
      ownProfileRecords: jest.fn(),
      ownHousehold: jest.fn(),
      saveProfile: jest.fn(),
      ownMemberSince: jest.fn(),
      saveMemberSince: jest.fn(),
      photoLinks: jest.fn(),
    },
  };
});

const mocked = jest.mocked(backend);

const viewer = (preferredName: string | null): Viewer => ({
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Henry",
  preferredName,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
});
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const profile = {
  id: "u1",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  family_id: null,
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
} as OwnProfile;

let mounts = 0;

/** Stands in for Home's greeting, with the profile screen open above it. */
function Greeting() {
  const member = useMember();
  const [mounted] = useState(() => ++mounts);
  return (
    <GroupContext.Provider value={{ viewer: member.viewer!, group }}>
      <Text>{`Hello, ${member.viewer!.preferredName ?? member.viewer!.firstName} (mount ${mounted})`}</Text>
      <EditProfile />
    </GroupContext.Provider>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
  mounts = 0;
  mocked.memberships.mockResolvedValue([group]);
  mocked.ownProfile.mockResolvedValue({ profile, email: "henry.mockingham@example.test" });
  mocked.ownProfileRecords.mockResolvedValue({ settings: {}, values: {}, noticeDue: false } satisfies ProfileRecords);
  mocked.ownHousehold.mockResolvedValue(null);
  mocked.ownMemberSince.mockResolvedValue({ g1: { year: 2015, month: 9, day: null } });
});

it("rereads the member after a profile save and goes back, and the greeting shows the new name", async () => {
  let saved: string | null = null;
  mocked.viewer.mockImplementation(async () => {
    calls.push("viewer");
    return viewer(saved);
  });
  mocked.saveProfile.mockImplementation(async (_viewer, update) => {
    calls.push("save");
    saved = update.preferred_name ?? null;
    return { ok: true };
  });

  await render(
    <MemberProvider>
      <Greeting />
    </MemberProvider>,
  );
  expect(await screen.findByText("Hello, Henry (mount 1)")).toBeTruthy();

  await fireEvent.changeText(await screen.findByLabelText("Preferred name"), "Hank");
  await act(async () => {
    await fireEvent.press(screen.getByText("Save profile"));
  });

  expect(mocked.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), { preferred_name: "Hank" });
  // The screens under the member stay mounted through the reread, so going back lands where it left.
  expect(await screen.findByText("Hello, Hank (mount 1)")).toBeTruthy();
  expect(calls).toEqual(["viewer", "save", "back", "viewer"]);
});

it("goes back without a reread when nothing was changed", async () => {
  mocked.viewer.mockResolvedValue(viewer(null));
  await render(
    <MemberProvider>
      <Greeting />
    </MemberProvider>,
  );
  await screen.findByLabelText("Preferred name");
  await act(async () => {
    await fireEvent.press(screen.getByText("Save profile"));
  });
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mocked.saveProfile).not.toHaveBeenCalled();
  expect(mocked.viewer).toHaveBeenCalledTimes(1);
});

it("stays on the form without a reread when the save fails", async () => {
  mocked.viewer.mockResolvedValue(viewer(null));
  mocked.saveProfile.mockResolvedValue({ ok: false, message: "Couldn't save your profile. Try again." });
  await render(
    <MemberProvider>
      <Greeting />
    </MemberProvider>,
  );
  await fireEvent.changeText(await screen.findByLabelText("Preferred name"), "Hank");
  await act(async () => {
    await fireEvent.press(screen.getByText("Save profile"));
  });
  expect(await screen.findByText("Couldn't save your profile. Try again.")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
  expect(mocked.viewer).toHaveBeenCalledTimes(1);
});

describe("Member since on the member's own profile", () => {
  async function open(own: Partial<OwnProfile> = {}) {
    mocked.viewer.mockResolvedValue(viewer(null));
    mocked.ownProfile.mockResolvedValue({ profile: { ...profile, ...own }, email: "henry.mockingham@example.test" });
    await render(
      <MemberProvider>
        <Greeting />
      </MemberProvider>,
    );
    await screen.findByText("Member since");
  }

  it("shows a block for the group with its saved date and who can see it", async () => {
    await open();
    expect(screen.getByTestId("member-since-g1-year").props.value).toBe("2015");
    expect(screen.getByText("September")).toBeTruthy();
    expect(
      screen.getByText("When you started coming to Group A, even if that was before two42. Everyone in the group can see it. Choose No date to hide it."),
    ).toBeTruthy();
  });

  it("says the date doesn't show in the directory for someone who hides their details", async () => {
    await open({ is_unlisted: true });
    expect(screen.getByText("Your details are hidden from the directory, so this doesn't show there.")).toBeTruthy();
    expect(screen.queryByText(/Everyone in the group can see it/)).toBeNull();
  });

  it("saves a changed date on its own, with no profile write, and counts it as a save", async () => {
    mocked.saveMemberSince.mockResolvedValue({ ok: true });
    await open();
    await fireEvent.changeText(screen.getByTestId("member-since-g1-day"), "4");
    await act(async () => {
      await fireEvent.press(screen.getByText("Save profile"));
    });
    expect(mocked.saveMemberSince).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), "g1", "u1", { year: 2015, month: 9, day: 4 });
    expect(mocked.saveProfile).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalled();
  });

  it("clears the date when No date is chosen", async () => {
    mocked.saveMemberSince.mockResolvedValue({ ok: true });
    await open();
    await fireEvent.press(screen.getByTestId("member-since-g1-month"));
    await fireEvent.press(screen.getByText("No date"));
    await act(async () => {
      await fireEvent.press(screen.getByText("Save profile"));
    });
    expect(mocked.saveMemberSince).toHaveBeenCalledWith(expect.anything(), "g1", "u1", null);
  });

  it("saves the profile first, then the date", async () => {
    const order: string[] = [];
    mocked.saveProfile.mockImplementation(async () => (order.push("profile"), { ok: true }));
    mocked.saveMemberSince.mockImplementation(async () => (order.push("since"), { ok: true }));
    await open();
    await fireEvent.changeText(screen.getByLabelText("Preferred name"), "Hank");
    await fireEvent.changeText(screen.getByTestId("member-since-g1-year"), "2014");
    await act(async () => {
      await fireEvent.press(screen.getByText("Save profile"));
    });
    expect(order).toEqual(["profile", "since"]);
    expect(mockBack).toHaveBeenCalled();
  });

  it("shows the error for a date in the future and writes nothing", async () => {
    await open();
    await fireEvent.changeText(screen.getByLabelText("Preferred name"), "Hank");
    await fireEvent.changeText(screen.getByTestId("member-since-g1-year"), "2099");
    await act(async () => {
      await fireEvent.press(screen.getByText("Save profile"));
    });
    expect(screen.getByText("Enter a date that isn't in the future.")).toBeTruthy();
    expect(mocked.saveProfile).not.toHaveBeenCalled();
    expect(mocked.saveMemberSince).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("stays on the form with the database's message when the date is refused", async () => {
    mocked.saveMemberSince.mockResolvedValue({ ok: false, message: "Couldn't save Member since. Try again." });
    await open();
    await fireEvent.changeText(screen.getByTestId("member-since-g1-year"), "2014");
    await act(async () => {
      await fireEvent.press(screen.getByText("Save profile"));
    });
    expect(screen.getByText("Couldn't save Member since. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});
