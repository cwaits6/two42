import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert } from "react-native";

import { ENTRY_REMOVED, type GroupAbout } from "@/data/about";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { AboutDraftProvider, useAboutDraft } from "./AboutDraft";
import { AboutPage } from "./AboutPage";
import { EditAbout } from "./EditAbout";
import { EditLeader } from "./EditLeader";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockSetOptions = jest.fn();

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children: unknown }) => children, {
    Button: ({ children, onPress, disabled, hidden }: { children: string; onPress: () => void; disabled?: boolean; hidden?: boolean }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return hidden ? null : (
        <Pressable accessibilityRole="button" accessibilityLabel={children} disabled={disabled} onPress={onPress}>
          <Text>{children}</Text>
        </Pressable>
      );
    },
  });
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useNavigation: () => ({ getParent: () => ({ setOptions: mockSetOptions }) }),
    useFocusEffect: () => undefined,
  };
});
jest.mock("@/services", () => ({ backend: { groupAbout: jest.fn(), saveAbout: jest.fn() } }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));

const read = jest.mocked(backend.groupAbout);
const save = jest.mocked(backend.saveAbout);

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Zoe",
  preferredName: null,
  lastName: "Dummyfield",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};
const group = (isLeader: boolean): GroupMembership => ({ groupId: "g1", name: "Group A", isLeader, permissions: [], color: "#B85C38" });
const person = (id: string, first: string, last: string, title: string | null = null) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  title,
  suffix: null,
  avatar_url: null,
});
const plain = (...lines: string[]) =>
  JSON.stringify(lines.map((text) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] })));

const about = (fields: Partial<GroupAbout> = {}): GroupAbout => ({
  summary: plain("We read and pray together."),
  meeting: "Meets Thursday evenings.",
  leaders: [
    { profile_id: "p1", title: "Leader", bio: "Has led since the start.", person: person("p1", "Ava", "Sampleton", "Dr.") },
    { profile_id: "p2", title: "", bio: "", person: person("p2", "Noah", "Sampleton") },
  ],
  ...fields,
});

const inGroup = (isLeader: boolean, children: React.ReactNode) =>
  render(<GroupContext.Provider value={{ viewer, group: group(isLeader) }}>{children}</GroupContext.Provider>);

const editing = (page: GroupAbout, children: React.ReactNode = <EditAbout />) =>
  inGroup(true, <AboutDraftProvider about={page}>{children}</AboutDraftProvider>);

/** Answers the next native menu with the action of this label. */
function chooseFromMenu(label: string) {
  jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((options, callback) => {
    callback(options.options.indexOf(label));
  });
}

/** Presses the button of this label on the next alert. */
function answerAlert(label: string) {
  jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  read.mockResolvedValue(about());
  save.mockResolvedValue({ ok: true });
});

describe("the About page", () => {
  it("shows a member the summary, the meeting line and the Leadership list, with no Edit", async () => {
    await inGroup(false, <AboutPage />);
    expect(await screen.findByText("We read and pray together.")).toBeTruthy();
    expect(screen.getByText("Meets Thursday evenings.")).toBeTruthy();
    expect(screen.getByText("Dr. Ava Sampleton")).toBeTruthy();
    expect(screen.getByText("Has led since the start.")).toBeTruthy();
    expect(screen.getByText("Noah Sampleton")).toBeTruthy();
    expect(screen.queryByLabelText("Edit")).toBeNull();
    expect(read).toHaveBeenCalledWith(viewer, "g1");
  });

  it("gives a leader Edit, which opens Edit About", async () => {
    await inGroup(true, <AboutPage />);
    await fireEvent.press(await screen.findByLabelText("Edit"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/about-edit");
  });

  it("says what is missing on a page nobody has written", async () => {
    read.mockResolvedValue(about({ summary: null, meeting: null, leaders: [] }));
    await inGroup(false, <AboutPage />);
    expect(await screen.findByText("The group summary hasn’t been written yet.")).toBeTruthy();
    expect(screen.getByText("No one listed yet.")).toBeTruthy();
    expect(screen.queryByText("Meeting time and place")).toBeNull();
    expect(screen.queryByLabelText("Add member")).toBeNull();
  });

  it("offers a leader Add member on an empty Leadership list", async () => {
    read.mockResolvedValue(about({ leaders: [] }));
    await inGroup(true, <AboutPage />);
    await fireEvent.press(await screen.findByLabelText("Add member"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/about-edit");
  });
});

describe("Edit About", () => {
  it("has nothing to save until something changes", async () => {
    await editing(about());
    expect(screen.getByLabelText("Save").props.accessibilityState?.disabled ?? screen.getByLabelText("Save").props.disabled).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("saves an edited summary as paragraphs and leaves the Leadership list out", async () => {
    await editing(about());
    await fireEvent.changeText(screen.getByTestId("about-summary"), "We read together.\nAll are welcome.");
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(viewer, "g1", { summary: plain("We read together.", "All are welcome.") });
  });

  it("moves and removes entries from each one's menu, saving only the list", async () => {
    await editing(about());
    chooseFromMenu("Move up");
    await fireEvent.press(screen.getByLabelText("Actions for Noah Sampleton"));
    chooseFromMenu("Remove from page");
    answerAlert("Remove from page");
    await fireEvent.press(screen.getByLabelText("Actions for Ava Sampleton"));
    expect(Alert.alert).toHaveBeenCalledWith(
      "Remove Ava Sampleton from the About page?",
      "They stay in the group. Only their entry on this page goes, once you save.",
      expect.anything(),
    );
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(viewer, "g1", { leaders: { added: [], edited: [], removed: ["p1"] } });
  });

  it("opens an entry's title and bio from its menu", async () => {
    await editing(about());
    chooseFromMenu("Edit");
    await fireEvent.press(screen.getByLabelText("Actions for Ava Sampleton"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/group/about-edit/leader", params: { id: "p1" } });
  });

  it("keeps the changes on screen and says why when the save is refused", async () => {
    save.mockResolvedValue({ ok: false, message: "Couldn't save the About page. Try again." });
    await editing(about());
    await fireEvent.changeText(screen.getByTestId("about-summary"), "New");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("Couldn't save the About page. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
  });

  it("holds the summary, the list and Cancel still while a save is in flight", async () => {
    let finish: (result: { ok: true }) => void = () => undefined;
    save.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await editing(about());
    await fireEvent.changeText(screen.getByTestId("about-summary"), "New");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(screen.getByTestId("about-summary").props.editable).toBe(false);
    expect(screen.getByLabelText("Cancel").props.accessibilityState?.disabled ?? screen.getByLabelText("Cancel").props.disabled).toBeTruthy();
    expect(screen.getByLabelText("Actions for Ava Sampleton").props.accessibilityState?.disabled ?? screen.getByLabelText("Actions for Ava Sampleton").props.disabled).toBeTruthy();
    expect(screen.getByLabelText("Add member").props.accessibilityState?.disabled).toBe(true);
    await act(async () => finish({ ok: true }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("sends the summary again after a failed save, even once it is changed back", async () => {
    save.mockResolvedValueOnce({ ok: false, message: "Couldn't save the About page. Try again." });
    await editing(about());
    await fireEvent.changeText(screen.getByTestId("about-summary"), "New");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("Couldn't save the About page. Try again.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("about-summary"), "We read and pray together.");
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(save).toHaveBeenLastCalledWith(viewer, "g1", { summary: plain("We read and pray together.") });
  });

  it("works out the next save against what a failed one stored", async () => {
    let draft: ReturnType<typeof useAboutDraft> | null = null;
    const Probe = () => {
      draft = useAboutDraft();
      return null;
    };
    save.mockResolvedValueOnce({ ok: false, message: "Couldn't save the About page. Try again." });
    const [ava] = about().leaders;
    read.mockResolvedValueOnce(about({ leaders: [ava] }));
    await editing(about(), <Probe />);
    await act(async () => draft!.removeLeader("p2"));
    await act(async () => {
      await draft!.save();
    });
    expect(read).toHaveBeenCalledWith(viewer, "g1");
    await act(async () => draft!.addLeader(person("p2", "Noah", "Sampleton")));
    expect(draft!.dirty).toBe(true);
    await act(async () => {
      await draft!.save();
    });
    expect(save).toHaveBeenLastCalledWith(
      viewer,
      "g1",
      expect.objectContaining({ leaders: expect.objectContaining({ added: [{ profile_id: "p2", title: "", bio: "" }] }) }),
    );
  });

  it("reads nothing back after a Save refused before writing, so an entry another leader removed stays a conflict", async () => {
    let draft: ReturnType<typeof useAboutDraft> | null = null;
    const Probe = () => {
      draft = useAboutDraft();
      return null;
    };
    save.mockResolvedValueOnce({ ok: false, message: ENTRY_REMOVED });
    await editing(about(), <Probe />);
    read.mockClear();
    await act(async () => draft!.editLeader("p2", "Host", ""));
    await act(async () => {
      await draft!.save();
    });
    expect(read).not.toHaveBeenCalled();
    await act(async () => {
      await draft!.save();
    });
    expect(save).toHaveBeenLastCalledWith(viewer, "g1", {
      leaders: { added: [], edited: [{ profile_id: "p2", title: "Host" }], removed: [] },
    });
  });

  it("reads what a failed Save stored before the next one, and writes nothing until it can", async () => {
    let draft: ReturnType<typeof useAboutDraft> | null = null;
    const Probe = () => {
      draft = useAboutDraft();
      return null;
    };
    const [ava] = about().leaders;
    save.mockResolvedValueOnce({ ok: false, message: "Couldn't save the About page. Try again." });
    read.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    await editing(about(), <Probe />);
    await act(async () => draft!.removeLeader("p2"));
    await act(async () => {
      await draft!.save();
    });
    await act(async () => draft!.addLeader(person("p2", "Noah", "Sampleton")));
    let second: Awaited<ReturnType<typeof backend.saveAbout>> | undefined;
    await act(async () => {
      second = await draft!.save();
    });
    expect(second).toEqual({ ok: false, message: "Couldn't save the About page. Check your connection and try again." });
    expect(save).toHaveBeenCalledTimes(1);
    read.mockResolvedValueOnce(about({ leaders: [ava] }));
    await act(async () => {
      await draft!.save();
    });
    expect(save).toHaveBeenLastCalledWith(
      viewer,
      "g1",
      expect.objectContaining({ leaders: expect.objectContaining({ added: [{ profile_id: "p2", title: "", bio: "" }] }) }),
    );
  });

  it("asks before Cancel throws changes away, and stops a swipe from closing the sheet", async () => {
    await editing(about());
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    await fireEvent.changeText(screen.getByTestId("about-summary"), "New");
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
    answerAlert("Keep editing");
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(Alert.alert).toHaveBeenCalledWith("Leave without saving?", "Your changes to this page will be lost.", expect.anything());
    expect(mockBack).not.toHaveBeenCalled();
    answerAlert("Leave without saving");
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("shows a formatted summary read-only and never writes it", async () => {
    const formatted = JSON.stringify([{ type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Welcome", styles: {} }] }]);
    await editing(about({ summary: formatted }));
    expect(screen.getByText("Welcome")).toBeTruthy();
    expect(screen.getByText("This summary has formatting. Edit it on the web.")).toBeTruthy();
    expect(screen.queryByTestId("about-summary")).toBeNull();
    chooseFromMenu("Move up");
    await fireEvent.press(screen.getByLabelText("Actions for Noah Sampleton"));
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][2]).toEqual({ leaders: { added: [], edited: [], removed: [], order: ["p2", "p1"] } });
  });
});

describe("an entry's title and bio", () => {
  it("keeps the trimmed title and bio in the draft on Done, as an edit of that entry alone", async () => {
    let send: () => Promise<unknown> = async () => undefined;
    function Sender() {
      const draft = useAboutDraft();
      send = draft.save;
      return null;
    }
    await editing(
      about(),
      <>
        <EditLeader profileId="p2" />
        <Sender />
      </>,
    );
    await fireEvent.changeText(screen.getByTestId("about-leader-title"), "  Host ");
    await fireEvent.changeText(screen.getByTestId("about-leader-bio"), "Opens their home.\n");
    await fireEvent.press(screen.getByLabelText("Done"));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await act(async () => {
      await send();
    });
    expect(save).toHaveBeenCalledWith(viewer, "g1", {
      leaders: { added: [], edited: [{ profile_id: "p2", title: "Host", bio: "Opens their home." }], removed: [] },
    });
  });

  it("stops a swipe from closing the sheet while a title or bio is typed and not yet kept", async () => {
    await editing(
      about(),
      <>
        <EditAbout />
        <EditLeader profileId="p2" />
      </>,
    );
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    await fireEvent.changeText(screen.getByTestId("about-leader-title"), "Host");
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
    await fireEvent.changeText(screen.getByTestId("about-leader-title"), "");
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
  });

  it("adds a member at the end of the list, in the order the page will show", async () => {
    let draftNow: ReturnType<typeof useAboutDraft> | null = null;
    function Reader() {
      draftNow = useAboutDraft();
      return null;
    }
    await editing(about(), <Reader />);
    await act(async () => draftNow!.addLeader(person("p3", "Mia", "Fakeworth")));
    await act(async () => {
      await draftNow!.save();
    });
    expect(save).toHaveBeenCalledWith(viewer, "g1", {
      leaders: { added: [{ profile_id: "p3", title: "", bio: "" }], edited: [], removed: [], order: ["p1", "p2", "p3"] },
    });
  });
});
