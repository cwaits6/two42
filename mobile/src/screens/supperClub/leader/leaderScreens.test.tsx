import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { DEMO_GROUPS } from "@/demo/seedPeople";
import { DEMO_SUPPER } from "@/demo/supperClub";
import { backend } from "@/services";

import { supperSession } from "../supperSession";
import { AddPartyScreen, DateScreen } from "./LeaderForms";
import { RotationFormScreen } from "./RotationFormScreen";
import { RotationScreen } from "./RotationScreen";
import { TablesScreen } from "./TablesScreen";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockState = { group: 0, isLeader: true };

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  const button = (props: { children: string; onPress: () => void; disabled?: boolean }) => (
    <Pressable accessibilityRole="button" disabled={props.disabled} onPress={props.onPress}>
      <Text>{props.children}</Text>
    </Pressable>
  );
  Toolbar.Button = button;
  Toolbar.Menu = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.MenuAction = button;
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo, navigate: mockPush }),
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("expo-crypto", () => ({ getRandomValues: (a: Uint32Array) => a.fill(7) }));
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});
jest.mock("@/services", () => {
  const { createDemoSupper, seedDemoSupper } = jest.requireActual("@/demo/supperClub");
  const { createDemoSupperLeader } = jest.requireActual("@/demo/supperLeader");
  const store = seedDemoSupper();
  return {
    backend: { ...createDemoSupper(() => "a0000000-0000-0000-0000-000000000116", store), ...createDemoSupperLeader(store) },
  };
});
jest.mock("@/member/GroupContext", () => {
  const { DEMO_GROUPS: groups } = jest.requireActual("@/demo/seedPeople");
  return {
    useGroup: () => ({
      viewer: { userId: "a0000000-0000-0000-0000-000000000116", orgId: "o1", timeZone: "America/New_York" },
      group: { groupId: groups[mockState.group].id, name: "", isLeader: mockState.isLeader, permissions: [], color: "" },
    }),
  };
});

/** Picks `label` from the next native menu. */
function pickFromMenu(label: string) {
  jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementationOnce((options, callback) => {
    callback(options.options.indexOf(label));
  });
}

/** Presses `label` in the next alert. */
function answerAlert(label: string) {
  jest.spyOn(Alert, "alert").mockImplementationOnce((_title, _message, buttons) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });
}

const groupA = DEMO_GROUPS[0].id;

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockState, { group: 0, isLeader: true });
  supperSession.say(null);
});

describe("Rotation page", () => {
  it("shows a published rotation with its dates, sign-ups and what needs attention", async () => {
    await render(<RotationScreen rotationId={DEMO_SUPPER.rotationA} />);
    expect(await screen.findByText("Tables published · Same table, hosts take turns")).toBeTruthy();
    expect(screen.getByText("Needs attention")).toBeTruthy();
    expect(screen.getByText("About this rotation")).toBeTruthy();
    expect(screen.getByText("View tables")).toBeTruthy();
    expect(screen.queryByText("Propose dates again")).toBeNull();
    expect(screen.getByText("Edit rotation")).toBeTruthy();
    expect(screen.getByText("End rotation")).toBeTruthy();
    expect(screen.getByText("Delete rotation")).toBeTruthy();
  });

  it("opens Move date from a date's menu", async () => {
    await render(<RotationScreen rotationId={DEMO_SUPPER.rotationA} />);
    const menus = await screen.findAllByTestId(/^date-menu-/);
    pickFromMenu("Move date");
    await fireEvent.press(menus[1]);
    expect(mockPush).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^/g/${groupA}/group/supper-club/date\\?rotationId=.+&dateId=`)),
    );
  });

  it("deletes a date after the web's warning, and says so", async () => {
    await render(<RotationScreen rotationId={DEMO_SUPPER.rotationA} />);
    const menus = await screen.findAllByTestId(/^date-menu-/);
    const alert = jest.spyOn(Alert, "alert");
    pickFromMenu("Delete date");
    answerAlert("Delete date");
    await fireEvent.press(menus[2]);
    expect(alert).toHaveBeenCalledWith(
      "Delete this date?",
      "Each table's supper on this date is deleted too. The people at those tables are told it's off.",
      expect.anything(),
    );
    expect(await screen.findByText("Date deleted.")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByTestId(/^date-menu-/)).toHaveLength(2));
  });

  it("keeps a date whose supper has happened, in the web's words", async () => {
    await render(<RotationScreen rotationId={DEMO_SUPPER.rotationA} />);
    const menus = await screen.findAllByTestId(/^date-menu-/);
    pickFromMenu("Delete date");
    answerAlert("Delete date");
    await fireEvent.press(menus[0]);
    expect(await screen.findByText("A date whose suppers have happened stays.")).toBeTruthy();
  });

  it("tells a member the page isn't theirs", async () => {
    mockState.isLeader = false;
    await render(<RotationScreen rotationId={DEMO_SUPPER.rotationA} />);
    expect(screen.getByText("Only a leader or someone who manages the Supper club runs a rotation.")).toBeTruthy();
  });
});

describe("Move date and Add date", () => {
  it("moves a date and closes", async () => {
    const read = await backend.supperRotation(
      { userId: "x", orgId: "o1", timeZone: "America/New_York" } as Viewer,
      { groupId: groupA } as GroupMembership,
      DEMO_SUPPER.rotationA,
    );
    const date = read.data!.dates[1];
    await render(<DateScreen rotationId={DEMO_SUPPER.rotationA} dateId={date.id} />);
    expect(
      await screen.findByText(
        "Each table's supper on this date moves too, unless its host already moved it. The people at those tables are told.",
      ),
    ).toBeTruthy();
    await act(async () => {
      screen.getByTestId("rotation-date-picker").props.onValueChange({}, new Date(Date.parse(date.starts_at) + 86_400_000));
    });
    await fireEvent.press(screen.getByText("Save date"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(supperSession.get().notice).toEqual({ kind: "success", text: "Date moved." });
  });

  it("refuses a new date outside the rotation", async () => {
    await render(<DateScreen rotationId={DEMO_SUPPER.rotationA} />);
    const picker = await screen.findByTestId("rotation-date-picker");
    await act(async () => {
      picker.props.onValueChange({}, new Date("2040-01-01T23:00:00Z"));
    });
    await fireEvent.press(screen.getByText("Add date"));
    expect(await screen.findByText("Choose a date within the rotation.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("Add party", () => {
  it("adds a party to the waiting list once tables are published", async () => {
    await render(<AddPartyScreen rotationId={DEMO_SUPPER.rotationA} />);
    await screen.findByText("Person *");
    const [first] = screen.getAllByRole("button").filter((b) => b.props.accessibilityLabel);
    await fireEvent.press(first);
    await fireEvent.press(screen.getByText("Add party"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(supperSession.get().notice?.text).toBe("Party added to the waiting list. Seat them on the Tables page.");
  });
});

describe("Tables", () => {
  it("drops its own tables after a refused publish, even when the tables read back as it opened them", async () => {
    const read = backend.supperTables;
    let opened: ReturnType<typeof read> | undefined;
    const reads = jest.spyOn(backend, "supperTables").mockImplementation((...args) => (opened ??= read(...args)));
    const saves = jest.spyOn(backend, "supperDraftSave").mockResolvedValue({ ok: true });
    const publishes = jest
      .spyOn(backend, "supperPublish")
      .mockResolvedValue({ ok: false, message: "The tables changed.", reload: true });

    await render(<TablesScreen rotationId={DEMO_SUPPER.rotationA} />);
    const waiting = await screen.findAllByTestId(/^seat-/);
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementationOnce((_options, callback) => callback(0));
    await fireEvent.press(waiting[0]);
    await waitFor(() => expect(screen.queryAllByTestId(/^seat-/)).toHaveLength(waiting.length - 1));
    answerAlert("Publish changes");
    await fireEvent.press(screen.getByTestId("tables-publish"));

    expect(await screen.findByText("The tables changed.")).toBeTruthy();
    await waitFor(() => expect(screen.queryAllByTestId(/^seat-/)).toHaveLength(waiting.length));
    for (const spy of [reads, saves, publishes]) spy.mockRestore();
  });

  it("seats the waiting party and publishes the change", async () => {
    await render(<TablesScreen rotationId={DEMO_SUPPER.rotationA} />);
    expect(await screen.findByText("Waiting for a table")).toBeTruthy();
    expect(screen.getByText("Published suppers")).toBeTruthy();
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementationOnce((options, callback) => {
      expect(options.title).toBe("Seat at");
      expect(options.options[0]).toMatch(/^Table 1 \(\d+ free\)$/);
      callback(0);
    });
    const waiting = screen.getAllByTestId(/^seat-/);
    await fireEvent.press(waiting[0]);
    await waitFor(() => expect(screen.queryAllByTestId(/^seat-/)).toHaveLength(waiting.length - 1));
    answerAlert("Publish changes");
    await fireEvent.press(screen.getByTestId("tables-publish"));
    expect(await screen.findByText("Tables published.")).toBeTruthy();
  });

  it("starts a rotation taking sign-ups with no draft", async () => {
    mockState.group = 1;
    await render(<TablesScreen rotationId={DEMO_SUPPER.rotationB} />);
    expect(await screen.findByText("Shuffle to make a draft of the tables. Only leaders see it until you publish.")).toBeTruthy();
    expect(screen.queryByText("Published suppers")).toBeNull();
  });
});

describe("Rotation form", () => {
  it("checks a new rotation and names what is missing", async () => {
    mockState.group = 2;
    await render(<RotationFormScreen />);
    expect(
      await screen.findByText("Set the dates, format and table size. The title and supper dates are filled in from them."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText("Add"));
    expect(screen.getByText("Choose a start date.")).toBeTruthy();
    expect(screen.getByText("Choose when sign-ups close.")).toBeTruthy();
  });

  it("keeps a published rotation's dates and table size as they are", async () => {
    await render(<RotationFormScreen rotationId={DEMO_SUPPER.rotationA} />);
    expect(
      await screen.findByText("Tables are published, so only the title, sign-up close date and what guests bring can change."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(supperSession.get().notice?.text).toBe("Rotation saved.");
  });
});

// Last, because the pages above read the rotations these tests delete.
describe("Delete rotation", () => {
  const CONFIRM = "Delete this rotation?";
  const NOT_DELETED = "Couldn't delete the rotation. Try again.";
  const viewer = { userId: "a0000000-0000-0000-0000-000000000116", orgId: "o1", timeZone: "America/New_York" } as Viewer;
  const groupOf = (groupId: string) => ({ groupId }) as GroupMembership;

  async function open(rotationId: string, answer: string) {
    await render(<RotationScreen rotationId={rotationId} />);
    const alert = jest.spyOn(Alert, "alert");
    answerAlert(answer);
    await fireEvent.press(await screen.findByText("Delete rotation"));
    return alert;
  }

  it("says what goes and who is told, and changes nothing on Cancel", async () => {
    const remove = jest.spyOn(backend, "supperRotationDelete");
    const alert = await open(DEMO_SUPPER.rotationA, "Cancel");
    expect(alert).toHaveBeenCalledWith(
      CONFIRM,
      expect.stringMatching(
        /^\d people are signed up\. The dates, sign-ups, tables, suppers, replies and what people said they'd bring go with it\. Everyone .+ is told it's off\. This can't be undone\.$/,
      ),
      expect.anything(),
    );
    expect(remove).not.toHaveBeenCalled();
    remove.mockRestore();
  });

  it("says nobody is told when the person deleting is the only one signed up", async () => {
    const all = await backend.supperRotation(viewer, groupOf(groupA), DEMO_SUPPER.rotationA);
    const data = all.data!;
    const read = jest.spyOn(backend, "supperRotation").mockResolvedValue({
      ...all,
      rotation: { ...all.rotation!, status: "open" },
      data: {
        ...data,
        parties: data.parties.slice(0, 1),
        members: [{ ...data.members[0], party_id: data.parties[0].id, profile_id: viewer.userId }],
      },
    });
    const alert = await open(DEMO_SUPPER.rotationA, "Cancel");
    expect(alert).toHaveBeenCalledWith(
      CONFIRM,
      "Only you are signed up. The dates and your sign-up go with it, and nobody is told. This can't be undone.",
      expect.anything(),
    );
    read.mockRestore();
  });

  it.each<["draft" | "ended", RegExp]>([
    ["draft", /^Its dates go with it\. Nobody is told\./],
    ["ended", /^\d people signed up\. .+ Nobody is told\./],
  ])("is offered for a rotation that is %s, and sends that stage", async (status, words) => {
    const all = await backend.supperRotation(viewer, groupOf(groupA), DEMO_SUPPER.rotationA);
    const read = jest.spyOn(backend, "supperRotation").mockResolvedValue({ ...all, rotation: { ...all.rotation!, status } });
    const remove = jest
      .spyOn(backend, "supperRotationDelete")
      .mockResolvedValue({ ok: true, notice: { kind: "success", text: "Rotation deleted." } });
    const alert = await open(DEMO_SUPPER.rotationA, "Delete rotation");
    expect(alert).toHaveBeenCalledWith(CONFIRM, expect.stringMatching(words), expect.anything());
    expect(remove).toHaveBeenCalledWith(DEMO_SUPPER.rotationA, status);
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith(`/g/${groupA}/group/supper-club`));
    for (const spy of [read, remove]) spy.mockRestore();
  });

  it("stays on the page and says so when the rotation moved on or the delete failed", async () => {
    const remove = jest
      .spyOn(backend, "supperRotationDelete")
      .mockResolvedValue({ ok: false, message: "The rotation has changed. Refresh and try again." });
    await open(DEMO_SUPPER.rotationA, "Delete rotation");
    expect(remove).toHaveBeenCalledWith(DEMO_SUPPER.rotationA, "published");
    expect(await screen.findByText("The rotation has changed. Refresh and try again.")).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
    remove.mockRestore();
  });

  it("shows the failure above the empty page when someone else deleted it first", async () => {
    await render(<RotationScreen rotationId={DEMO_SUPPER.rotationA} />);
    await screen.findByText("Delete rotation");
    const gone = jest
      .spyOn(backend, "supperRotation")
      .mockResolvedValue({ rotation: null, data: null, partyPeople: [], groupPeople: [] });
    const remove = jest.spyOn(backend, "supperRotationDelete").mockResolvedValue({ ok: false, message: NOT_DELETED });
    answerAlert("Delete rotation");
    await fireEvent.press(screen.getByText("Delete rotation"));
    expect(await screen.findByText("This rotation was deleted.")).toBeTruthy();
    expect(screen.getByText(NOT_DELETED)).toBeTruthy();
    for (const spy of [gone, remove]) spy.mockRestore();
  });

  it("deletes at each later stage, then opens the Supper club page with the notice", async () => {
    await open(DEMO_SUPPER.rotationA, "Delete rotation");
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith(`/g/${groupA}/group/supper-club`));
    expect(supperSession.get().notice).toEqual({ kind: "success", text: "Rotation deleted." });

    mockState.group = 1;
    const alert = await open(DEMO_SUPPER.rotationB, "Delete rotation");
    expect(alert).toHaveBeenLastCalledWith(
      CONFIRM,
      "Nobody has signed up. Its dates go with it, and nobody is told. This can't be undone.",
      expect.anything(),
    );
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledTimes(2));
  });
});
