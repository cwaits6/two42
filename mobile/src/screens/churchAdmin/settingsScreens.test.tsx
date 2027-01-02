import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import type { ChurchSettings } from "@/data/churchSettingsBackend";
import type { Viewer } from "@/data/types";
import { messagesSettingSaved } from "@/screens/messages/messagesAnswer";
import { backend } from "@/services";

import { ChurchSettingsScreen } from "./ChurchSettingsScreen";
import { pickCsvFile } from "./csvFile";
import { ImportMembers } from "./ImportMembers";
import { TimeZonePicker } from "./TimeZonePicker";
import { UsageScreen } from "./UsageScreen";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockViewer: Viewer;
let mockParams: Record<string, string> = {};
type SearchBarOptions = { onChangeText?: (event: { nativeEvent: { text: string } }) => void; ref?: { current: unknown } };
let mockScreenOptions: { gestureEnabled?: boolean; headerBackVisible?: boolean; headerSearchBarOptions?: SearchBarOptions } = {};
const mockReloadMember = jest.fn();
let mockFocus: () => void = () => {};

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, accessibilityLabel, disabled }: { children?: string; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean }) => (
      <Text accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
        {children ?? accessibilityLabel}
      </Text>
    ),
  });
  return {
    Stack: {
      Screen: ({ options }: { options?: typeof mockScreenOptions }) => {
        mockScreenOptions = options ?? {};
        return null;
      },
      Toolbar,
    },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (effect: () => void) => {
      mockFocus = effect;
    },
  };
});
jest.mock("@/member/MemberContext", () => ({ useViewer: () => mockViewer, useMember: () => ({ viewer: mockViewer, groups: [], reload: mockReloadMember, refreshing: false }) }));
jest.mock("@/screens/messages/messagesAnswer", () => ({ messagesSettingSaved: jest.fn() }));
jest.mock("./csvFile", () => ({ pickCsvFile: jest.fn() }));
jest.mock("@/services", () => ({
  backend: {
    churchSettings: jest.fn(),
    saveDirectoryVisibility: jest.fn(),
    saveGroupDiscovery: jest.fn(),
    saveGroupCreationPolicy: jest.fn(),
    saveStewardsCanManage: jest.fn(),
    saveInviteLinkPolicy: jest.fn(),
    saveMessagesEnabled: jest.fn(),
    saveTimeZone: jest.fn(),
    savePrayerRetention: jest.fn(),
    churchUsage: jest.fn(),
    churchMemberEmails: jest.fn(),
    inviteBulk: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const pick = jest.mocked(pickCsvFile);
const base = { orgId: "o1", setupCompleted: true, firstName: null, preferredName: null, lastName: null, suffix: null, timeZone: "America/Chicago", churchName: null };
const admin = { ...base, userId: "me", role: "admin" } as Viewer;
const alert = jest.spyOn(Alert, "alert");

const settings = (over: Partial<ChurchSettings> = {}): ChurchSettings => ({
  directoryOrgWide: false,
  groups: { discoveryOn: true, policy: "approval", inviteLinks: "join" },
  stewardsCanManage: true,
  timeZone: "America/Chicago",
  prayerRetention: "off",
  messagesOn: true,
  failed: {},
  ...over,
});

/** Shows Church settings again, as coming back from the time zone list does; the second focus reads it again. */
async function comeBack() {
  await act(async () => {
    mockFocus();
    mockFocus();
  });
}

/** Presses the alert button with this label, from the latest alert. */
async function answer(label: string) {
  const buttons = (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  await act(async () => buttons.find((button) => button.text === label)?.onPress?.());
}

beforeEach(() => {
  jest.clearAllMocks();
  mockViewer = admin;
  mockParams = {};
  alert.mockImplementation(() => {});
});

describe("only church admins", () => {
  const pages: [string, () => React.JSX.Element][] = [
    ["Church settings", () => <ChurchSettingsScreen />],
    ["Usage", () => <UsageScreen />],
    ["Import members", () => <ImportMembers />],
    ["Time zone", () => <TimeZonePicker />],
  ];
  it.each(pages.flatMap(([name, page]) => (["member", "leader"] as const).map((role) => [name, role, page] as const)))(
    "turns away from %s a %s, without reading anything",
    async (_name, role, page) => {
      mockViewer = { ...base, userId: "m1", role } as Viewer;
      await render(page());
      expect(screen.getByText("Redirect to /profile")).toBeTruthy();
      for (const read of [b.churchSettings, b.churchUsage, b.churchMemberEmails]) expect(read).not.toHaveBeenCalled();
    },
  );
});

describe("Church settings", () => {
  it("shows the web's sections and settings, with no email or church records entries", async () => {
    b.churchSettings.mockResolvedValue(settings({ prayerRetention: 12 }));
    await render(<ChurchSettingsScreen />);
    expect(await screen.findByText("Directory")).toBeTruthy();
    const headings = screen.getAllByRole("header").map((heading) => heading.props.children);
    expect(headings).toEqual(["Directory", "Groups", "Roles", "Giving", "Events", "Prayer requests", "Messages"]);
    expect(screen.getByLabelText("Time zone, Central Time (Chicago)")).toBeTruthy();
    expect(screen.getByText("A member asks for a group. A church admin approves it.")).toBeTruthy();
    expect(screen.getByLabelText("Delete after 1 year").props.accessibilityState.selected).toBe(true);
    expect(screen.queryByText(/Email sending domain|Church records|Branding/)).toBeNull();
  });

  it("saves a switch as it changes and says so", async () => {
    b.churchSettings.mockResolvedValue(settings());
    b.saveDirectoryVisibility.mockResolvedValue({ ok: true });
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Directory visible to the whole church"), "valueChange", true);
    expect(b.saveDirectoryVisibility).toHaveBeenCalledWith(admin, true);
    expect(await screen.findByText("Members can now see everyone in the church.")).toBeTruthy();
  });

  it("puts a refused switch back and says why in an alert", async () => {
    b.churchSettings.mockResolvedValue(settings());
    b.saveStewardsCanManage.mockResolvedValue({ ok: false, message: "Couldn't update the setting. Try again." });
    await render(<ChurchSettingsScreen />);
    const giving = await screen.findByLabelText("Members can add their own funds");
    await fireEvent(giving, "valueChange", false);
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't update the setting. Try again."));
    expect(screen.getByLabelText("Members can add their own funds").props.value).toBe(true);
  });

  it("saves who can add groups and shows that choice's description", async () => {
    // The read after the save finds the choice saved.
    b.churchSettings.mockResolvedValueOnce(settings()).mockResolvedValue(settings({ groups: { discoveryOn: true, policy: "admins", inviteLinks: "join" } }));
    b.saveGroupCreationPolicy.mockResolvedValue({ ok: true });
    await render(<ChurchSettingsScreen />);
    await fireEvent.press(await screen.findByLabelText("Church admins only"));
    expect(b.saveGroupCreationPolicy).toHaveBeenCalledWith(admin, "admins");
    expect(await screen.findByText("Only church admins add groups.")).toBeTruthy();
    expect(screen.getByText("Only church admins can add groups now.")).toBeTruthy();
  });

  it("saves what invite links do, in the web's words", async () => {
    b.churchSettings
      .mockResolvedValueOnce(settings())
      .mockResolvedValue(settings({ groups: { discoveryOn: true, policy: "approval", inviteLinks: "ask_admin" } }));
    b.saveInviteLinkPolicy.mockResolvedValue({ ok: true });
    await render(<ChurchSettingsScreen />);
    expect((await screen.findByLabelText("Join right away")).props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByLabelText("Ask a church admin first"));
    expect(b.saveInviteLinkPolicy).toHaveBeenCalledWith(admin, "ask_admin");
    expect(await screen.findByText("People who open an invite link now wait for a church admin.")).toBeTruthy();
    expect(screen.getByText("Someone new who opens an invite link waits in Requests until a church admin approves them.")).toBeTruthy();
  });

  it("opens Role changes in the app", async () => {
    b.churchSettings.mockResolvedValue(settings());
    await render(<ChurchSettingsScreen />);
    await fireEvent.press(await screen.findByLabelText("Role changes"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/role-changes");
  });

  it("turns Messages off without asking, and tells the Messages tab once it is saved", async () => {
    b.churchSettings.mockResolvedValueOnce(settings()).mockResolvedValue(settings({ messagesOn: false }));
    let finish: (result: { ok: true }) => void = () => {};
    b.saveMessagesEnabled.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Messages"), "valueChange", false);
    expect(alert).not.toHaveBeenCalled();
    expect(messagesSettingSaved).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true }));
    expect(b.saveMessagesEnabled).toHaveBeenCalledWith(admin, false);
    expect(messagesSettingSaved).toHaveBeenCalledWith(admin, false);
    expect(await screen.findByText("Messages are now off.")).toBeTruthy();
  });

  it("leaves the Messages tab alone when the save is refused", async () => {
    b.churchSettings.mockResolvedValue(settings({ messagesOn: false }));
    b.saveMessagesEnabled.mockResolvedValue({ ok: false, message: "Couldn't update the setting. Try again." });
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Messages"), "valueChange", true);
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't update the setting. Try again."));
    expect(messagesSettingSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Messages").props.value).toBe(false);
  });

  it("asks before a prayer request period, in the web's words, and saves only when agreed", async () => {
    b.churchSettings.mockResolvedValue(settings());
    b.savePrayerRetention.mockResolvedValue({ ok: true });
    await render(<ChurchSettingsScreen />);
    await fireEvent.press(await screen.findByLabelText("Delete after 6 months"));
    expect(alert.mock.calls[0][0]).toBe("Delete prayer requests after 6 months?");
    expect(alert.mock.calls[0][1]).toContain("can't be brought back");
    await answer("Cancel");
    expect(b.savePrayerRetention).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Delete after 6 months"));
    await answer("Delete after 6 months");
    await waitFor(() => expect(b.savePrayerRetention).toHaveBeenCalledWith(admin, 6));
    expect(await screen.findByText("Prayer requests will be deleted after 6 months.")).toBeTruthy();
  });

  it("does nothing when the period in force is picked again", async () => {
    b.churchSettings.mockResolvedValue(settings());
    await render(<ChurchSettingsScreen />);
    await fireEvent.press(await screen.findByLabelText("Keep prayer requests"));
    expect(alert).not.toHaveBeenCalled();
    expect(b.savePrayerRetention).not.toHaveBeenCalled();
  });

  it("keeps a save's guard when a refresh lands during it, takes up the refresh elsewhere, then reads again", async () => {
    b.churchSettings
      .mockResolvedValueOnce(settings())
      .mockResolvedValueOnce(settings({ stewardsCanManage: false }))
      .mockResolvedValueOnce(settings({ directoryOrgWide: true, stewardsCanManage: false }));
    let finish: (result: { ok: true }) => void = () => {};
    b.saveDirectoryVisibility.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Directory visible to the whole church"), "valueChange", true);
    // The refresh may have been read before the write landed, so it still says off.
    await comeBack();
    await waitFor(() => expect(screen.getByLabelText("Members can add their own funds").props.value).toBe(false));
    const directory = screen.getByLabelText("Directory visible to the whole church");
    expect(directory.props.value).toBe(true);
    expect(directory.props.accessibilityState?.disabled ?? directory.props.disabled).toBe(true);
    await fireEvent(directory, "valueChange", false);
    expect(b.saveDirectoryVisibility).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true }));
    expect(await screen.findByText("Members can now see everyone in the church.")).toBeTruthy();
    await waitFor(() => expect(b.churchSettings).toHaveBeenCalledTimes(3));
    expect(screen.getByLabelText("Directory visible to the whole church").props.value).toBe(true);
  });

  it("shows a change another church admin made while a save was running, once that save settles", async () => {
    b.churchSettings
      .mockResolvedValueOnce(settings())
      .mockResolvedValueOnce(settings({ directoryOrgWide: false }))
      .mockResolvedValueOnce(settings({ directoryOrgWide: false }));
    let finish: (result: { ok: true }) => void = () => {};
    b.saveDirectoryVisibility.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Directory visible to the whole church"), "valueChange", true);
    await comeBack();
    await act(async () => finish({ ok: true }));
    await waitFor(() => expect(b.churchSettings).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByLabelText("Directory visible to the whole church").props.value).toBe(false));
  });

  it("takes up a later read even when it matches the value before a save", async () => {
    b.churchSettings
      .mockResolvedValueOnce(settings())
      .mockResolvedValueOnce(settings({ directoryOrgWide: true }))
      .mockResolvedValueOnce(settings({ directoryOrgWide: false }));
    b.saveDirectoryVisibility.mockResolvedValue({ ok: true });
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Directory visible to the whole church"), "valueChange", true);
    expect(await screen.findByText("Members can now see everyone in the church.")).toBeTruthy();
    await waitFor(() => expect(b.churchSettings).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Directory visible to the whole church").props.value).toBe(true);
    await comeBack();
    await waitFor(() => expect(screen.getByLabelText("Directory visible to the whole church").props.value).toBe(false));
  });

  it("finishes a save quietly when a refresh took its section away", async () => {
    b.churchSettings.mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings({ directoryOrgWide: null, failed: { directory: "R1" } }));
    let finish: (result: { ok: false; message: string }) => void = () => {};
    b.saveDirectoryVisibility.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    await render(<ChurchSettingsScreen />);
    await fireEvent(await screen.findByLabelText("Directory visible to the whole church"), "valueChange", true);
    await comeBack();
    await waitFor(() => expect(screen.queryByLabelText("Directory visible to the whole church")).toBeNull());
    await act(async () => finish({ ok: false, message: "Couldn't change who can see the directory. Try again." }));
    expect(alert).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("opens the time zone list with the church's zone", async () => {
    b.churchSettings.mockResolvedValue(settings());
    await render(<ChurchSettingsScreen />);
    await fireEvent.press(await screen.findByLabelText("Time zone, Central Time (Chicago)"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/profile/admin/time-zone", params: { current: "America/Chicago" } });
  });

  it("shows a section that couldn't be read as failed, with the others in place", async () => {
    b.churchSettings.mockResolvedValue(settings({ stewardsCanManage: null, failed: { giving: "ref-1" } }));
    await render(<ChurchSettingsScreen />);
    expect(await screen.findByText(/load the giving setting/)).toBeTruthy();
    expect(screen.getByLabelText("Directory visible to the whole church")).toBeTruthy();
    expect(screen.queryByLabelText("Members can add their own funds")).toBeNull();
  });
});

describe("Time zone", () => {
  it("saves the picked zone and goes back", async () => {
    mockParams = { current: "America/Chicago" };
    b.saveTimeZone.mockResolvedValue({ ok: true });
    await render(<TimeZonePicker />);
    expect(screen.getByLabelText("Central Time (Chicago)").props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByLabelText("Eastern Time (New York)"));
    expect(b.saveTimeZone).toHaveBeenCalledWith(admin, "America/New_York");
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it("reads the viewer again once the zone is saved, so event times use it", async () => {
    mockParams = { current: "America/Chicago" };
    b.saveTimeZone.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, message: "Couldn't save the time zone. Try again." });
    const view = await render(<TimeZonePicker />);
    await fireEvent.press(screen.getByLabelText("Eastern Time (New York)"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockReloadMember).toHaveBeenCalledTimes(1);
    await view.unmount();
    await render(<TimeZonePicker />);
    await fireEvent.press(screen.getByLabelText("Eastern Time (New York)"));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(mockReloadMember).toHaveBeenCalledTimes(1);
  });

  it("clears the search field too when Clear search is pressed", async () => {
    mockParams = { current: "America/Chicago" };
    await render(<TimeZonePicker />);
    const field = { clearText: jest.fn() };
    const search = mockScreenOptions.headerSearchBarOptions!;
    search.ref!.current = field;
    await act(async () => search.onChangeText?.({ nativeEvent: { text: "nowhere at all" } }));
    expect(screen.getByText("No time zones match that search.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Clear search"));
    expect(field.clearText).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Eastern Time (New York)")).toBeTruthy();
  });

  it("offers no way back while the save runs, so finishing it never leaves Church settings too", async () => {
    mockParams = { current: "America/Chicago" };
    let finish: (result: { ok: true }) => void = () => {};
    b.saveTimeZone.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<TimeZonePicker />);
    expect(mockScreenOptions).toMatchObject({ gestureEnabled: true, headerBackVisible: true });
    await fireEvent.press(screen.getByLabelText("Eastern Time (New York)"));
    expect(mockScreenOptions).toMatchObject({ gestureEnabled: false, headerBackVisible: false });
    await act(async () => finish({ ok: true }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("doesn't go back when the page closed before its save finished", async () => {
    mockParams = { current: "America/Chicago" };
    let finish: (result: { ok: true }) => void = () => {};
    b.saveTimeZone.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const view = await render(<TimeZonePicker />);
    await fireEvent.press(screen.getByLabelText("Eastern Time (New York)"));
    await view.unmount();
    await act(async () => finish({ ok: true }));
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("stays and says so when the save is refused", async () => {
    mockParams = { current: "America/Chicago" };
    b.saveTimeZone.mockResolvedValue({ ok: false, message: "Couldn't save the time zone. Try again." });
    await render(<TimeZonePicker />);
    await fireEvent.press(screen.getByLabelText("Eastern Time (New York)"));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't save the time zone. Try again."));
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("Usage", () => {
  it("lists the church's pages most first, hiding small counts, and reads the chosen period", async () => {
    b.churchUsage.mockResolvedValue([
      { kind: "view", pattern: "/directory", total: 12 },
      { kind: "view", pattern: "/g/[groupId]", total: 40 },
      { kind: "view", pattern: "/admin", total: 2 },
    ]);
    await render(<UsageScreen />);
    expect(await screen.findByLabelText("/g/[groupId], 40")).toBeTruthy();
    expect(screen.getByLabelText("/admin, fewer than 5")).toBeTruthy();
    expect(screen.getByText("No errors in the last 30 days.")).toBeTruthy();
    expect(b.churchUsage).toHaveBeenLastCalledWith(admin, 30);
    await fireEvent.press(screen.getByText("Last 7 days"));
    await waitFor(() => expect(b.churchUsage).toHaveBeenLastCalledWith(admin, 7));
  });

  it("shows a failed read with its reference", async () => {
    const { ReadError } = jest.requireActual("@/data/backend");
    b.churchUsage.mockRejectedValue(new ReadError("ref-9"));
    await render(<UsageScreen />);
    expect(await screen.findByText(/load usage/)).toBeTruthy();
  });
});

describe("Import members", () => {
  const file = "Name,Email\nAna New,ana@example.com\nBo Joined,bo@example.com\nCy New,cy@example.com\n";

  async function chooseFile(text = file) {
    pick.mockResolvedValue({ kind: "picked", name: "people.csv", text });
    b.churchMemberEmails.mockResolvedValue(new Set(["bo@example.com"]));
    await render(<ImportMembers />);
    await fireEvent.press(screen.getByText("Choose a CSV file"));
    await screen.findByTestId("import-summary");
  }

  it("previews the file with who is new and who already joined, in the web's words", async () => {
    await chooseFile();
    expect(screen.getByTestId("import-summary").props.children.join("")).toBe("3 contacts found: 2 new, 1 already joined");
    expect(screen.getByText("Email column: Email")).toBeTruthy();
    expect(screen.getByLabelText("Bo Joined, bo@example.com, Already a member").props.accessibilityState).toEqual({ checked: false, disabled: true });
    expect(screen.getByTestId("import-selected").props.children.join("")).toBe("2 selected to invite.");
  });

  it("asks first, then sends once however often Send is tapped, and shows the web's result", async () => {
    await chooseFile();
    let finish: (value: { ok: true; sent: number; skipped: number; errors: string[] }) => void = () => {};
    b.inviteBulk.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await fireEvent.press(screen.getByText("Send"));
    await fireEvent.press(screen.getByText("Send"));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe("Send 2 invites?");
    await answer("Send 2 invites");
    await answer("Send 2 invites");
    expect(b.inviteBulk).toHaveBeenCalledTimes(1);
    expect(b.inviteBulk).toHaveBeenCalledWith(["ana@example.com", "cy@example.com"]);
    await act(async () => finish({ ok: true, sent: 1, skipped: 1, errors: [] }));
    expect(await screen.findByText("Invites sent to 1 member.")).toBeTruthy();
    expect(screen.getByText("1 skipped because they already joined or were already invited.")).toBeTruthy();
  });

  it("sends nothing when the church admin cancels", async () => {
    await chooseFile();
    await fireEvent.press(screen.getByText("Send"));
    await answer("Cancel");
    expect(b.inviteBulk).not.toHaveBeenCalled();
  });

  it("refuses more than a hundred without sending", async () => {
    const many = ["Email", ...Array.from({ length: 101 }, (_, i) => `p${i}@example.com`)].join("\n");
    await chooseFile(many);
    await fireEvent.press(screen.getByText("Send"));
    expect(alert).toHaveBeenCalledWith("Choose 100 people or fewer at a time. No invites were sent.");
    expect(b.inviteBulk).not.toHaveBeenCalled();
  });

  it("says why a file can't be read, with its columns", async () => {
    pick.mockResolvedValue({ kind: "picked", name: "people.csv", text: "Name,Phone\nAna,555\n" });
    await render(<ImportMembers />);
    await fireEvent.press(screen.getByText("Choose a CSV file"));
    expect(await screen.findByText("Couldn't find an email column. Name one column Email, then choose the file again.")).toBeTruthy();
    expect(screen.getByText("Columns in this file: Name, Phone")).toBeTruthy();
    expect(b.churchMemberEmails).not.toHaveBeenCalled();
  });

  it("refuses a file that isn't a CSV", async () => {
    pick.mockResolvedValue({ kind: "notCsv" });
    await render(<ImportMembers />);
    await fireEvent.press(screen.getByText("Choose a CSV file"));
    expect(await screen.findByText("Choose a file that ends in .csv.")).toBeTruthy();
  });

  it("shows nothing new when no members could be checked", async () => {
    pick.mockResolvedValue({ kind: "picked", name: "people.csv", text: file });
    b.churchMemberEmails.mockRejectedValue(new Error("down"));
    await render(<ImportMembers />);
    await fireEvent.press(screen.getByText("Choose a CSV file"));
    expect(await screen.findByText("Couldn't check who has already joined. Choose the file again.")).toBeTruthy();
    expect(screen.queryByTestId("import-summary")).toBeNull();
  });
});
