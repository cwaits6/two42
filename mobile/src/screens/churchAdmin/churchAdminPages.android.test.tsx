import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { Alert, BackHandler, StyleSheet, type AlertButton } from "react-native";

import { backend } from "@/services";
import { palette } from "@/theme/palette";
import { sheetRequest } from "@/ui/actionSheet.android";

import { drawn, drawnNow } from "../firstRunPages.testkit";
import { ADMIN, ADMIN_PAGES, answerReads, MEMBER, SAM } from "./adminPages.testkit";
import { HouseholdChoice } from "./HouseholdChoice";

const mockViewer = ADMIN;
let mockParams: Record<string, string> = {};
let mockWindow = { width: 360, height: 640, scale: 2, fontScale: 1 };
let mockOptions: {
  title?: string;
  headerTitle?: (props: { children: string }) => React.ReactElement;
  headerSearchBarOptions?: object;
} = {};
const mockBack = jest.fn();
jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("@/ui/KeyboardSpace", () => jest.requireActual("@/ui/KeyboardSpace.android"));
jest.mock("@/ui/actionSheet", () => jest.requireActual("@/ui/actionSheet.android"));
jest.mock("@/ui/AddFab", () => jest.requireActual("@/ui/AddFab.android"));
jest.mock("./dialog", () => jest.requireActual("./dialog.android"));
jest.mock("react-native-safe-area-context", () => {
  const insets = { top: 30, bottom: 48, left: 0, right: 0 };
  return {
    SafeAreaInsetsContext: jest.requireActual("react").createContext(insets),
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 360, height: 640 }),
  };
});
jest.mock("expo-router", () => {
  const { createElement } = jest.requireActual("react");
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children: unknown }) => children, {
    Button: ({ children, accessibilityLabel, disabled, onPress }: { children?: string; accessibilityLabel?: string; disabled?: boolean; onPress: () => void }) =>
      createElement(Text, { accessibilityLabel, onPress: disabled ? undefined : onPress }, children),
  });
  return {
    Stack: Object.assign(() => null, {
      Screen: ({ options }: { options: typeof mockOptions }) => {
        mockOptions = { ...mockOptions, ...options };
        return null;
      },
      Toolbar,
    }),
    Redirect: () => null,
    useFocusEffect: () => {},
    useIsFocused: () => true,
    useRouter: () => ({ push: jest.fn(), back: mockBack, dismissTo: jest.fn() }),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => mockWindow }));
jest.mock("expo-symbols", () => {
  const { createElement } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return { SymbolView: (props: object) => createElement(View, { testID: "symbol", ...props }), unstable_getMaterialSymbolSourceAsync: async () => null };
});
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/screens/pickPhoto", () => ({ pickSquareJpeg: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/member/MemberContext", () => ({
  useViewer: () => mockViewer,
  useMember: () => ({ viewer: mockViewer, groups: [{ groupId: "g1", name: "Group A" }], reload: jest.fn() }),
}));
jest.mock("./csvFile", () => ({ pickCsvFile: jest.fn() }));
jest.mock("@/services", () => {
  const held: Record<string, jest.Mock> = {};
  return { activeGroup: {}, backend: new Proxy(held, { get: (_backend, name: string) => (held[name] ??= jest.fn()) }) };
});

const b = jest.mocked(backend);
const mode = jest.spyOn(ReactNative, "useColorScheme");
const alert = jest.spyOn(Alert, "alert");

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockOptions = {};
  mockWindow = { width: 360, height: 640, scale: 2, fontScale: 1 };
  mode.mockReturnValue("light");
  alert.mockImplementation(() => {});
  sheetRequest.get()?.answer();
  answerReads();
});

async function open(name: string) {
  const { page, params = {}, reads, then } = ADMIN_PAGES.find(([known]) => known === name)![1];
  mockParams = params;
  reads?.();
  await drawn(page());
  await then?.();
}

type Drawn = ReturnType<typeof screen.container.queryAll>[number];
const styleOf = (view: Drawn) => StyleSheet.flatten(view.props.style) ?? {};
const above = (view: Drawn): Drawn[] => (view.parent ? [view.parent, ...above(view.parent)] : []);
const sameInBoth = new Set<string>(Object.values(palette.dark));
const lightOnly = Object.values(palette.light).filter((color) => !sameInBoth.has(color));

describe.each(ADMIN_PAGES.map(([name]) => name))("the Android %s page", (name) => {
  it("draws in dark with none of the light colors", async () => {
    mode.mockReturnValue("dark");
    await open(name);
    const lines = drawnNow();
    expect(lightOnly.filter((color) => lines.includes(color))).toEqual([]);
    expect(lines).toContain(palette.dark.paper);
  });

  it("has only targets at least 48 dp high, and 48 dp wide where the page does not stretch them", async () => {
    await open(name);
    const targets = screen.container.queryAll(
      (view) => ["button", "link", "tab", "checkbox"].includes(view.props.accessibilityRole) || view.type === "TextInput" || /switch/i.test(view.type),
    );
    for (const target of targets) {
      const { minHeight = 0, height = 0, minWidth = 0, width = 0, flexGrow, flexDirection } = styleOf(target);
      expect(Math.max(Number(minHeight), Number(height))).toBeGreaterThanOrEqual(48);
      // Boxes and rows are as wide as their card, and a tab as its own words and padding.
      if (flexGrow || flexDirection === "row" || target.type === "TextInput" || target.props.accessibilityRole === "tab") continue;
      expect(Math.max(Number(minWidth), Number(width))).toBeGreaterThanOrEqual(48);
    }
  });
});

it("names no color but the mode's in any church admin page, so a new page is readable in dark", () => {
  // Invite to two42 and Link to account live with the group's own pages that share them.
  const named = [__dirname, join(__dirname, "../memberAccount")]
    .flatMap((folder) => readdirSync(folder).map((file) => join(folder, file)))
    .filter((file) => /\.tsx?$/.test(file) && !/\.(test|testkit)\.tsx?$/.test(file))
    .filter((file) => /import \{[^}]*\bcolors\b[^}]*\} from "@\/theme\/tokens"/.test(readFileSync(file, "utf8")))
    .map((file) => basename(file));
  // Drawn on Home, which is still light in both modes.
  expect(named).toEqual(["ChurchToDoRow.tsx"]);
});

it("asks through showDialog on every church admin page, since Back closes no other alert", () => {
  const asking = readdirSync(__dirname)
    .filter((file) => /\.tsx?$/.test(file) && !/\.(test|testkit)\.tsx?$/.test(file))
    .filter((file) => /\bAlert\b/.test(readFileSync(join(__dirname, file), "utf8")));
  expect(asking.sort()).toEqual(["dialog.android.ts", "dialog.ts"]);
});

describe("what only an action or a wide window draws, in dark", () => {
  const drawnDark = (...colors: string[]) => {
    const lines = drawnNow();
    expect(lightOnly.filter((color) => lines.includes(color))).toEqual([]);
    for (const color of colors) expect(lines).toContain(color);
  };
  const { dark } = palette;
  beforeEach(() => mode.mockReturnValue("dark"));

  it.each([
    ["saved", { ok: true }, "Request approved.", dark.success, dark.successTint],
    ["failed", { ok: false, message: "Couldn't approve it. Try again." }, "Couldn't approve it. Try again.", dark.danger, dark.dangerTint],
  ])("is readable in a notice that says it %s", async (_how, answer, message, text, ground) => {
    b.approveAccessRequest.mockResolvedValue(answer as never);
    await open("requests");
    await fireEvent.press(screen.getByTestId("approve-a1"));
    expect(await screen.findByText(message)).toBeTruthy();
    drawnDark(text, ground);
  });

  it("is readable in an import's result", async () => {
    b.inviteBulk.mockResolvedValue({ ok: true, sent: 1, skipped: 1, errors: ["kim@example.com"] });
    await open("import members with a file");
    await fireEvent.press(screen.getByText("Send"));
    await act(async () => alert.mock.calls[0][2]![1].onPress!());
    expect(await screen.findByTestId("import-result")).toBeTruthy();
    drawnDark(dark.successTint, dark.danger);
  });

  it("is readable in the notes from the church's records on Edit member", async () => {
    b.ownProfileRecords.mockResolvedValue({
      settings: { phone_work: "locked" },
      values: {
        title: { state: "records", churchValue: { title: "Dr." } },
        phone_work: { state: "records", churchValue: { phone_work: "5555550100" } },
        phone_mobile: { state: "changed", churchValue: { phone_mobile: "5555550101" } },
      },
      noticeDue: false,
    } as never);
    await open("edit member");
    for (const note of ["From your church's records", "Managed by your church", "Changed in two42"]) {
      expect(StyleSheet.flatten(screen.getByText(note).props.style).color).toBe(dark.muted);
    }
    drawnDark();
  });

  it.each(["members", "households", "groups"])("is readable beside the list on %s turned sideways", async (name) => {
    mockWindow = { ...mockWindow, width: 800, height: 360 };
    await open(name);
    expect(StyleSheet.flatten(screen.getByText(/^Choose a /).props.style).color).toBe(dark.muted);
    drawnDark();
  });
});

describe("what TalkBack reads on Android's church admin pages", () => {
  it.each([
    ["members", ["Add", "Export members", "More actions for Ann Lee"]],
    ["households", ["Add household"]],
    ["household", ["More actions for Sam"]],
    ["groups", ["Add group", "More actions for Group A"]],
    ["manage leaders", ["More actions for Zoe West"]],
    ["church settings", ["Directory visible to the whole church", "Members can find and request to join groups", "Members can add their own funds"]],
    ["import members with a file", ["Select all new members", "Ana Ruiz, ana@example.com, New", "Bo Diaz, bo@example.com, Already a member"]],
  ])("is the iPhone's words on %s", async (name, labels) => {
    await open(name);
    for (const label of labels) expect(screen.getByLabelText(label)).toBeTruthy();
  });
});

it("draws Android's check boxes on Import members", async () => {
  await open("import members with a file");
  const icons = screen.getAllByTestId("symbol").map((icon) => icon.props.name?.android ?? icon.props.name);
  expect(icons).toEqual(["check_box", "check_box", "check_box_outline_blank"]);
});

describe("the largest text on a small Android phone", () => {
  it.each(["edit member", "edit household", "add someone to a household", "invite member", "import members", "add group", "add leader", "invite to two42", "link to account"])(
    "keeps the %s title whole in the top bar",
    async (name) => {
      mockWindow = { ...mockWindow, fontScale: 2 };
      await open(name);
      const { title, headerTitle } = mockOptions;
      // Called, not drawn as a component, because that is how the router uses it.
      await drawn(headerTitle!({ children: title! }));
      expect(screen.getByRole("header", { name: title }).props).toMatchObject({ allowFontScaling: false, numberOfLines: 2 });
    },
  );

  it.each([
    [360, 2, 16],
    [360, 1, 20],
    [412, 2, 20],
  ])("draws a title on a %s dp wide phone at %s times the text in %s points", async (width, fontScale, size) => {
    mockWindow = { ...mockWindow, width, fontScale };
    await open("invite member");
    await drawn(mockOptions.headerTitle!({ children: mockOptions.title! }));
    expect(styleOf(screen.getByRole("header", { name: "Invite member" })).fontSize).toBe(size);
  });

  it("keeps the waiting requests inside their row", async () => {
    await open("church admin");
    expect(screen.getByTestId("admin-requests-count")).toBeTruthy();
    mockWindow = { ...mockWindow, fontScale: 2 };
    await open("church admin");
    expect(screen.queryByTestId("admin-requests-count")).toBeNull();
    expect(screen.getByText("3 waiting")).toBeTruthy();
    expect(screen.getByLabelText("Requests, 3 waiting")).toBeTruthy();
  });

  it.each(["edit member", "edit household", "edit someone in a household"])("gives a whole year its room on %s", async (name) => {
    mockWindow = { ...mockWindow, fontScale: 2 };
    await open(name);
    const cell = above(screen.getByLabelText("Year")).find((view) => styleOf(view).flexBasis !== undefined)!;
    expect(styleOf(cell).flexBasis).toBe(30 + 44 * 2);
  });
});

it.each(["light", "dark"] as const)("draws the search field in the top bar's own %s colors", async (scheme) => {
  mode.mockReturnValue(scheme);
  const { espresso, muted, clayText } = palette[scheme];
  for (const name of ["members", "households", "add leader", "time zone"]) {
    await open(name);
    expect(mockOptions.headerSearchBarOptions).toMatchObject({ textColor: espresso, hintTextColor: muted, headerIconColor: clayText });
  }
});

it("ends Time zone's list above Android's bar", async () => {
  const box = (callback: (...at: number[]) => void) => callback(0, 80, 360, 560);
  const measured = jest.spyOn(ReactNative.View.prototype as unknown as ReactNative.HostInstance, "measureInWindow").mockImplementation(box as never);
  await open("time zone");
  const list = above(screen.getByTestId("time-zone-America/Chicago")).find((view) => view.type === "RCTScrollView")!;
  const page = list.parent!;
  await fireEvent(page, "layout");
  expect(styleOf(page).paddingBottom).toBe(48);
  measured.mockRestore();
});

describe("a church admin dialog on Android", () => {
  const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));
  const choose = async (label: string) => {
    const { options, answer } = sheetRequest.get()!;
    await act(async () => answer(options.options.indexOf(label)));
  };
  it.each<[string, string, () => Promise<unknown>]>([
    ["Decline Nora Testwell's request?", "requests", () => press("decline-a1")],
    ["Decline Sam Rivers's request to join Group A?", "requests", () => press("decline-j1")],
    ["Move Ann Lee back to pending?", "member", () => press("member-pending")],
    ["Make Ann Lee a church admin?", "member", () => press("member-role").then(() => choose("Church admin"))],
    ["Remove Zoe West as leader?", "manage leaders", () => press("leader-menu-p1").then(() => choose("Remove as leader"))],
    ["Remove Sam from this household?", "household", () => press("listed-menu-f1").then(() => choose("Remove"))],
    ["Change Sam to Child?", "edit someone in a household", async () => {
      b.hasOpenInvite.mockResolvedValue(false);
      await fireEvent.press(screen.getByText("Child"));
      await fireEvent.press(screen.getByText("Save"));
    }],
    ["Delete Lee?", "edit household", () => press("household-delete")],
    ["Delete Ann Lee's account?", "delete account", () => press("delete-member-confirm")],
    ["Send 1 invite?", "import members with a file", () => fireEvent.press(screen.getByText("Send"))],
    ["Delete prayer requests after 1 year?", "church settings", () => press("settings-prayer-12")],
  ])("closes on Back: %s", async (title, name, ask) => {
    await open(name);
    await ask();
    expect(alert).toHaveBeenCalledTimes(1);
    const [asked, , buttons, options] = alert.mock.calls[0];
    expect(asked).toBe(title);
    expect(buttons?.[0]).toMatchObject({ text: "Cancel", style: "cancel" });
    expect(options).toMatchObject({ cancelable: true });
  });

  it("closes a message on Back too", async () => {
    b.saveDirectoryVisibility.mockResolvedValue({ ok: false, message: "Couldn't change it. Try again." });
    await open("church settings");
    await fireEvent(screen.getByTestId("settings-directory"), "valueChange", true);
    expect(alert).toHaveBeenCalledWith("Couldn't change it. Try again.", undefined, undefined, { cancelable: true });
  });

  it("closes Edit member's own messages on Back", async () => {
    b.ownProfileRecords.mockResolvedValue({
      settings: {},
      values: { title: { state: "changed", churchValue: { title: "Dr." } } },
      noticeDue: false,
    } as never);
    b.churchMember.mockResolvedValue({ ...MEMBER, profile: { ...MEMBER.profile, birth_month: 3, birth_day: 4, birth_year: null } });
    b.saveChurchMember.mockResolvedValue({ ok: true } as never);
    b.clearClaimedBirthday.mockResolvedValue({ ok: true, kept: true });
    await open("edit member");
    await fireEvent.press(screen.getByText("Use your church's value"));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    await fireEvent.changeText(screen.getByLabelText("Month"), "");
    await fireEvent.changeText(screen.getByLabelText("Day"), "");
    await fireEvent.press(screen.getByText("Save profile"));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(3));
    expect(alert.mock.calls.map(([message]) => message)).toEqual([
      "Your church's value is back.",
      expect.stringMatching(/^Profile saved\. The household still lists/),
      "Profile saved.",
    ]);
    for (const call of alert.mock.calls) expect(call[3]).toMatchObject({ cancelable: true });
  });

  it("lets Send ask again after Back closes its question, and sends nothing", async () => {
    await open("import members with a file");
    await fireEvent.press(screen.getByText("Send"));
    await fireEvent.press(screen.getByText("Send"));
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => alert.mock.calls[0][3]!.onDismiss!());
    await fireEvent.press(screen.getByText("Send"));
    expect(alert).toHaveBeenCalledTimes(2);
    expect(b.inviteBulk).not.toHaveBeenCalled();
  });

  /** Puts Sam, who has no account, in the household that lists one Sam or more, and saves. */
  async function placeSam(people: (typeof SAM)[]) {
    b.churchMember.mockResolvedValue({ ...MEMBER, hasLogin: false, profile: { ...MEMBER.profile, first_name: "Sam" } });
    const read = (await backend.adminHousehold(ADMIN, "h1"))!;
    b.adminHousehold.mockResolvedValue({ ...read, people });
    await open("edit member");
    await press("household-choice");
    await choose("Lee");
    await press("relationship-choice");
    await choose("Spouse");
    await fireEvent.press(screen.getByText("Save profile"));
  }

  it("saves nothing and frees the form when Back closes the same person question", async () => {
    await placeSam([SAM]);
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Save profile").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => alert.mock.calls[0][3]!.onDismiss!());
    expect(b.saveChurchMember).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Save profile").props.accessibilityState).toMatchObject({ busy: false, disabled: false });
  });

  it("keeps the sheet of several people clear of Android's bar, and Back saves nothing", async () => {
    mode.mockReturnValue("dark");
    await placeSam([SAM, { ...SAM, id: "f3", relationship: "child" }]);
    const sheet = await screen.findByTestId("same-person");
    const list = sheet.queryAll((view) => view.type === "RCTScrollView")[0];
    expect(StyleSheet.flatten(list.props.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(48);
    expect(lightOnly.filter((color) => drawnNow().includes(color))).toEqual([]);
    const modal = above(sheet).find((view) => view.props.onRequestClose)!;
    expect(modal.props).toMatchObject({ statusBarTranslucent: true, navigationBarTranslucent: true });
    await act(async () => modal.props.onRequestClose());
    expect(b.saveChurchMember).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Save profile").props.accessibilityState).toMatchObject({ busy: false });
  });
});

describe("the phone's Back during a save", () => {
  const held = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
  let listen: jest.SpyInstance;
  beforeEach(() => {
    held.clear();
    listen = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, handler) => {
      held.add(handler);
      return { remove: () => held.delete(handler) };
    });
  });
  afterEach(() => listen.mockRestore());

  const pressButton = (label: string) => async () => {
    const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
    await act(async () => buttons.find((button) => button.text === label)!.onPress!());
  };
  const type = (testID: string, text: string) => fireEvent.changeText(screen.getByTestId(testID), text);
  const word = (text: string) => fireEvent.press(screen.getByText(text));
  const failed = { ok: false, message: "Couldn't save. Try again." };
  it.each<[string, keyof typeof backend, () => Promise<unknown>]>([
    ["invite member", "invitePerson", async () => {
      await type("invite-email", "sky@example.test");
      await type("invite-first-name", "Sky");
      await type("invite-last-name", "Newcomb");
      void word("Send invite");
    }],
    ["import members with a file", "inviteBulk", async () => {
      await word("Send");
      await pressButton("Send 1 invite")();
    }],
    ["edit household", "saveAdminHousehold", async () => {
      await type("household-phone_home", "");
      void word("Save");
    }],
    ["edit someone in a household", "saveListedPerson", async () => void word("Save")],
    ["add group", "addGroup", async () => {
      await type("group-name", "Group C");
      void word("Add group");
    }],
    ["delete account", "deleteMember", async () => {
      await fireEvent.press(screen.getByTestId("delete-member-confirm"));
      await pressButton("Delete account")();
    }],
    ["add leader", "addGroupLeader", async () => void fireEvent.press(screen.getByTestId("candidate-add-p2"))],
    ["invite to two42", "inviteMember", async () => void fireEvent.press(screen.getByTestId("member-invite-send"))],
    ["link to account with an account chosen", "requestLink", async () => void fireEvent.press(screen.getByTestId("link-account-send"))],
    ["time zone", "saveTimeZone", async () => void fireEvent.press(screen.getByTestId("time-zone-America/New_York"))],
  ])("is held on %s, and works again once the save has failed", async (name, write, save) => {
    let answer!: (result: object) => void;
    (b[write] as unknown as jest.Mock).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open(name);
    expect(held.size).toBe(0);
    await save();
    await waitFor(() => expect(held.size).toBe(1));
    expect([...held].map((back) => back({} as never))).toEqual([true]);
    await act(async () => answer(name === "delete account" ? { kind: "failed", message: failed.message } : { ...failed, sent: false, error: failed.message }));
    await waitFor(() => expect(held.size).toBe(0));
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("Edit member's save on Android", () => {
  async function saving() {
    let answer!: () => void;
    b.saveChurchMember.mockReturnValue(new Promise((resolve) => (answer = () => resolve({ ok: true } as never))));
    await open("edit member");
    await fireEvent.changeText(screen.getByLabelText("First name *"), "Anna");
    await fireEvent.press(screen.getByText("Save profile"));
    await waitFor(() => expect(b.saveChurchMember).toHaveBeenCalledTimes(1));
    return () => act(async () => answer());
  }

  it("closes the page once it is saved", async () => {
    const finish = await saving();
    await finish();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("closes no second page when Back has already closed this one, and still says it is saved", async () => {
    const finish = await saving();
    await screen.unmount();
    await finish();
    expect(alert).toHaveBeenCalledWith("Profile saved.", undefined, undefined, { cancelable: true });
    expect(mockBack).not.toHaveBeenCalled();
  });
});

it("lets the example in Add group's name box wrap, and Return still adds no line", async () => {
  await open("add group");
  expect(screen.getByTestId("group-name").props).toMatchObject({ multiline: true, submitBehavior: "blurAndSubmit" });
});

it("keeps no line break in a group name that is pasted", async () => {
  await open("add group");
  await fireEvent.changeText(screen.getByTestId("group-name"), "Men's\r\nBreakfast");
  expect(screen.getByTestId("group-name").props.value).toBe("Men's Breakfast");
});

describe("a household menu longer than an Android phone", () => {
  const households = Array.from({ length: 60 }, (_, n) => ({ id: `h${n}`, family_name: `Household ${n}` }));
  const names = households.map((h) => h.family_name);
  const onChange = jest.fn();
  const openMenu = async () => {
    await render(<HouseholdChoice households={households} value="h3" onChange={onChange} />);
    await fireEvent.press(screen.getByTestId("household-choice"));
    return sheetRequest.get()!;
  };

  it("offers every household in one list, in order, with no More", async () => {
    const { options, answer } = await openMenu();
    expect(options).toMatchObject({ title: "Household", options: ["No household", ...names, "Cancel"], cancelButtonIndex: 61 });
    await act(async () => answer(60));
    expect(onChange.mock.calls).toEqual([["h59"]]);
    expect(sheetRequest.get()).toBeNull();
  });

  it.each([
    ["Cancel", 61],
    ["Back or a tap outside", undefined],
  ])("changes nothing on %s", async (_how, index) => {
    const { answer } = await openMenu();
    await act(async () => answer(index));
    expect(onChange).not.toHaveBeenCalled();
    expect(sheetRequest.get()).toBeNull();
  });
});
