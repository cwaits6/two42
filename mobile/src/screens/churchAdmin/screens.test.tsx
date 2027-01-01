import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, ActionSheetIOS, Alert, type AlertButton } from "react-native";

import type { ChurchMemberDetail, ChurchPeople, ChurchRequests } from "@/data/churchAdminBackend";
import type { ListedPerson } from "@/data/churchHouseholdsBackend";
import type { GroupMembership, OwnProfile, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { ToDo } from "@/screens/home/ToDo";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";

import { ChurchAdminHome } from "./ChurchAdminHome";
import { EditMember } from "./EditMember";
import { InvitePerson } from "./InvitePerson";
import { MemberDetail } from "./MemberDetail";
import { Members } from "./Members";
import { memberAccountNotice } from "./memberNotice";
import { Requests } from "./Requests";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockViewer: Viewer;
const mockFocusEffects = new Set<() => void>();
let mockScreenOptions: { headerSearchBarOptions?: { onChangeText: (e: { nativeEvent: { text: string } }) => void } } = {};

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, accessibilityLabel, disabled }: { children?: string; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean }) => (
      <Text accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} onPress={disabled ? undefined : onPress}>
        {children ?? accessibilityLabel}
      </Text>
    ),
    View: () => null,
    Menu: ({ children }: { children?: unknown }) => children ?? null,
    MenuAction: ({ children, onPress }: { children?: string; onPress?: () => void }) => (
      <Text accessibilityRole="button" accessibilityLabel={children} onPress={onPress}>
        {children}
      </Text>
    ),
  });
  return {
    Stack: {
      Screen: ({ options }: { options?: typeof mockScreenOptions }) => {
        if (options) mockScreenOptions = options;
        return null;
      },
      Toolbar,
    },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useFocusEffect: (effect: () => void) => {
      const { useEffect } = jest.requireActual("react");
      useEffect(() => {
        mockFocusEffects.add(effect);
        return () => mockFocusEffects.delete(effect);
      }, [effect]);
    },
    useIsFocused: () => true,
  };
});
const mockReload = jest.fn();
jest.mock("@/member/MemberContext", () => ({
  useViewer: () => mockViewer,
  useMember: () => ({ viewer: mockViewer, groups: [], reload: mockReload }),
}));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn(async () => {}) }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/services", () => ({
  backend: {
    churchRequestsWaiting: jest.fn(),
    churchRequests: jest.fn(),
    approveAccessRequest: jest.fn(),
    declineAccessRequest: jest.fn(),
    approveGroupRequest: jest.fn(),
    declineGroupRequest: jest.fn(),
    reviewJoinRequest: jest.fn(),
    churchPeople: jest.fn(),
    churchMember: jest.fn(),
    memberGroups: jest.fn(),
    churchHouseholds: jest.fn(),
    householdsWithPrimary: jest.fn(),
    setChurchRole: jest.fn(),
    saveChurchMember: jest.fn(),
    adminHousehold: jest.fn(),
    invitePerson: jest.fn(),
    ownProfileRecords: jest.fn(),
    memberFamily: jest.fn(),
    acceptFamily: jest.fn(),
    declineFamily: jest.fn(),
    cancelFamily: jest.fn(),
    removeFamily: jest.fn(),
    groupToDo: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const base = { orgId: "o1", setupCompleted: true, firstName: null, preferredName: null, lastName: null, suffix: null, timeZone: "America/New_York", churchName: null };
const admin = { ...base, userId: "me", role: "admin" } as Viewer;
const member = { ...base, userId: "m1", role: "member" } as Viewer;

const requests = (): ChurchRequests => ({
  access: [{ id: "a1", name: "Nora Testwell", email: "nora@example.test", message: "We visited last Sunday.", created_at: "2026-12-01T15:00:00Z" }],
  group: [{ id: "r1", name: "Young adults", description: "Thursday nights", created_at: "2026-12-02T15:00:00Z", requester: { first_name: "Ann", last_name: "Lee" } }],
  join: [
    { id: "j1", first_name: "Sam", last_name: "Rivers", preferred_name: null, suffix: null, email: null, created_at: "2026-12-03T15:00:00Z", group: { id: "g1", name: "Group A" } },
  ],
  family: [],
  waiting: 3,
  failed: {},
});

const profile = (id: string, first: string, last: string): OwnProfile =>
  ({ id, first_name: first, last_name: last, preferred_name: null, family_id: null, hide_email: false, is_unlisted: false, gender: null, relationship: "primary" }) as OwnProfile;

const detail = (overrides: Partial<ChurchMemberDetail> = {}): ChurchMemberDetail => ({
  profile: profile("p1", "Ann", "Lee"),
  role: "member",
  email: "ann@example.test",
  hasLogin: true,
  adminCount: 2,
  household: null,
  ...overrides,
});

const people = (): ChurchPeople => ({
  members: [
    { id: "me", first_name: "Local", last_name: "Admin", preferred_name: null, suffix: null, email: "admin@example.test", role: "admin", has_login: true },
    { id: "p1", first_name: "Ann", last_name: "Lee", preferred_name: null, suffix: null, email: "ann@example.test", role: "member", has_login: true },
    { id: "p2", first_name: "Piper", last_name: "Pendingly", preferred_name: null, suffix: null, email: "piper@example.test", role: "pending", has_login: true },
    { id: "p3", first_name: "Rowan", last_name: "Nologin", preferred_name: null, suffix: null, email: null, role: "member", has_login: false },
  ],
  invited: [{ id: "i1", name: "Quinn Invitedson", email: "quinn@example.test" }],
});

/** Brings the page to the front, which first happens as it opens. */
const focusPage = () => act(async () => mockFocusEffects.forEach((effect) => effect()));

/** Answers each menu by picking the choice with one of these labels. */
const pickFrom = (...labels: string[]) =>
  jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(({ options }, pick) => pick(options.findIndex((o) => labels.includes(o))));

/** Answers each alert by pressing the button with this label. */
function answerAlerts(label: string) {
  return jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons?: AlertButton[]) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockViewer = admin;
  mockScreenOptions = {};
  b.churchRequestsWaiting.mockResolvedValue(3);
  b.memberFamily.mockResolvedValue([]);
});

describe("only church admins", () => {
  it.each([
    ["Church admin", () => <ChurchAdminHome />],
    ["Requests", () => <Requests />],
    ["Members", () => <Members />],
    ["Invite member", () => <InvitePerson />],
    ["Edit member", () => <EditMember memberId="p1" />],
  ])("turns a member away from %s without reading anything", async (_name, page) => {
    mockViewer = member;
    await render(page());
    expect(screen.getByText("Redirect to /profile")).toBeTruthy();
    for (const read of [b.churchRequestsWaiting, b.churchRequests, b.churchPeople, b.churchMember, b.churchHouseholds]) {
      expect(read).not.toHaveBeenCalled();
    }
  });
});

describe("Church admin", () => {
  it("lists its pages with the count on Requests, each opening in the app", async () => {
    await render(<ChurchAdminHome />);
    expect(await screen.findByLabelText("Requests, 3 waiting")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Members"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/members");
    await fireEvent.press(screen.getByLabelText("Households"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/households");
    await fireEvent.press(screen.getByLabelText("Usage"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/usage");
    await fireEvent.press(screen.getByLabelText("Church settings"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/settings");
    expect(openWeb).not.toHaveBeenCalled();
  });
});

describe("Requests", () => {
  it("shows each kind with the web's words and the total waiting", async () => {
    b.churchRequests.mockResolvedValue(requests());
    await render(<Requests />);
    expect(await screen.findByText("3 requests waiting.")).toBeTruthy();
    for (const text of ["Access requests", "People asking to join the church.", "Group requests", "Requested by Ann Lee", "Join requests", "Group A", "Sam Rivers"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByText("Thursday nights · Dec 2, 2026")).toBeTruthy();
  });

  it("approves an access request through the web route and takes it out of the list", async () => {
    b.churchRequests.mockResolvedValue(requests());
    b.approveAccessRequest.mockResolvedValue({ ok: true });
    await render(<Requests />);
    await fireEvent.press(await screen.findByLabelText("Approve Nora Testwell"));
    expect(b.approveAccessRequest).toHaveBeenCalledWith(expect.objectContaining({ id: "a1", email: "nora@example.test" }));
    expect(await screen.findByText("Request approved.")).toBeTruthy();
    expect(screen.queryByText("Nora Testwell")).toBeNull();
  });

  it("asks before declining an access request, in the web's words", async () => {
    b.churchRequests.mockResolvedValue(requests());
    b.declineAccessRequest.mockResolvedValue({ ok: true });
    const alert = answerAlerts("Decline request");
    await render(<Requests />);
    await fireEvent.press(await screen.findByLabelText("Decline Nora Testwell"));
    expect(alert).toHaveBeenCalledWith("Decline Nora Testwell's request?", "They won't get an invite. They can ask again later.", expect.any(Array));
    await waitFor(() => expect(b.declineAccessRequest).toHaveBeenCalledWith(admin, "a1"));
    expect(await screen.findByText("Request declined.")).toBeTruthy();
  });

  it("says a declined invite link request can't sign up through a link again", async () => {
    const waiting = requests();
    b.churchRequests.mockResolvedValue({ ...waiting, access: waiting.access?.map((r) => ({ ...r, group_id: "g1" })) ?? null });
    const alert = answerAlerts("Cancel");
    await render(<Requests />);
    await fireEvent.press(await screen.findByLabelText("Decline Nora Testwell"));
    expect(alert).toHaveBeenCalledWith(
      "Decline Nora Testwell's request?",
      "They won't get an invite, and their email address can't sign up through an invite link afterwards.",
      expect.any(Array),
    );
  });

  it("says a request decided elsewhere was already reviewed, and drops it", async () => {
    b.churchRequests.mockResolvedValue(requests());
    b.approveAccessRequest.mockResolvedValue({ ok: false, message: "This request was already reviewed.", gone: true });
    await render(<Requests />);
    await fireEvent.press(await screen.findByLabelText("Approve Nora Testwell"));
    expect(await screen.findByText("This request was already reviewed.")).toBeTruthy();
    expect(screen.queryByText("Nora Testwell")).toBeNull();
  });

  it("keeps a request whose decision failed", async () => {
    b.churchRequests.mockResolvedValue(requests());
    b.declineGroupRequest.mockResolvedValue({ ok: false, message: "Couldn't decline the request. Try again.", gone: false });
    await render(<Requests />);
    await fireEvent.press(await screen.findByLabelText("Decline Young adults"));
    expect(await screen.findByText("Couldn't decline the request. Try again.")).toBeTruthy();
    expect(screen.getByText("Young adults")).toBeTruthy();
  });

  it("names the new group's leader on approval, and the group a person joined", async () => {
    b.churchRequests.mockResolvedValue(requests());
    b.approveGroupRequest.mockResolvedValue({ ok: true });
    b.reviewJoinRequest.mockResolvedValue({ ok: true });
    await render(<Requests />);
    await fireEvent.press(await screen.findByLabelText("Approve Young adults"));
    expect(await screen.findByText("Group added. Ann Lee leads it.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Approve Sam Rivers"));
    expect(b.reviewJoinRequest).toHaveBeenCalledWith("j1", true);
    expect(await screen.findByText("Sam Rivers joined Group A.")).toBeTruthy();
  });

  describe("a family request", () => {
    const person = (first_name: string, last_name: string) => ({ first_name, last_name, preferred_name: null, suffix: null });
    const waiting = (): ChurchRequests => ({
      ...requests(),
      family: [{ id: "f1", created_at: "2026-12-04T15:00:00Z", asked_is: "parent", asker: person("Mia", "Lee"), asked: person("Rowan", "Nologin") }],
      waiting: 4,
    });

    it("shows last, with who says what and Accept", async () => {
      b.churchRequests.mockResolvedValue(waiting());
      b.acceptFamily.mockResolvedValue({ ok: true });
      await render(<Requests />);
      expect(await screen.findByText("4 requests waiting.")).toBeTruthy();
      expect(screen.getByText("Family requests")).toBeTruthy();
      expect(screen.getByText("Requests that wait for a member without an account.")).toBeTruthy();
      expect(screen.getByText("Mia Lee says Rowan Nologin is their parent.")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText("Accept Mia Lee's request"));
      expect(b.acceptFamily).toHaveBeenCalledWith("f1");
      expect(await screen.findByText("Request accepted.")).toBeTruthy();
      expect(screen.queryByText("Family requests")).toBeNull();
      expect(screen.getByText("3 requests waiting.")).toBeTruthy();
    });

    it("asks before declining, and nothing happens on Cancel", async () => {
      b.churchRequests.mockResolvedValue(waiting());
      b.declineFamily.mockResolvedValue({ ok: true });
      const alert = answerAlerts("Cancel");
      await render(<Requests />);
      await fireEvent.press(await screen.findByLabelText("Decline Mia Lee's request"));
      expect(alert).toHaveBeenCalledWith("Decline Mia Lee's request?", "Mia Lee isn't told, and can't ask Rowan again.", expect.any(Array));
      expect(b.declineFamily).not.toHaveBeenCalled();
      answerAlerts("Decline request");
      await fireEvent.press(screen.getByLabelText("Decline Mia Lee's request"));
      await waitFor(() => expect(b.declineFamily).toHaveBeenCalledWith("f1"));
      expect(await screen.findByText("Request declined.")).toBeTruthy();
    });

    it("drops one already answered, and keeps one whose answer failed", async () => {
      b.churchRequests.mockResolvedValue(waiting());
      b.acceptFamily.mockResolvedValueOnce({ ok: false, code: "XX000" }).mockResolvedValueOnce({ ok: false, gone: true });
      await render(<Requests />);
      await fireEvent.press(await screen.findByLabelText("Accept Mia Lee's request"));
      expect(await screen.findByText("Couldn't accept the request. Try again.")).toBeTruthy();
      expect(screen.getByText("Mia Lee says Rowan Nologin is their parent.")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText("Accept Mia Lee's request"));
      await waitFor(() => expect(screen.queryByText("Mia Lee says Rowan Nologin is their parent.")).toBeNull());
    });
  });

  it("says when nothing is waiting", async () => {
    b.churchRequests.mockResolvedValue({ access: [], group: [], join: [], family: [], waiting: 0, failed: {} });
    await render(<Requests />);
    expect(await screen.findByText("No requests waiting.")).toBeTruthy();
  });

  it("shows a kind that failed on its own, with the others in place", async () => {
    b.churchRequests.mockResolvedValue({ ...requests(), group: null, failed: { group: "REF123" } });
    await render(<Requests />);
    expect(await screen.findByText("Couldn’t load the group requests.")).toBeTruthy();
    expect(screen.getByText("Reference: REF123")).toBeTruthy();
    expect(screen.getByText("Nora Testwell")).toBeTruthy();
  });
});

describe("Members", () => {
  it("lists everyone and the invites, with the web's status tabs and counts", async () => {
    b.churchPeople.mockResolvedValue(people());
    await render(<Members />);
    expect(await screen.findByText("Quinn Invitedson")).toBeTruthy();
    for (const tab of ["All (5)", "Invited (1)", "Pending (1)", "No account (1)"]) expect(screen.getByText(tab)).toBeTruthy();
    await fireEvent.press(screen.getByText("Pending (1)"));
    expect(screen.getByText("Piper Pendingly")).toBeTruthy();
    expect(screen.queryByText("Ann Lee")).toBeNull();
    expect(screen.getByText("1 of 5 members")).toBeTruthy();
  });

  it("finds a person by name or email from the header's search bar", async () => {
    b.churchPeople.mockResolvedValue(people());
    await render(<Members />);
    await screen.findByText("Ann Lee");
    await act(async () => mockScreenOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "piper@" } }));
    expect(screen.getByText("Piper Pendingly")).toBeTruthy();
    expect(screen.queryByText("Ann Lee")).toBeNull();
    await act(async () => mockScreenOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "nobody" } }));
    expect(screen.getByText("No members match that search.")).toBeTruthy();
  });

  it("filters by role in a native menu, and clears the filters", async () => {
    b.churchPeople.mockResolvedValue(people());
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(2));
    await render(<Members />);
    await fireEvent.press(await screen.findByLabelText("Role: All roles"));
    expect(screen.getByText("Local Admin")).toBeTruthy();
    expect(screen.queryByText("Ann Lee")).toBeNull();
    await act(async () => mockScreenOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "nobody" } }));
    await fireEvent.press(screen.getByText("Clear filters"));
    expect(screen.getByText("Ann Lee")).toBeTruthy();
  });

  it("moves someone back to pending from their menu, after the web's question", async () => {
    b.churchPeople.mockResolvedValue(people());
    b.setChurchRole.mockResolvedValue({ ok: true });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    const alert = answerAlerts("Move to pending");
    await render(<Members />);
    await fireEvent.press(await screen.findByLabelText("More actions for Ann Lee"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit", "Move to pending", "Delete account", "Cancel"]);
    expect(alert.mock.calls[0][0]).toBe("Move Ann Lee back to pending?");
    await waitFor(() => expect(b.setChurchRole).toHaveBeenCalledWith(admin, "p1", "pending"));
    expect(await screen.findByText("Role changed.")).toBeTruthy();
  });

  it("offers only Edit on the viewer's own row, no Move to pending for someone pending, and nothing on an invite", async () => {
    b.churchPeople.mockResolvedValue(people());
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
    await render(<Members />);
    await fireEvent(await screen.findByTestId("member-me"), "longPress");
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit", "Cancel"]);
    await fireEvent.press(screen.getByLabelText("More actions for Piper Pendingly"));
    expect(sheet.mock.calls[1][0].options).toEqual(["Edit", "Delete account", "Cancel"]);
    expect(screen.queryByLabelText("More actions for Quinn Invitedson")).toBeNull();
  });

  it("opens the Delete account review from a row's menu, naming someone without an account Delete member", async () => {
    b.churchPeople.mockResolvedValue(people());
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    await render(<Members />);
    await fireEvent.press(await screen.findByLabelText("More actions for Rowan Nologin"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit", "Delete member", "Cancel"]);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/profile/admin/members/delete/[id]", params: { id: "p3", noAccount: "1" } });
  });

  it("still says Delete member for someone without an account who was moved to pending", async () => {
    const pendingNoLogin = people();
    pendingNoLogin.members[3] = { ...pendingNoLogin.members[3], role: "pending" };
    b.churchPeople.mockResolvedValue(pendingNoLogin);
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    await render(<Members />);
    await fireEvent.press(await screen.findByLabelText("More actions for Rowan Nologin"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit", "Delete member", "Cancel"]);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/profile/admin/members/delete/[id]", params: { id: "p3", noAccount: "1" } });
  });

  it("opens Invite member from the header", async () => {
    b.churchPeople.mockResolvedValue(people());
    await render(<Members />);
    await fireEvent.press(await screen.findByLabelText("Invite member"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/invite");
  });

  it("opens Import members from the header's menu, beside Export members", async () => {
    b.churchPeople.mockResolvedValue(people());
    await render(<Members />);
    expect(await screen.findByLabelText("Export members")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Import members"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/import");
  });
});

describe("a member's page", () => {
  it("offers Delete account for someone else, never for the church admin themself", async () => {
    b.churchMember.mockResolvedValue(detail());
    const other = await render(<MemberDetail memberId="p1" />);
    await fireEvent.press(await screen.findByLabelText("Delete account"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/profile/admin/members/delete/[id]", params: { id: "p1" } });
    await other.unmount();
    b.churchMember.mockResolvedValue(detail({ profile: profile("me", "Local", "Admin"), role: "admin" }));
    await render(<MemberDetail memberId="me" />);
    await screen.findByText("Local Admin");
    expect(screen.queryByLabelText("Delete account")).toBeNull();
  });

  it("changes a role from the menu after the web's question", async () => {
    b.churchMember.mockResolvedValue(detail());
    b.setChurchRole.mockResolvedValue({ ok: true });
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    const alert = answerAlerts("Make church admin");
    await render(<MemberDetail memberId="p1" />);
    await fireEvent.press(await screen.findByLabelText("Role, Member"));
    expect(alert.mock.calls[0][0]).toBe("Make Ann Lee a church admin?");
    await waitFor(() => expect(b.setChurchRole).toHaveBeenCalledWith(admin, "p1", "admin"));
    expect(await screen.findByText("Role changed.")).toBeTruthy();
  });

  it("approves someone pending by choosing a role", async () => {
    b.churchMember.mockResolvedValue(detail({ role: "pending" }));
    b.setChurchRole.mockResolvedValue({ ok: true });
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(0));
    const alert = answerAlerts("Approve member");
    await render(<MemberDetail memberId="p1" />);
    expect(screen.queryByText("Move to pending")).toBeNull();
    await fireEvent.press(await screen.findByLabelText("Role, Choose a role"));
    expect(alert.mock.calls[0][0]).toBe("Approve Ann Lee as a member?");
    await waitFor(() => expect(b.setChurchRole).toHaveBeenCalledWith(admin, "p1", "member"));
  });

  it("locks the viewer's own role with the web's reason", async () => {
    b.churchMember.mockResolvedValue(detail({ profile: profile("me", "Local", "Admin"), role: "admin", adminCount: 1 }));
    await render(<MemberDetail memberId="me" />);
    expect(await screen.findByText("A church needs at least one church admin, so add another before changing your role.")).toBeTruthy();
    expect(screen.queryByText("Move to pending")).toBeNull();
  });

  it("shows the last church admin refusal", async () => {
    b.churchMember.mockResolvedValue(detail({ role: "admin" }));
    b.setChurchRole.mockResolvedValue({ ok: false, message: "Couldn't change this role. A church needs at least one church admin.", changed: true });
    answerAlerts("Move to pending");
    await render(<MemberDetail memberId="p1" />);
    await fireEvent.press(await screen.findByText("Move to pending"));
    expect(await screen.findByText("Couldn't change this role. A church needs at least one church admin.")).toBeTruthy();
  });

  describe("for a member without an account", () => {
    beforeEach(() => {
      b.churchMember.mockResolvedValue(detail({ hasLogin: false, email: null }));
      b.memberGroups.mockResolvedValue([{ id: "g1", name: "Group A" }]);
    });

    it("explains why they have no role and opens each form in the app", async () => {
      await render(<MemberDetail memberId="p1" />);
      expect(await screen.findByText("A leader added this member. They cannot sign in, so they have no church role here.")).toBeTruthy();
      expect(screen.queryByTestId("member-role")).toBeNull();
      await fireEvent.press(await screen.findByLabelText("Invite to two42"));
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/profile/admin/members/invite/p1", params: { group: "g1" } });
      await fireEvent.press(screen.getByLabelText("Link to account"));
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/profile/admin/members/link/p1", params: { group: "g1" } });
      expect(screen.queryByText("Group named in the email".toUpperCase())).toBeNull();
      expect(screen.queryByText("On the web")).toBeNull();
      expect(openWeb).not.toHaveBeenCalled();
    });

    it("asks which group the email names when they are in several", async () => {
      b.memberGroups.mockResolvedValue([{ id: "g1", name: "Group A" }, { id: "g2", name: "Group B" }]);
      await render(<MemberDetail memberId="p1" />);
      await fireEvent.press(await screen.findByTestId("member-account-group-g2"));
      await fireEvent.press(screen.getByLabelText("Invite to two42"));
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/profile/admin/members/invite/p1", params: { group: "g2" } });
    });

    it("asks for a group first when they are in none", async () => {
      b.memberGroups.mockResolvedValue([]);
      await render(<MemberDetail memberId="p1" />);
      expect(await screen.findByText("Add them to a group to invite them to two42 or link them to an account.")).toBeTruthy();
      expect(screen.queryByLabelText("Invite to two42")).toBeNull();
    });

    it("keeps the rest of the page when their groups can't be read, and tries again", async () => {
      jest.spyOn(console, "log").mockImplementation(() => {});
      b.memberGroups.mockRejectedValueOnce(new Error("boom"));
      await render(<MemberDetail memberId="p1" />);
      expect(await screen.findByText("Couldn’t load this member’s groups.")).toBeTruthy();
      expect(screen.getByLabelText("Edit member")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText("Try again"));
      expect(await screen.findByLabelText("Invite to two42")).toBeTruthy();
    });

    it("reads their groups again when a page above it closes", async () => {
      await render(<MemberDetail memberId="p1" />);
      await screen.findByLabelText("Invite to two42");
      await focusPage();
      expect(b.memberGroups).toHaveBeenCalledTimes(1);
      b.memberGroups.mockResolvedValue([{ id: "g2", name: "Group B" }]);
      await focusPage();
      expect(b.memberGroups).toHaveBeenCalledTimes(2);
      await fireEvent.press(screen.getByLabelText("Invite to two42"));
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/profile/admin/members/invite/p1", params: { group: "g2" } });
    });

    it.each(["Invite to two42", "Link to account", "Edit member"])("clears the last message when %s opens", async (button) => {
      await render(<MemberDetail memberId="p1" />);
      await screen.findByLabelText("Invite to two42");
      await act(async () => memberAccountNotice.leave("p1", "Invite sent to ann@example.test."));
      expect(screen.getByText("Invite sent to ann@example.test.")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText(button));
      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Invite sent to ann@example.test.")).toBeNull();
    });

    it("shows what a form ended with, and reads the member again", async () => {
      await render(<MemberDetail memberId="p1" />);
      await screen.findByLabelText("Invite to two42");
      b.churchMember.mockResolvedValue(detail({ hasLogin: false, email: "ann.new@example.test" }));
      await act(async () => memberAccountNotice.leave("p1", "Invite sent to ann.new@example.test."));
      expect(screen.getByText("Invite sent to ann.new@example.test.")).toBeTruthy();
      expect(await screen.findByText("ann.new@example.test")).toBeTruthy();
      await act(async () => memberAccountNotice.leave("p9", "Invite sent to someone else."));
      expect(screen.queryByText("Invite sent to someone else.")).toBeNull();
    });
  });
});

describe("Invite member", () => {
  const HOUSEHOLD = "f0000000-0000-0000-0000-000000000001";
  beforeEach(() => b.churchHouseholds.mockResolvedValue([{ id: HOUSEHOLD, family_name: "Sampleton" }]));

  it("checks the fields as the web does before sending anything", async () => {
    await render(<InvitePerson />);
    await fireEvent.press(screen.getByLabelText("Send invite"));
    expect(screen.getByText("Enter an email address.")).toBeTruthy();
    expect(b.invitePerson).not.toHaveBeenCalled();
  });

  it("sends the invite with the household chosen, then clears the form", async () => {
    b.invitePerson.mockResolvedValue({ ok: true });
    pickFrom("Sampleton", "Child");
    await render(<InvitePerson />);
    expect(screen.queryByTestId("relationship-choice")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("invite-email"), " Nora@Example.test ");
    await fireEvent.changeText(screen.getByTestId("invite-first-name"), "nora");
    await fireEvent.changeText(screen.getByTestId("invite-last-name"), "testwell");
    await fireEvent.press(await screen.findByLabelText("Household, No household"));
    expect(screen.getByText("Choose Child for someone who lives with their parents, whatever their age.")).toBeTruthy();
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    await fireEvent.press(screen.getByLabelText("Send invite"));
    expect(screen.getByText("Choose their relationship.")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Choose their relationship.");
    expect(b.invitePerson).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Relationship, Choose a relationship"));
    await fireEvent.press(screen.getByLabelText("Send invite"));
    expect(b.invitePerson).toHaveBeenCalledWith({
      email: "nora@example.test",
      firstName: "Nora",
      lastName: "Testwell",
      householdId: HOUSEHOLD,
      relationship: "child",
    });
    expect(await screen.findByText("Invite sent to nora@example.test.")).toBeTruthy();
    expect(screen.getByTestId("invite-email").props.value).toBe("");
    expect(screen.queryByTestId("relationship-choice")).toBeNull();
  });

  it("clears the relationship when the household goes back to No household", async () => {
    pickFrom("Sampleton", "Child");
    await render(<InvitePerson />);
    await fireEvent.press(await screen.findByLabelText("Household, No household"));
    await fireEvent.press(screen.getByLabelText("Relationship, Choose a relationship"));
    pickFrom("No household");
    await fireEvent.press(screen.getByLabelText("Household, Sampleton"));
    expect(screen.queryByTestId("relationship-choice")).toBeNull();
    pickFrom("Sampleton");
    await fireEvent.press(screen.getByLabelText("Household, No household"));
    expect(screen.getByLabelText("Relationship, Choose a relationship")).toBeTruthy();
  });

  it("puts the route's messages under their fields, and the daily limit at the top", async () => {
    b.invitePerson.mockResolvedValueOnce({ ok: false, message: null, fieldErrors: { email: "This email already has an account. No invite was sent." } });
    await render(<InvitePerson />);
    await fireEvent.changeText(screen.getByTestId("invite-email"), "ann@example.test");
    await fireEvent.changeText(screen.getByTestId("invite-first-name"), "Ann");
    await fireEvent.changeText(screen.getByTestId("invite-last-name"), "Lee");
    await fireEvent.press(screen.getByLabelText("Send invite"));
    expect(await screen.findByText("This email already has an account. No invite was sent.")).toBeTruthy();
    b.invitePerson.mockResolvedValueOnce({ ok: false, message: "The invite wasn't sent. Your church may have reached its daily email limit. Try again later." });
    await fireEvent.press(screen.getByLabelText("Send invite"));
    expect(await screen.findByText("The invite wasn't sent. Your church may have reached its daily email limit. Try again later.")).toBeTruthy();
  });

  it("can still send when the households couldn't be read", async () => {
    b.churchHouseholds.mockRejectedValue(new Error("offline"));
    await render(<InvitePerson />);
    expect(await screen.findByText("Couldn’t load households. You can still send the invite and add a household later.")).toBeTruthy();
  });
});

describe("Edit member", () => {
  const records = { settings: {}, values: {}, notice: null } as never;
  beforeEach(() => {
    b.churchHouseholds.mockResolvedValue([{ id: "f1", family_name: "Sampleton" }]);
    b.ownProfileRecords.mockResolvedValue(records);
    b.householdsWithPrimary.mockResolvedValue([]);
  });

  describe("the Family card", () => {
    const row = {
      id: "l1",
      person_id: "p9",
      person_is: "parent" as const,
      first_name: "Ruth",
      last_name: "Faker",
      preferred_name: null,
      suffix: null,
      avatar_url: null,
      gender: null,
      has_login: true,
    };

    it("only lists and removes for a member with an account", async () => {
      b.churchMember.mockResolvedValue(detail());
      b.memberFamily.mockResolvedValue([{ ...row, kind: "link" }]);
      b.removeFamily.mockResolvedValue({ ok: true });
      const alert = answerAlerts("Remove");
      await render(<EditMember memberId="p1" />);
      expect(await screen.findByText("Ruth Faker")).toBeTruthy();
      expect(b.memberFamily).toHaveBeenCalledWith("p1");
      expect(screen.queryByTestId("add-family")).toBeNull();
      await fireEvent.press(screen.getByTestId("family-remove-l1"));
      expect(alert).toHaveBeenCalledWith(
        "Remove this family link?",
        "Ann Lee and Ruth Faker no longer show as family. Neither is told.",
        expect.any(Array),
      );
      await waitFor(() => expect(b.removeFamily).toHaveBeenCalledWith("l1"));
      expect(b.saveChurchMember).not.toHaveBeenCalled();
    });

    it("adds and answers for a member without an account", async () => {
      b.churchMember.mockResolvedValue(detail({ hasLogin: false, email: null }));
      b.memberFamily.mockResolvedValue([{ ...row, id: "r1", kind: "got", person_is: "child" }]);
      b.acceptFamily.mockResolvedValue({ ok: true });
      await render(<EditMember memberId="p1" />);
      expect(await screen.findByText("Ruth Faker says Ann is their parent.")).toBeTruthy();
      await fireEvent.press(screen.getByTestId("family-accept-r1"));
      expect(await screen.findByText("Request accepted.")).toBeTruthy();
      await fireEvent.press(screen.getByTestId("add-family"));
      expect(mockPush).toHaveBeenCalledWith("/profile/add-family?member=p1");
    });

    it("asks before a decline, and says it was declined", async () => {
      b.churchMember.mockResolvedValue(detail({ hasLogin: false, email: null }));
      b.memberFamily.mockResolvedValue([{ ...row, id: "r1", kind: "got", person_is: "child" }]);
      b.declineFamily.mockResolvedValue({ ok: true });
      const alert = answerAlerts("Decline request");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByTestId("family-decline-r1"));
      expect(alert).toHaveBeenCalledWith(
        "Decline Ruth Faker's request?",
        "Ruth Faker isn't told, and can't ask Ann again.",
        expect.any(Array),
      );
      expect(await screen.findByText("Request declined.")).toBeTruthy();
      expect(b.declineFamily).toHaveBeenCalledWith("r1");
      expect(b.acceptFamily).not.toHaveBeenCalled();
    });

    it("cancels a request made for them", async () => {
      b.churchMember.mockResolvedValue(detail({ hasLogin: false, email: null }));
      b.memberFamily.mockResolvedValue([{ ...row, id: "r2", kind: "sent" }]);
      b.cancelFamily.mockResolvedValue({ ok: true });
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByTestId("family-cancel-r2"));
      await waitFor(() => expect(b.cancelFamily).toHaveBeenCalledWith("r2"));
      expect(b.removeFamily).not.toHaveBeenCalled();
    });

    it("offers no Add family for someone pending", async () => {
      b.churchMember.mockResolvedValue(detail({ hasLogin: false, email: null, role: "pending" }));
      await render(<EditMember memberId="p1" />);
      expect(await screen.findByText("No family added.")).toBeTruthy();
      expect(screen.queryByTestId("add-family")).toBeNull();
    });
  });

  it("requires an email of someone who can sign in", async () => {
    b.churchMember.mockResolvedValue(detail());
    await render(<EditMember memberId="p1" />);
    await fireEvent.changeText(await screen.findByTestId("profile-email"), "");
    await fireEvent.press(screen.getByText("Save profile"));
    expect(screen.getByText("Enter an email address.")).toBeTruthy();
    expect(b.saveChurchMember).not.toHaveBeenCalled();
  });

  it("saves only what changed, the email and household included", async () => {
    b.churchMember.mockResolvedValue(detail());
    b.saveChurchMember.mockResolvedValue({ ok: true });
    pickFrom("Sampleton", "Spouse");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<EditMember memberId="p1" />);
    await fireEvent.changeText(await screen.findByTestId("profile-email"), "Ann.New@Example.test");
    await fireEvent.press(screen.getByLabelText("Household, No household"));
    await fireEvent.press(screen.getByLabelText("Relationship, Choose a relationship"));
    await fireEvent.press(screen.getByText("Save profile"));
    await waitFor(() =>
      expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", { email: "ann.new@example.test", family_id: "f1", relationship: "spouse" }),
    );
    expect(alert).toHaveBeenCalledWith("Profile saved.");
    expect(mockBack).toHaveBeenCalled();
  });

  it("puts an address someone else uses under the Email field", async () => {
    b.churchMember.mockResolvedValue(detail());
    b.saveChurchMember.mockResolvedValue({ ok: false, message: "Someone in this church already uses that email.", field: "email" });
    await render(<EditMember memberId="p1" />);
    await fireEvent.changeText(await screen.findByTestId("profile-email"), "taken@example.test");
    await fireEvent.press(screen.getByText("Save profile"));
    expect(await screen.findByText("Someone in this church already uses that email.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("rereads the signed-in member only after saving their own profile", async () => {
    b.churchMember.mockResolvedValue(detail());
    b.saveChurchMember.mockResolvedValue({ ok: true });
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockReload.mockClear();
    const other = await render(<EditMember memberId="p1" />);
    await fireEvent.changeText(await screen.findByTestId("profile-email"), "ann.new@example.test");
    await fireEvent.press(screen.getByText("Save profile"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockReload).not.toHaveBeenCalled();
    await other.unmount();
    await render(<EditMember memberId="me" />);
    await fireEvent.changeText(await screen.findByTestId("profile-email"), "admin.new@example.test");
    await fireEvent.press(screen.getByText("Save profile"));
    await waitFor(() => expect(mockReload).toHaveBeenCalled());
  });

  it("never writes back an email or household changed elsewhere while the form was open", async () => {
    const church = { birth_month: 4, birth_day: 2, birth_year: null };
    b.ownProfileRecords.mockResolvedValue({ settings: {}, values: { birthday: { state: "changed", churchValue: church } }, notice: null } as never);
    b.churchMember.mockResolvedValueOnce(detail());
    b.churchMember.mockResolvedValue(detail({ email: "elsewhere@example.test", profile: { ...detail().profile, family_id: "f1" } }));
    b.saveChurchMember.mockResolvedValue({ ok: true });
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<EditMember memberId="p1" />);
    // Restoring the church's value rereads the member, without remounting the form.
    await fireEvent.press(await screen.findByText(/church’s value|church's value/));
    await waitFor(() => expect(b.churchMember).toHaveBeenCalledTimes(2));
    await act(async () => {});
    b.saveChurchMember.mockClear();
    await fireEvent.press(screen.getByText("Save profile"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveChurchMember).not.toHaveBeenCalled();
  });

  describe("the relationship of a member with an account", () => {
    const FIVE = ["Child", "Spouse", "Parent", "Sibling", "Other", "Cancel"];
    const inHousehold = (relationship: string, family_id: string | null = "f1") =>
      b.churchMember.mockResolvedValue(detail({ profile: { ...detail().profile, family_id, relationship } as OwnProfile }));
    const save = () => fireEvent.press(screen.getByText("Save profile"));
    beforeEach(() => {
      b.saveChurchMember.mockResolvedValue({ ok: true });
      jest.spyOn(Alert, "alert").mockImplementation(() => {});
    });

    it("isn't asked for outside a household", async () => {
      b.churchMember.mockResolvedValue(detail());
      await render(<EditMember memberId="p1" />);
      expect(await screen.findByLabelText("Household, No household")).toBeTruthy();
      expect(screen.queryByTestId("relationship-choice")).toBeNull();
    });

    it("changes Primary to Child on its own, and never asks about a listed person", async () => {
      inHousehold("primary");
      const sheet = pickFrom("Child");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Relationship, Primary"));
      expect(sheet.mock.calls[0][0].options).toEqual(["Primary", ...FIVE]);
      await save();
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", { relationship: "child" }));
      expect(b.adminHousehold).not.toHaveBeenCalled();
    });

    it("clears for another household, and comes back with the saved one", async () => {
      b.churchHouseholds.mockResolvedValue([
        { id: "f1", family_name: "Sampleton" },
        { id: "f2", family_name: "Okafor" },
      ]);
      inHousehold("sibling");
      pickFrom("Okafor");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Household, Sampleton"));
      expect(screen.getByLabelText("Relationship, Choose a relationship")).toBeTruthy();
      await save();
      expect(screen.getByText("Choose their relationship.")).toBeTruthy();
      expect(b.saveChurchMember).not.toHaveBeenCalled();
      pickFrom("Sampleton");
      await fireEvent.press(screen.getByLabelText("Household, Okafor"));
      expect(screen.getByLabelText("Relationship, Sibling")).toBeTruthy();
    });

    it.each([
      ["offers Primary where nobody else with an account is", [], ["Primary", ...FIVE]],
      ["offers the five where someone else is", ["f1"], FIVE],
    ])("%s", async (_name, taken, options) => {
      b.householdsWithPrimary.mockResolvedValue(taken);
      inHousehold("child");
      const sheet = pickFrom("Cancel");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Relationship, Child"));
      expect(sheet.mock.calls[0][0].options).toEqual(options);
      expect(b.householdsWithPrimary).toHaveBeenCalledWith(admin, "p1");
    });
  });

  describe("a member without an account", () => {
    const listing = (id: string, over: Partial<ListedPerson> = {}): ListedPerson => ({
      id,
      first_name: "Ann",
      last_name: "Lee",
      preferred_name: null,
      relationship: "child",
      birth_month: 5,
      birth_day: 3,
      birth_year: null,
      claimed_profile_id: null,
      listed_as_adult: false,
      ...over,
    });
    const listed = (...people: ListedPerson[]) => b.adminHousehold.mockResolvedValue({ household: {}, people } as never);
    const member = (over: object = {}) => detail({ hasLogin: false, email: null, profile: { ...detail().profile, ...over } });
    async function choose() {
      pickFrom("Sampleton", "Child");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Household, No household"));
      await fireEvent.press(screen.getByLabelText("Relationship, Choose a relationship"));
    }
    const save = () => fireEvent.press(screen.getByText("Save profile"));
    const dismissSheet = () => {
      let node: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId("same-person");
      while (node && !node.props.onDismiss) node = node.parent;
      return node?.props.onDismiss as () => void;
    };

    beforeEach(() => {
      b.churchMember.mockResolvedValue(member());
      b.saveChurchMember.mockResolvedValue({ ok: true });
      listed();
    });

    it("needs no email, and is asked for a relationship only once in a household", async () => {
      pickFrom("Sampleton");
      await render(<EditMember memberId="p1" />);
      expect(await screen.findByLabelText("Email")).toBeTruthy();
      expect(screen.queryByTestId("relationship-choice")).toBeNull();
      await fireEvent.press(screen.getByLabelText("Household, No household"));
      // Every new member is stored as Primary, which must not show as their relationship.
      expect(screen.getByLabelText("Relationship, Choose a relationship")).toBeTruthy();
    });

    it("saves nothing until the relationship is chosen", async () => {
      pickFrom("Sampleton");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Household, No household"));
      await save();
      expect(screen.getByText("Choose their relationship.")).toBeTruthy();
      expect(b.adminHousehold).not.toHaveBeenCalled();
      expect(b.saveChurchMember).not.toHaveBeenCalled();
    });

    it("saves the household and relationship together when the household lists no one of that name", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      listed(listing("l1", { first_name: "Sam" }), listing("l2", { claimed_profile_id: "p9" }));
      await choose();
      await save();
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", { family_id: "f1", relationship: "child" }));
      expect(alert.mock.calls).toEqual([["Profile saved."]]);
    });

    it("offers Primary only where it is already saved, and shows the saved relationship", async () => {
      b.churchMember.mockResolvedValue(member({ family_id: "f1", relationship: "primary" }));
      const sheet = pickFrom("Parent");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Relationship, Primary"));
      expect(sheet.mock.calls[0][0].options[0]).toBe("Primary");
      expect(b.householdsWithPrimary).not.toHaveBeenCalled();
      await save();
      // They stay in the household, so nothing is asked.
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", { relationship: "parent" }));
      expect(b.adminHousehold).not.toHaveBeenCalled();
    });

    it("takes them out without touching the relationship", async () => {
      jest.spyOn(Alert, "alert").mockImplementation(() => {});
      b.churchMember.mockResolvedValue(member({ family_id: "f1", relationship: "child" }));
      pickFrom("No household");
      await render(<EditMember memberId="p1" />);
      await fireEvent.press(await screen.findByLabelText("Household, Sampleton"));
      await save();
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", { family_id: null }));
    });

    it("saves nothing when who the household lists can't be read", async () => {
      b.adminHousehold.mockRejectedValue(new Error("offline"));
      await choose();
      await save();
      expect(await screen.findByText("Couldn't save the profile. Try again.")).toBeTruthy();
      expect(b.saveChurchMember).not.toHaveBeenCalled();
    });

    it("ties them to the person the household lists when they are the same", async () => {
      listed(listing("l1"));
      const alert = answerAlerts("Same person");
      await choose();
      await save();
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", {}, { listingId: "l1", householdId: "f1", relationship: "child" }));
      expect(alert.mock.calls[0].slice(0, 2)).toEqual([
        "Is this the same Ann?",
        "Ann Lee is already listed in the household named Sampleton without an account. If this is the same person, they show once, with the details on this profile. Nothing is deleted.",
      ]);
      expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(["Same person", "Different person", "Cancel"]);
      await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Profile saved. Ann is listed once in the household."));
    });

    it("matches and names them by the name being saved, not the saved one", async () => {
      listed(listing("l1", { first_name: "Theo", last_name: "Marsh" }), listing("old"));
      const alert = answerAlerts("Same person");
      await choose();
      await fireEvent.changeText(screen.getByLabelText("First name *"), "Theodore");
      await fireEvent.changeText(screen.getByLabelText("Last name"), "Marsh");
      await fireEvent.changeText(screen.getByLabelText("Preferred name"), "Theo");
      await save();
      await waitFor(() =>
        expect(b.saveChurchMember).toHaveBeenCalledWith(
          admin,
          "p1",
          { first_name: "Theodore", last_name: "Marsh", preferred_name: "Theo" },
          { listingId: "l1", householdId: "f1", relationship: "child" },
        ),
      );
      expect(alert.mock.calls[0][0]).toBe("Is this the same Theo?");
      expect(alert.mock.calls[0][1]).toMatch(/^Theo Marsh is already listed/);
      await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Profile saved. Theodore is listed once in the household."));
    });

    it("saves both for a different person, and nothing for Cancel", async () => {
      listed(listing("l1"));
      answerAlerts("Cancel");
      await choose();
      await save();
      await waitFor(() => expect(screen.getByLabelText("Save profile").props.accessibilityState).toMatchObject({ busy: false }));
      expect(b.saveChurchMember).not.toHaveBeenCalled();
      expect(mockBack).not.toHaveBeenCalled();
      jest.mocked(Alert.alert).mockRestore();
      answerAlerts("Different person");
      await save();
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", { family_id: "f1", relationship: "child" }));
    });

    it("asks which one when the household lists two people of that name", async () => {
      listed(listing("l1"), listing("l2", { relationship: "sibling", birth_month: null, birth_day: null }));
      jest.spyOn(Alert, "alert").mockImplementation(() => {});
      await choose();
      await save();
      expect(await screen.findByText(/^More than one person in the household named Sampleton/)).toBeTruthy();
      expect(screen.getByLabelText("Same person").props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByLabelText("Ann Lee, Sibling"));
      expect(screen.getByLabelText("Ann Lee, Child, May 3")).toBeTruthy();
      const dismissed = dismissSheet();
      await fireEvent.press(screen.getByLabelText("Same person"));
      await act(async () => dismissed());
      await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledWith(admin, "p1", {}, { listingId: "l2", householdId: "f1", relationship: "child" }));
    });
  });
});

describe("Home's To do for a church admin", () => {
  const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
  const withGroup = (viewer: Viewer, onOpen = jest.fn()) =>
    render(
      <GroupContext.Provider value={{ viewer, group }}>
        <ToDo onOpen={onOpen} />
      </GroupContext.Provider>,
    );

  it("lists the church's waiting requests first, opening Requests with the menu beneath", async () => {
    b.groupToDo.mockResolvedValue([]);
    const onOpen = jest.fn();
    await withGroup(admin, onOpen);
    await fireEvent.press(await screen.findByLabelText("Church requests, 3 requests waiting."));
    expect(onOpen).toHaveBeenCalledWith({ app: "/profile/admin/requests", anchored: true });
  });

  it("shows no church row when nothing is waiting or the count failed, and keeps the group's rows", async () => {
    b.groupToDo.mockResolvedValue([]);
    b.churchRequestsWaiting.mockResolvedValue(0);
    await withGroup(admin);
    await waitFor(() => expect(b.churchRequestsWaiting).toHaveBeenCalled());
    expect(screen.queryByText("Church requests")).toBeNull();
  });

  it("never counts the church's requests for a member", async () => {
    b.groupToDo.mockResolvedValue([]);
    await withGroup(member);
    await waitFor(() => expect(b.groupToDo).toHaveBeenCalled());
    expect(b.churchRequestsWaiting).not.toHaveBeenCalled();
    expect(screen.queryByText("Church requests")).toBeNull();
  });
});
