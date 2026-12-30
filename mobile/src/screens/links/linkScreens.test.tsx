import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { backend, session } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { pendingLinks } from "@/shared/pendingLinks";

import { JoinGroup } from "./JoinGroup";
import { JoinHousehold } from "./JoinHousehold";
import { ServingLink } from "./ServingLink";
import { SetupAccount } from "./SetupAccount";

const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, push: mockPush }) }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/services", () => {
  const { createStore } = jest.requireActual("@/shared/store");
  const store = createStore({ status: "signedOut" });
  return {
    session: { ...store, signIn: jest.fn(), signOut: jest.fn(async () => ({ ok: true })) },
    backend: {
      groupInvite: jest.fn(),
      requestGroupInvite: jest.fn(),
      joinGroupInvite: jest.fn(),
      householdInvite: jest.fn(),
      requestHouseholdAccess: jest.fn(),
      joinHousehold: jest.fn(),
      verifySetupLink: jest.fn(),
      setUpAccount: jest.fn(),
      teamGroup: jest.fn(),
      signOutChoice: jest.fn(async () => "none"),
    },
  };
});

const TOKEN = "6d4ee000-0000-4000-8000-000000000003";
const GROUP = "c0000000-0000-4000-8000-00000000000a";
const TEAM = "b0000000-0000-4000-8000-000000000001";
const mocked = jest.mocked(backend);
const signIn = (status: "signedIn" | "signedOut") =>
  session.set(status === "signedIn" ? { status, userId: "u", recovering: false } : { status });

beforeEach(() => {
  jest.clearAllMocks();
  signIn("signedOut");
});

const live = (viewer: string) => ({ kind: "live", groupId: GROUP, groupName: "Group A", orgName: "Sample Organization", viewer }) as never;

describe("JoinGroup", () => {
  it("shows the web's dead-link page and a way to sign in", async () => {
    mocked.groupInvite.mockResolvedValue({ kind: "invalid" });
    await render(<JoinGroup token={TOKEN} />);
    expect(await screen.findByText("This link isn't valid anymore")).toBeTruthy();
    expect(screen.getByText("Ask a leader of the group for a new one.")).toBeTruthy();
    expect(screen.getByText("Already have an account?")).toBeTruthy();
  });

  it("offers a failed read again", async () => {
    mocked.groupInvite.mockResolvedValueOnce({ kind: "failed", reference: "ABCD2345" });
    mocked.groupInvite.mockResolvedValueOnce(live("signed_out"));
    await render(<JoinGroup token={TOKEN} />);
    expect(await screen.findByText("Couldn’t load this invite.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Join Group A")).toBeTruthy();
  });

  it("asks someone signed out for their name and email, then says to check their email", async () => {
    mocked.groupInvite.mockResolvedValue(live("signed_out"));
    mocked.requestGroupInvite.mockResolvedValue({ ok: true, emailSent: true });
    await render(<JoinGroup token={TOKEN} />);
    await screen.findByText("Join Group A");
    await fireEvent.press(screen.getByText("Continue"));
    expect(screen.getByText("Enter your name.")).toBeTruthy();
    expect(mocked.requestGroupInvite).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Name"), " Riley ");
    await fireEvent.changeText(screen.getByLabelText("Email"), "riley@example.test");
    await fireEvent.press(screen.getByText("Continue"));
    expect(mocked.requestGroupInvite).toHaveBeenCalledWith(TOKEN, "Riley", "riley@example.test");
    expect(await screen.findByText("Check your email")).toBeTruthy();
  });

  it("says the email is held when the church's limit is used up", async () => {
    mocked.groupInvite.mockResolvedValue(live("signed_out"));
    mocked.requestGroupInvite.mockResolvedValue({ ok: true, emailSent: false });
    await render(<JoinGroup token={TOKEN} />);
    await screen.findByText("Join Group A");
    await fireEvent.changeText(screen.getByLabelText("Name"), "Riley");
    await fireEvent.changeText(screen.getByLabelText("Email"), "riley@example.test");
    await fireEvent.press(screen.getByText("Continue"));
    expect(await screen.findByText("We couldn't send your email")).toBeTruthy();
  });

  it("says the request waits for a church admin when the church asks first, and offers no resend", async () => {
    mocked.groupInvite.mockResolvedValue(live("signed_out"));
    mocked.requestGroupInvite.mockResolvedValue({ ok: true, emailSent: false, pending: true });
    await render(<JoinGroup token={TOKEN} />);
    await screen.findByText("Join Group A");
    await fireEvent.changeText(screen.getByLabelText("Name"), "Riley");
    await fireEvent.changeText(screen.getByLabelText("Email"), "riley@example.test");
    await fireEvent.press(screen.getByText("Continue"));
    expect(await screen.findByText("Request sent")).toBeTruthy();
    expect(
      screen.getByText(
        "A church admin will review your request to join Group A. When they approve it, we'll email riley@example.test a link to set up your account.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Send again")).toBeNull();
    expect(screen.queryByText("We couldn't send your email")).toBeNull();
  });

  it("joins a signed-in member and opens the group", async () => {
    signIn("signedIn");
    mocked.groupInvite.mockResolvedValue(live("can_join"));
    mocked.joinGroupInvite.mockResolvedValue({ ok: true, outcome: "joined" });
    await render(<JoinGroup token={TOKEN} />);
    expect(await screen.findByText("You're invited to Group A at Sample Organization.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Join group"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/g/${GROUP}`));
  });

  it("says a request was sent for a group that asks for approval", async () => {
    signIn("signedIn");
    mocked.groupInvite.mockResolvedValue(live("can_join"));
    mocked.joinGroupInvite.mockResolvedValue({ ok: true, outcome: "requested" });
    await render(<JoinGroup token={TOKEN} />);
    await screen.findByText("Join group");
    await fireEvent.press(screen.getByText("Join group"));
    expect(await screen.findByText("Request sent. A leader of Group A will review it.")).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("tells someone on another account to sign out", async () => {
    signIn("signedIn");
    mocked.groupInvite.mockResolvedValue(live("different_account"));
    await render(<JoinGroup token={TOKEN} />);
    expect(await screen.findByText("This link is for a different account")).toBeTruthy();
    await fireEvent.press(screen.getByText("Sign out"));
    expect(session.signOut).toHaveBeenCalled();
  });

  it("opens the group for someone already in it", async () => {
    signIn("signedIn");
    mocked.groupInvite.mockResolvedValue(live("member"));
    await render(<JoinGroup token={TOKEN} />);
    expect(await screen.findByText("You're already in Group A")).toBeTruthy();
    await fireEvent.press(screen.getByText("Open group"));
    expect(mockReplace).toHaveBeenCalledWith(`/g/${GROUP}`);
  });
});

describe("JoinHousehold", () => {
  const household = (viewer: string) =>
    ({ kind: "live", memberName: "Riley Sampleton", familyName: "Sampleton", inviteEmail: viewer === "signed_out" ? "riley@example.test" : null, viewer }) as never;

  it("shows the household's dead-link page", async () => {
    mocked.householdInvite.mockResolvedValue({ kind: "invalid" });
    await render(<JoinHousehold token={TOKEN} />);
    expect(await screen.findByText("Ask a church admin for a new one.")).toBeTruthy();
  });

  it("lets someone signed out ask for access with the invited address", async () => {
    mocked.householdInvite.mockResolvedValue(household("signed_out"));
    mocked.requestHouseholdAccess.mockResolvedValue({ ok: true });
    await render(<JoinHousehold token={TOKEN} />);
    expect(await screen.findByText("Sampleton household")).toBeTruthy();
    expect(screen.getByDisplayValue("riley@example.test")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Name"), "Riley");
    await fireEvent.press(screen.getByText("Request access"));
    expect(mocked.requestHouseholdAccess).toHaveBeenCalledWith(TOKEN, "Riley", "");
    expect(await screen.findByText("Request sent. A church admin will review it and email you a link to set up your account.")).toBeTruthy();
  });

  it("shows a refused name under the field", async () => {
    mocked.householdInvite.mockResolvedValue(household("signed_out"));
    mocked.requestHouseholdAccess.mockResolvedValue({ ok: false, field: "name", message: "Use 120 characters or fewer." });
    await render(<JoinHousehold token={TOKEN} />);
    await screen.findByText("Request access");
    await fireEvent.changeText(screen.getByLabelText("Name"), "R".repeat(130));
    await fireEvent.press(screen.getByText("Request access"));
    expect(await screen.findByText("Use 120 characters or fewer.")).toBeTruthy();
  });

  it("joins a signed-in invitee and opens their household", async () => {
    signIn("signedIn");
    mocked.householdInvite.mockResolvedValue(household("can_join"));
    mocked.joinHousehold.mockResolvedValue({ ok: true });
    await render(<JoinHousehold token={TOKEN} />);
    expect(await screen.findByText("You're invited to join the Sampleton household.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Join household"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/profile/household"));
  });

  it("sends someone in another household to a church admin", async () => {
    signIn("signedIn");
    mocked.householdInvite.mockResolvedValue(household("other_household"));
    await render(<JoinHousehold token={TOKEN} />);
    expect(await screen.findByText("Ask a church admin to move you to the Sampleton household.")).toBeTruthy();
  });
});

describe("SetupAccount", () => {
  const ready = { kind: "live", name: "Riley", email: "riley@example.test", shareWith: "Sample Organization" } as const;

  it("shows the dead-link page without a token, without asking the web", async () => {
    await render(<SetupAccount token={null} />);
    expect(await screen.findByText("This link isn't valid anymore")).toBeTruthy();
    expect(mocked.verifySetupLink).not.toHaveBeenCalled();
  });

  it("says a used link's account is set up", async () => {
    mocked.verifySetupLink.mockResolvedValue({ kind: "set_up" });
    await render(<SetupAccount token="t" />);
    expect(await screen.findByText("Your account is already set up")).toBeTruthy();
  });

  it("checks the password the web's way before sending it", async () => {
    mocked.verifySetupLink.mockResolvedValue(ready);
    await render(<SetupAccount token="t" />);
    await screen.findByText("Create account");
    await fireEvent.changeText(screen.getByLabelText("Password"), "short");
    await fireEvent.press(screen.getByText("Create account"));
    expect(screen.getByText("Enter a password of at least 8 characters.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), "another one");
    await fireEvent.press(screen.getByText("Create account"));
    expect(screen.getByText("Enter the same password again.")).toBeTruthy();
    expect(mocked.setUpAccount).not.toHaveBeenCalled();
  });

  it("creates the account with the share choice, then signs in", async () => {
    mocked.verifySetupLink.mockResolvedValue(ready);
    mocked.setUpAccount.mockResolvedValue({ ok: true });
    jest.mocked(session.signIn).mockResolvedValue({ ok: true });
    await render(<SetupAccount token="t" />);
    expect(await screen.findByText("Share my details with Sample Organization's office")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), "a long password");
    await fireEvent.press(screen.getByText("Create account"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/"));
    expect(mocked.setUpAccount).toHaveBeenCalledWith("t", "a long password", false);
    expect(session.signIn).toHaveBeenCalledWith("riley@example.test", "a long password");
  });

  it("shows the agreement directly above Create account, with links that open the Terms and Privacy Policy", async () => {
    mocked.verifySetupLink.mockResolvedValue(ready);
    await render(<SetupAccount token="t" />);
    await screen.findByText("Create account");
    expect(screen.getByLabelText("By creating an account, you agree to the")).toBeTruthy();
    const terms = screen.getByTestId("setup-terms");
    const privacy = screen.getByTestId("setup-privacy");
    for (const link of [terms, privacy]) {
      expect(link.props.accessibilityRole).toBe("link");
      expect(StyleSheet.flatten(link.props.style).minHeight).toBeGreaterThanOrEqual(44);
    }
    expect(screen.getByRole("link", { name: "Terms" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();

    const tree = JSON.stringify(screen.toJSON());
    const age = tree.indexOf("You must be 13 or older to have an account.");
    const agree = tree.indexOf('"setup-agree"');
    expect(age).toBeGreaterThan(-1);
    expect(agree).toBeGreaterThan(age);
    expect(tree.indexOf('"setup-create"')).toBeGreaterThan(tree.indexOf('"setup-privacy"'));

    await fireEvent.press(terms);
    expect(openWeb).toHaveBeenCalledWith("/terms");
    await fireEvent.press(privacy);
    expect(openWeb).toHaveBeenCalledWith("/privacy");
  });

  it("asks for a sign-in when the account was made but signing in failed", async () => {
    mocked.verifySetupLink.mockResolvedValue({ ...ready, shareWith: null });
    mocked.setUpAccount.mockResolvedValue({ ok: true });
    jest.mocked(session.signIn).mockResolvedValue({ ok: false, message: "x" });
    await render(<SetupAccount token="t" />);
    await screen.findByText("Create account");
    expect(screen.queryByText(/Share my details/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), "a long password");
    await fireEvent.press(screen.getByText("Create account"));
    expect(await screen.findByText("Your account is set up")).toBeTruthy();
    expect(mocked.setUpAccount).toHaveBeenCalledWith("t", "a long password", null);
  });

  it("doesn't sign in or move on for a form left while its account was made", async () => {
    mocked.verifySetupLink.mockResolvedValue({ ...ready, shareWith: null });
    const { unmount } = await render(<SetupAccount token="t" />);
    // The person opens another link while the account is being made.
    mocked.setUpAccount.mockImplementation(async () => {
      await unmount();
      return { ok: true };
    });
    await screen.findByText("Create account");
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), "a long password");
    await fireEvent.press(screen.getByText("Create account"));
    expect(mocked.setUpAccount).toHaveBeenCalled();
    expect(session.signIn).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe("ServingLink", () => {
  const token = `${Buffer.from(JSON.stringify({ v: 1, a: "signup", g: TEAM, d: "2026-12-13", p: "p", exp: 1 })).toString("base64url")}.sig`;

  beforeEach(() => {
    pendingLinks.setMemberReady(true);
    pendingLinks.takeMember();
  });

  it("holds the team page for a member in first-time setup", async () => {
    pendingLinks.setMemberReady(false);
    signIn("signedIn");
    mocked.teamGroup.mockResolvedValue(GROUP);
    await render(<ServingLink group={null} team={null} token={token} />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/"));
    expect(mockReplace).not.toHaveBeenCalledWith(`/g/${GROUP}/group/serving/${TEAM}`);
    expect(pendingLinks.takeMember()).toBe(`/g/${GROUP}/group/serving/${TEAM}`);
    expect(openWeb).not.toHaveBeenCalled();
  });

  it("keeps the web page for someone signed out", async () => {
    await render(<ServingLink group={null} team={null} token={token} />);
    await waitFor(() => expect(openWeb).toHaveBeenCalledWith(`/serving/go?token=${encodeURIComponent(token)}`));
    expect(mocked.teamGroup).not.toHaveBeenCalled();
  });

  it("opens the team page for a signed-in member", async () => {
    signIn("signedIn");
    mocked.teamGroup.mockResolvedValue(GROUP);
    await render(<ServingLink group={null} team={null} token={token} />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/g/${GROUP}/group/serving/${TEAM}`));
    expect(mocked.teamGroup).toHaveBeenCalledWith(TEAM);
    expect(openWeb).not.toHaveBeenCalled();
  });

  it("opens the web page when the member can't read the team", async () => {
    signIn("signedIn");
    mocked.teamGroup.mockResolvedValue(null);
    await render(<ServingLink group={null} team={null} token={token} />);
    await waitFor(() => expect(openWeb).toHaveBeenCalled());
  });

  it("opens the web page when the member signs out during the lookup", async () => {
    signIn("signedIn");
    let resolve: (group: string | null) => void = () => {};
    mocked.teamGroup.mockReturnValue(new Promise((r) => (resolve = r)));
    await render(<ServingLink group={null} team={null} token={token} />);
    await waitFor(() => expect(mocked.teamGroup).toHaveBeenCalled());
    await act(async () => {
      signIn("signedOut");
      resolve(GROUP);
    });
    await waitFor(() => expect(openWeb).toHaveBeenCalled());
    expect(mockReplace).not.toHaveBeenCalledWith(`/g/${GROUP}/group/serving/${TEAM}`);
  });

  it("opens a sign-in group's team link without a read", async () => {
    signIn("signedIn");
    await render(<ServingLink group={GROUP} team={TEAM} token={null} />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/g/${GROUP}/group/serving/${TEAM}`));
    expect(mocked.teamGroup).not.toHaveBeenCalled();
  });
});
