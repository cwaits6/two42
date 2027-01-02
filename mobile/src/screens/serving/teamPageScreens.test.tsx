import { randomUUID } from "expo-crypto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert } from "react-native";

import type { TeamReading as Reading } from "@/data/teamPageBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { openAddress } from "@/shared/openWeb";
import { pageMemory } from "@/shared/pageMemory";
import type { TeamPageItem } from "@/shared/teamPage";

import { pickPdf } from "./pickPdf";
import { TeamAboutForm } from "./TeamAboutForm";
import { TeamItemForm } from "./TeamItemForm";
import { teamPageNotice } from "./teamNotices";
import { TeamReading } from "./TeamReading";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockScreen = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => {
      const { Text } = jest.requireActual("react-native");
      return (
        <Text accessibilityRole="button" accessibilityLabel={`bar: ${children}`} accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
          {children}
        </Text>
      );
    },
  });
  return {
    useFocusEffect: () => {},
    Stack: { Screen: ({ options }: { options: unknown }) => (mockScreen(options), null), Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("expo-crypto", () => ({ randomUUID: jest.fn() }));
jest.mock("./pickPdf", () => ({ pickPdf: jest.fn() }));
jest.mock("@/shared/openWeb", () => ({ openAddress: jest.fn(async () => true) }));
jest.mock("@/services", () => ({
  backend: {
    teamReading: jest.fn(),
    teamSaveAbout: jest.fn(),
    teamAddLink: jest.fn(),
    teamAddPdf: jest.fn(),
    teamRenameItem: jest.fn(),
    teamReorderItems: jest.fn(),
    teamDeleteItem: jest.fn(),
    teamPdfAddress: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const within = (node: React.ReactNode) => render(<GroupContext.Provider value={{ viewer, group }}>{node}</GroupContext.Provider>);

const LINK: TeamPageItem = { id: "i1", kind: "link", title: "Slides", url: "https://slides.test" };
const PDF: TeamPageItem = { id: "i2", kind: "pdf", title: "Guide", url: null };
const FULL = "A team can have up to 10 files and links. Delete one to add another.";
const filled: Reading = { about: { text: "One.\n\nSee https://a.test/x." }, items: [LINK, PDF] };

let alert: jest.SpyInstance;
let sheet: jest.SpyInstance;
const onChanged = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  // A new id each call, so a test sees an id that is made again.
  let made = 0;
  jest.mocked(randomUUID).mockImplementation(() => `id-${++made}` as ReturnType<typeof randomUUID>);
  mockParams = { teamId: "t1" };
  teamPageNotice.take();
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => undefined);
  b.teamReading.mockResolvedValue(filled);
  for (const write of [b.teamSaveAbout, b.teamAddLink, b.teamAddPdf, b.teamRenameItem, b.teamReorderItems, b.teamDeleteItem]) {
    write.mockResolvedValue({ ok: true });
  }
});

async function section(canEdit: boolean, reading: Reading = filled) {
  b.teamReading.mockResolvedValue(reading);
  await within(<TeamReading teamId="t1" canEdit={canEdit} onChanged={onChanged} />);
  await waitFor(() => expect(b.teamReading).toHaveBeenCalled());
  await act(async () => {});
}
const dimmed = (testID: string) => screen.getByTestId(testID).props.accessibilityState.disabled as boolean;

describe("a team's About, links and PDFs", () => {
  it("shows a reader both, with nothing to edit", async () => {
    await section(false);
    expect(screen.getByText("About")).toBeTruthy();
    expect(screen.getByText("Files and links")).toBeTruthy();
    expect(screen.queryByText(/Edit About|Add link|Add PDF/)).toBeNull();
    expect(screen.queryByTestId("team-item-more-1")).toBeNull();
  });

  it("leaves an empty section out for a reader, and shows an editor both", async () => {
    await section(false, { about: { text: null }, items: [LINK] });
    expect(screen.queryByText("About")).toBeNull();
    expect(screen.getByText("Slides")).toBeTruthy();
    await screen.unmount();
    await section(false, { about: { text: "Hello" }, items: [] });
    expect(screen.queryByText("Files and links")).toBeNull();
    await screen.unmount();
    await section(true, { about: { text: null }, items: [] });
    expect(screen.getByText("Edit About")).toBeTruthy();
    expect(screen.getByText("No files or links yet.")).toBeTruthy();
    expect(dimmed("team-add-link")).toBe(false);
  });

  it("opens an address in the text, a link, and a PDF by an address asked for at the tap", async () => {
    b.teamPdfAddress.mockResolvedValue("https://signed.test");
    await section(false);
    await fireEvent.press(screen.getByText("https://a.test/x"));
    await fireEvent.press(screen.getByTestId("team-item-1"));
    expect(b.teamPdfAddress).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("team-item-2"));
    expect(b.teamPdfAddress).toHaveBeenCalledWith("t1", "i2");
    expect(jest.mocked(openAddress).mock.calls.map(([url]) => url)).toEqual(["https://a.test/x", "https://slides.test", "https://signed.test"]);
  });

  it("says which item couldn't be opened", async () => {
    b.teamPdfAddress.mockResolvedValue(null);
    await section(false);
    await fireEvent.press(screen.getByTestId("team-item-2"));
    jest.mocked(openAddress).mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByTestId("team-item-1"));
    expect(alert.mock.calls.map(([title]) => title)).toEqual(["Couldn’t open Guide. Try again.", "Couldn’t open Slides. Try again."]);
  });

  it("shows each section's own failure and dims an editor's buttons for it", async () => {
    await section(true, { about: null, items: [LINK] });
    expect(screen.getByText("Couldn’t load About. Try again.")).toBeTruthy();
    expect(dimmed("team-about-edit")).toBe(true);
    expect(dimmed("team-add-link")).toBe(false);
    await screen.unmount();
    pageMemory.clear();
    await section(true, { about: { text: "Hello" }, items: null });
    expect(screen.getByText("Couldn’t load the files and links. Try again.")).toBeTruthy();
    expect(dimmed("team-about-edit")).toBe(false);
    expect([dimmed("team-add-link"), dimmed("team-add-pdf")]).toEqual([true, true]);
    await screen.unmount();
    pageMemory.clear();
    await section(false, { about: null, items: null });
    expect(screen.getByTestId("team-about-failed")).toBeTruthy();
    expect(screen.getByTestId("team-files-failed")).toBeTruthy();
  });

  it("dims both add buttons and says why at 10 items", async () => {
    await section(true, { about: { text: null }, items: Array.from({ length: 10 }, (_, i) => ({ ...LINK, id: `n${i}` })) });
    expect(screen.getByText(FULL)).toBeTruthy();
    expect([dimmed("team-add-link"), dimmed("team-add-pdf")]).toEqual([true, true]);
  });

  /** Opens an item's menu, checks its choices and taps one. */
  async function choose(row: number, options: string[], label: string) {
    await fireEvent.press(screen.getByTestId(`team-item-more-${row}`));
    const [given, onChoose] = sheet.mock.calls.at(-1)!;
    expect(given.options).toEqual(options);
    await act(async () => onChoose(options.indexOf(label)));
  }
  const FIRST = ["Edit title", "Move down", "Delete", "Cancel"];
  const LAST = ["Edit title", "Move up", "Delete", "Cancel"];

  it("moves an item, reads again and shows no message", async () => {
    await section(true);
    await choose(2, LAST, "Move up");
    expect(b.teamReorderItems).toHaveBeenCalledWith("t1", ["i2", "i1"]);
    expect(b.teamReading).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("starts a second move from the order the first one saved, before the list is read again", async () => {
    const third: TeamPageItem = { ...LINK, id: "i3", title: "Songs" };
    await section(true, { ...filled, items: [LINK, PDF, third] });
    b.teamReading.mockReturnValue(new Promise(() => undefined));
    await choose(1, FIRST, "Move down");
    await choose(2, ["Edit title", "Move up", "Move down", "Delete", "Cancel"], "Move down");
    expect(b.teamReorderItems.mock.calls.map(([, ids]) => ids)).toEqual([
      ["i2", "i1", "i3"],
      ["i2", "i3", "i1"],
    ]);
  });

  it("asks before it deletes, and says when it couldn't", async () => {
    await section(true);
    await choose(1, FIRST, "Delete");
    expect(b.teamDeleteItem).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe("Delete Slides?");
    b.teamDeleteItem.mockResolvedValue({ ok: false, message: "Couldn't delete Slides. Try again." });
    await act(async () => buttons[1].onPress());
    expect(b.teamDeleteItem).toHaveBeenCalledWith(LINK);
    expect(alert).toHaveBeenLastCalledWith("Couldn’t delete Slides. Try again.");
  });

  it("opens the title form with the title it has", async () => {
    await section(true);
    await choose(1, FIRST, "Edit title");
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/g/g1/group/serving/team-item",
      params: { teamId: "t1", kind: "title", itemId: "i1" },
    });
  });
});

const press = (label: string) => fireEvent.press(screen.getByLabelText(`bar: ${label}`));
const type = (testID: string, value: string) => fireEvent.changeText(screen.getByTestId(testID), value);

describe("Edit About", () => {
  it("starts from what is stored, saves and closes with no message", async () => {
    await within(<TeamAboutForm />);
    expect((await screen.findByTestId("team-about-text")).props.value).toBe(filled.about!.text);
    await type("team-about-text", "New");
    await press("Save");
    expect(b.teamSaveAbout).toHaveBeenCalledWith("t1", "New");
    expect(mockBack).toHaveBeenCalled();
    expect(teamPageNotice.take()).toEqual({ ok: true, message: "" });
  });

  it("refuses 5,001 characters, and keeps the text when a save fails", async () => {
    await within(<TeamAboutForm />);
    await screen.findByTestId("team-about-text");
    await type("team-about-text", "a".repeat(5001));
    await press("Save");
    expect(screen.getByText("About can be up to 5,000 characters.")).toBeTruthy();
    expect(b.teamSaveAbout).not.toHaveBeenCalled();
    b.teamSaveAbout.mockRejectedValue(new Error("offline"));
    await type("team-about-text", "a".repeat(5000));
    await press("Save");
    expect(screen.getByText("Couldn’t save About. Try again.")).toBeTruthy();
    expect(screen.getByTestId("team-about-text").props.value).toHaveLength(5000);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("can't save over an About it couldn't read", async () => {
    b.teamReading.mockResolvedValue({ about: null, items: [] });
    await within(<TeamAboutForm />);
    expect(await screen.findByText("Couldn’t load About. Try again.")).toBeTruthy();
    await press("Save");
    expect(b.teamSaveAbout).not.toHaveBeenCalled();
  });
});

describe("leaving a form", () => {
  it.each([
    ["About", { teamId: "t1" }, <TeamAboutForm key="about" />, "team-about-text"],
    ["a title", { teamId: "t1", kind: "title", itemId: "i1" }, <TeamItemForm key="item" />, "team-item-title"],
  ])("closes at once with nothing typed, and asks before it drops %s", async (_what, params, form, field) => {
    mockParams = params;
    await within(form);
    await screen.findByTestId(field);
    expect(mockScreen).toHaveBeenLastCalledWith(expect.objectContaining({ gestureEnabled: true }));
    await press("Cancel");
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    await type(field, "Half a sent");
    expect(mockScreen).toHaveBeenLastCalledWith(expect.objectContaining({ gestureEnabled: false }));
    await press("Cancel");
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe("Leave without saving?");
    expect(mockBack).toHaveBeenCalledTimes(1);
    await act(async () => buttons[1].onPress());
    expect(mockBack).toHaveBeenCalledTimes(2);
  });
});

describe("the link, PDF and title forms", () => {
  it("adds a link, and names what is wrong first", async () => {
    mockParams = { teamId: "t1", kind: "link" };
    await within(<TeamItemForm />);
    await type("team-item-link", "http://notes.test");
    await press("Add link");
    expect(screen.getByText("Title is required.")).toBeTruthy();
    expect(screen.getByText("Enter a link that starts with https://.")).toBeTruthy();
    expect(b.teamAddLink).not.toHaveBeenCalled();
    await type("team-item-title", " Notes ");
    await type("team-item-link", " https://notes.test ");
    await press("Add link");
    expect(b.teamAddLink).toHaveBeenCalledWith("t1", { title: "Notes", url: "https://notes.test" });
    expect(mockBack).toHaveBeenCalled();
  });

  it("keeps the form when another editor took the last place", async () => {
    mockParams = { teamId: "t1", kind: "link" };
    b.teamAddLink.mockResolvedValue({ ok: false, message: FULL });
    await within(<TeamItemForm />);
    await type("team-item-title", "Notes");
    await type("team-item-link", "https://notes.test");
    await press("Add link");
    expect(screen.getByText(FULL)).toBeTruthy();
    expect(screen.getByTestId("team-item-link").props.value).toBe("https://notes.test");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("starts a title from what is stored now, and says so when it can't be read or is gone", async () => {
    mockParams = { teamId: "t1", kind: "title", itemId: "i1" };
    b.teamReading.mockResolvedValueOnce({ ...filled, items: null });
    await within(<TeamItemForm />);
    expect(await screen.findByText("Couldn’t load the files and links. Try again.")).toBeTruthy();
    expect(screen.queryByTestId("team-item-title")).toBeNull();
    b.teamReading.mockResolvedValue({ ...filled, items: [{ ...LINK, title: "New slides" }] });
    await fireEvent.press(screen.getByText("Try again"));
    expect((await screen.findByTestId("team-item-title")).props.value).toBe("New slides");
    await screen.unmount();
    b.teamReading.mockResolvedValue({ ...filled, items: [PDF] });
    await within(<TeamItemForm />);
    expect(await screen.findByText("This item has been deleted.")).toBeTruthy();
  });

  it("changes only the title, up to 80 characters", async () => {
    mockParams = { teamId: "t1", kind: "title", itemId: "i1" };
    await within(<TeamItemForm />);
    expect(screen.queryByTestId("team-item-link")).toBeNull();
    expect(screen.queryByTestId("team-item-choose-pdf")).toBeNull();
    await type("team-item-title", "a".repeat(81));
    await press("Save");
    expect(screen.getByText("Title can be up to 80 characters.")).toBeTruthy();
    await type("team-item-title", "Notes");
    await press("Save");
    expect(b.teamRenameItem).toHaveBeenCalledWith("i1", "Notes");
  });

  it.each([
    ["notPdf", "Choose a PDF."],
    ["tooLarge", "Choose a PDF of 10 MB or smaller."],
  ] as const)("says why a file is refused: %s", async (kind, sentence) => {
    mockParams = { teamId: "t1", kind: "pdf" };
    jest.mocked(pickPdf).mockResolvedValue({ kind });
    await within(<TeamItemForm />);
    await fireEvent.press(screen.getByTestId("team-item-choose-pdf"));
    expect(screen.getByText(sentence)).toBeTruthy();
    await type("team-item-title", "Guide");
    await press("Add PDF");
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(b.teamAddPdf).not.toHaveBeenCalled();
  });

  it("sends a PDF again under the same id after a failure", async () => {
    mockParams = { teamId: "t1", kind: "pdf" };
    const pdf = new ArrayBuffer(4);
    jest.mocked(pickPdf).mockResolvedValue({ kind: "picked", name: "guide.pdf", pdf });
    b.teamAddPdf.mockResolvedValueOnce({ ok: false, message: "Couldn't add the PDF. Try again." });
    await within(<TeamItemForm />);
    await fireEvent.press(screen.getByTestId("team-item-choose-pdf"));
    expect(screen.getByText("guide.pdf")).toBeTruthy();
    await type("team-item-title", "Guide");
    await press("Add PDF");
    expect(screen.getByText("Couldn’t add the PDF. Try again.")).toBeTruthy();
    await press("Add PDF");
    expect(b.teamAddPdf.mock.calls).toEqual([
      ["t1", { id: "id-1", title: "Guide", pdf }],
      ["t1", { id: "id-1", title: "Guide", pdf }],
    ]);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
