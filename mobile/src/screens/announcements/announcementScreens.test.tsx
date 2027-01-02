import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, TextInput } from "react-native";

import Announcements from "@/app/(member)/g/[groupId]/(home)/announcements/index";
import type { ManagedAnnouncement } from "@/data/types";
import { backend } from "@/services";
import { showActionSheet } from "@/ui/actionSheet";

import { AnnouncementForm } from "./AnnouncementForm";
import { announcementSession } from "./announcementSession";
import { DraftsScreen } from "./DraftsScreen";
import { AddAnnouncementScreen, EditAnnouncementScreen } from "./EditAnnouncementScreen";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockGroup = { groupId: "g1", name: "Young Couples", isLeader: true, permissions: [] as string[], color: "" };

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.Button = function ToolbarButton(props: {
    children?: string;
    onPress: () => void;
    disabled?: boolean;
    hidden?: boolean;
    accessibilityLabel?: string;
  }) {
    if (props.hidden) return null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.children}
        disabled={props.disabled}
        onPress={props.onPress}
      >
        <Text>{props.children ?? ""}</Text>
      </Pressable>
    );
  };
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo }),
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});
jest.mock("@/services", () => ({
  backend: {
    announcements: jest.fn(),
    unpublishedAnnouncements: jest.fn(),
    managedAnnouncement: jest.fn(),
    addAnnouncement: jest.fn(),
    saveAnnouncement: jest.fn(),
    deleteAnnouncement: jest.fn(),
    announcementResponses: jest.fn(),
  },
}));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({
    viewer: { userId: "u1", orgId: "o1", timeZone: "America/New_York" },
    group: mockGroup,
  }),
}));

// The library's stand-in for a text box has no setSelection.
(TextInput as unknown as { prototype: { setSelection: unknown } }).prototype.setSelection = jest.fn();

const api = jest.mocked(backend);
const DAY = 24 * 60 * 60 * 1000;

const published: ManagedAnnouncement = {
  id: "a1",
  group_id: "g1",
  title: "Potluck sign-up is open",
  content: JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: "Bring a dish.", styles: {} }] }]),
  is_published: true,
  published_at: new Date(Date.now() - 2 * DAY).toISOString(),
  created_at: new Date(Date.now() - 2 * DAY).toISOString(),
};
const draft: ManagedAnnouncement = {
  ...published,
  id: "a2",
  title: "Christmas party plans",
  is_published: false,
  published_at: null,
};
const formatted: ManagedAnnouncement = {
  ...published,
  id: "a3",
  title: "New study",
  content: JSON.stringify([{ type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Books", styles: {} }] }]),
};

function as(role: "member" | "leader" | "manager") {
  Object.assign(mockGroup, {
    isLeader: role === "leader",
    permissions: role === "manager" ? ["announcements"] : [],
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  announcementSession.say(null);
  as("leader");
  api.announcements.mockResolvedValue([published]);
  api.unpublishedAnnouncements.mockResolvedValue([draft]);
  api.addAnnouncement.mockResolvedValue({ ok: true });
  api.saveAnnouncement.mockResolvedValue({ ok: true });
  api.deleteAnnouncement.mockResolvedValue({ ok: true });
  api.announcementResponses.mockResolvedValue({ reactions: [], comments: [] });
});

describe("Announcements", () => {
  it("gives a member no Add and no Drafts and scheduled, and never reads drafts for them", async () => {
    as("member");
    await render(<Announcements />);
    expect(await screen.findByText("Potluck sign-up is open")).toBeTruthy();
    expect(screen.queryByLabelText("Add announcement")).toBeNull();
    expect(screen.queryByText("Drafts and scheduled")).toBeNull();
    expect(api.unpublishedAnnouncements).not.toHaveBeenCalled();
  });

  it.each(["leader", "manager"] as const)("gives a %s Add and Drafts and scheduled with the count", async (role) => {
    as(role);
    await render(<Announcements />);
    expect(await screen.findByText("1 announcement")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Add announcement"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/announcements/new");
    await fireEvent.press(screen.getByTestId("announcements-drafts"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/announcements/drafts");
  });

  it("says there are none only when there are no drafts or scheduled ones either", async () => {
    api.announcements.mockResolvedValue([]);
    await render(<Announcements />);
    expect(await screen.findByText("1 announcement")).toBeTruthy();
    expect(screen.queryByText("No announcements yet.")).toBeNull();
  });

  it("says there are none when nothing is published or waiting", async () => {
    api.announcements.mockResolvedValue([]);
    api.unpublishedAnnouncements.mockResolvedValue([]);
    await render(<Announcements />);
    expect(await screen.findByText("No announcements yet.")).toBeTruthy();
  });

  it("says there are none to a member with nothing published", async () => {
    as("member");
    api.announcements.mockResolvedValue([]);
    await render(<Announcements />);
    expect(await screen.findByText("No announcements yet.")).toBeTruthy();
  });

  it("reads again and says so when the form saves", async () => {
    await render(<Announcements />);
    await screen.findByText("Potluck sign-up is open");
    api.announcements.mockResolvedValue([published, { ...published, id: "a9", title: "Snow day" }]);
    await waitFor(() => announcementSession.wrote("g1", { kind: "success", text: "Announcement published." }));
    expect(await screen.findByText("Snow day")).toBeTruthy();
    expect(screen.getByText("Announcement published.")).toBeTruthy();
  });

  it("leaves out a line about another group's announcement", async () => {
    await render(<Announcements />);
    await screen.findByText("Potluck sign-up is open");
    await waitFor(() => announcementSession.wrote("g2", { kind: "success", text: "Announcement published." }));
    expect(screen.queryByText("Announcement published.")).toBeNull();
  });
});

describe("Drafts and scheduled", () => {
  it("lists each with its status and opens its edit form", async () => {
    const scheduled = { ...draft, id: "a4", title: "New study starts", is_published: true, published_at: "2099-01-04T17:00:00.000Z" };
    api.unpublishedAnnouncements.mockResolvedValue([draft, scheduled]);
    await render(<DraftsScreen />);
    expect(await screen.findByText("Christmas party plans")).toBeTruthy();
    expect(screen.getByText(/^Draft · /)).toBeTruthy();
    expect(screen.getByText("Scheduled · Jan 4, 2099")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("draft-a2"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/announcements/edit/a2");
  });

  it("says when there are none", async () => {
    api.unpublishedAnnouncements.mockResolvedValue([]);
    await render(<DraftsScreen />);
    expect(await screen.findByText("No drafts or scheduled announcements.")).toBeTruthy();
  });

  it("says when they couldn't be read", async () => {
    api.unpublishedAnnouncements.mockRejectedValue(new Error("offline"));
    await render(<DraftsScreen />);
    expect(await screen.findByText("Couldn’t load drafts and scheduled announcements.")).toBeTruthy();
  });
});

describe("Add announcement", () => {
  it("asks for a title before it stores anything", async () => {
    await render(<AnnouncementForm />);
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    expect(screen.getByText("Enter a title.")).toBeTruthy();
    expect(api.addAnnouncement).not.toHaveBeenCalled();
  });

  it("publishes now with the columns the web stores, then closes", async () => {
    await render(<AnnouncementForm />);
    await fireEvent.changeText(screen.getByTestId("announcement-title"), "  Snow day  ");
    await fireEvent.changeText(screen.getByTestId("announcement-content"), "No group tonight.\nStay safe.");
    const before = Date.now();
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    const [, groupId, input] = api.addAnnouncement.mock.calls[0];
    expect(groupId).toBe("g1");
    expect(input).toMatchObject({ title: "Snow day", is_published: true });
    expect(Date.parse(input.published_at!)).toBeGreaterThanOrEqual(before - 1000);
    expect(JSON.parse(input.content)).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "No group tonight.", styles: {} }], children: [] },
      { type: "paragraph", content: [{ type: "text", text: "Stay safe.", styles: {} }], children: [] },
    ]);
    expect(announcementSession.get().notice).toEqual({ kind: "success", text: "Announcement published." });
  });

  it("saves a draft unpublished with no date", async () => {
    await render(<AnnouncementForm />);
    await fireEvent.changeText(screen.getByTestId("announcement-title"), "Plans");
    await fireEvent.press(screen.getByText("Save as draft"));
    expect(screen.getByText("Members won't see it until you publish it.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Save draft"));
    await waitFor(() => expect(api.addAnnouncement).toHaveBeenCalled());
    expect(api.addAnnouncement.mock.calls[0][2]).toEqual({
      title: "Plans",
      content: "[]",
      is_published: false,
      published_at: null,
    });
    expect(announcementSession.get().notice?.text).toBe("Draft saved.");
  });

  it("schedules at the picked time and refuses one that has passed", async () => {
    await render(<AnnouncementForm />);
    await fireEvent.changeText(screen.getByTestId("announcement-title"), "Later");
    await fireEvent.press(screen.getByText("Schedule"));
    expect(screen.getByText(/^Times are in /)).toBeTruthy();
    const picker = screen.getByTestId("announcement-publish-on");
    await fireEvent(picker, "valueChange", {}, new Date(Date.now() - DAY));
    await fireEvent.press(screen.getByLabelText("Schedule announcement"));
    expect(screen.getByText("Enter a time that hasn't passed yet.")).toBeTruthy();
    expect(api.addAnnouncement).not.toHaveBeenCalled();

    const later = new Date("2099-03-02T15:00:00.000Z");
    await fireEvent(picker, "valueChange", {}, later);
    await fireEvent.press(screen.getByLabelText("Schedule announcement"));
    await waitFor(() => expect(api.addAnnouncement).toHaveBeenCalled());
    expect(api.addAnnouncement.mock.calls[0][2]).toMatchObject({ is_published: true, published_at: later.toISOString() });
  });

  it("stays open and shows the refusal when the write fails", async () => {
    api.addAnnouncement.mockResolvedValue({ ok: false, message: "Couldn't add the announcement. Try again." });
    await render(<AnnouncementForm />);
    await fireEvent.changeText(screen.getByTestId("announcement-title"), "Snow day");
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    expect(await screen.findByText("Couldn't add the announcement. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("is refused to someone who doesn't manage announcements", async () => {
    as("member");
    await render(<AddAnnouncementScreen />);
    expect(screen.getByText("Only people who manage this group’s announcements can add or edit them.")).toBeTruthy();
    expect(screen.queryByLabelText("Publish announcement")).toBeNull();
  });
});

describe("Edit announcement", () => {
  it("opens on the stored announcement and saves its changes", async () => {
    api.managedAnnouncement.mockResolvedValue(draft);
    await render(<EditAnnouncementScreen id="a2" />);
    expect(await screen.findByDisplayValue("Christmas party plans")).toBeTruthy();
    expect(screen.getByTestId("announcement-content")).toHaveTextContent("Bring a dish.");
    await fireEvent.press(screen.getByText("Publish now"));
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    await waitFor(() => expect(api.saveAnnouncement).toHaveBeenCalled());
    expect(api.saveAnnouncement.mock.calls[0].slice(1, 3)).toEqual(["g1", "a2"]);
    expect(api.saveAnnouncement.mock.calls[0][3]).toEqual({ title: draft.title, is_published: true, published_at: expect.any(String) });
  });

  it("goes back to Drafts and scheduled after saving a draft opened from it", async () => {
    await render(<AnnouncementForm announcement={draft} />);
    await fireEvent.press(screen.getByLabelText("Save draft"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it("closes to the list when a published announcement becomes a draft, as its own page can't show one", async () => {
    await render(<AnnouncementForm announcement={published} />);
    await fireEvent.press(screen.getByText("Save as draft"));
    await fireEvent.press(screen.getByLabelText("Save draft"));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith("/g/g1/announcements"));
    expect(mockBack).not.toHaveBeenCalled();
  });

  const older = "<h2>Books</h2><p>Pick up <b>a copy</b> at the <a href='https://example.test/desk'>desk</a>.</p><ol start='3'><li>Read</li></ol>";
  const colored = JSON.stringify([
    { type: "paragraph", props: { textAlignment: "center", textColor: "red" }, content: [{ type: "text", text: "Books", styles: { textColor: "blue" } }] },
  ]);

  it.each([
    ["with a heading", formatted.content],
    ["stored as HTML", older],
    ["with alignment and color", colored],
  ])("opens content %s and doesn't send it when only the title or the time changes", async (_kind, content) => {
    await render(<AnnouncementForm announcement={{ ...formatted, content }} />);
    expect(screen.getByTestId("announcement-content")).toHaveTextContent("Books");
    expect(screen.queryByText(/has formatting|on the web|Each line is a paragraph/)).toBeNull();
    await fireEvent.changeText(screen.getByTestId("announcement-title"), "New study starts");
    await fireEvent.press(screen.getByText("Save as draft"));
    await fireEvent.press(screen.getByLabelText("Save draft"));
    await waitFor(() => expect(api.saveAnnouncement).toHaveBeenCalled());
    expect(api.saveAnnouncement.mock.calls[0][3]).toStrictEqual({ title: "New study starts", is_published: false, published_at: null });
  });

  it("doesn't send content that was changed and changed back", async () => {
    await render(<AnnouncementForm announcement={{ ...formatted, content: older }} />);
    await fireEvent.changeText(screen.getByTestId("announcement-content"), "Books!");
    await fireEvent.changeText(screen.getByTestId("announcement-content"), "Books");
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    await waitFor(() => expect(api.saveAnnouncement).toHaveBeenCalled());
    expect(api.saveAnnouncement.mock.calls[0][3]).not.toHaveProperty("content");
  });

  it.each([
    ["makes a word italic", "Italic", { type: "paragraph", content: [{ text: "Books", styles: { italic: true } }] }],
    ["makes a word bold", "Bold", { type: "paragraph", content: [{ text: "Books", styles: { bold: true } }] }],
    ["turns a paragraph into a list", "Bullet List", { type: "bulletListItem", content: [{ text: "Books", styles: {} }] }],
  ])("sends the content when a leader only %s", async (_change, control, expected) => {
    await render(<AnnouncementForm announcement={{ ...formatted, content: "<p>Books</p>" }} />);
    const box = screen.getByTestId("announcement-content");
    await fireEvent(box, "focus");
    await fireEvent(box, "selectionChange", { nativeEvent: { selection: { start: 0, end: 5 } } });
    if (control === "Bullet List") {
      await fireEvent.press(screen.getByTestId("format-kind"));
      const [{ options }, choose] = jest.mocked(showActionSheet).mock.lastCall!;
      await act(async () => choose(options.indexOf(control)));
    } else await fireEvent.press(screen.getByLabelText(control));
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    await waitFor(() => expect(api.saveAnnouncement).toHaveBeenCalled());
    expect(JSON.parse(api.saveAnnouncement.mock.calls[0][3].content!)).toMatchObject([expected]);
  });

  it("stores a changed older announcement as the website's blocks, everything else in it kept", async () => {
    await render(<AnnouncementForm announcement={{ ...formatted, content: older }} />);
    await fireEvent.changeText(screen.getByTestId("announcement-content"), "New books");
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    await waitFor(() => expect(api.saveAnnouncement).toHaveBeenCalled());
    const words = (text: string, styles: object = {}) => ({ type: "text", text, styles });
    expect(JSON.parse(api.saveAnnouncement.mock.calls[0][3].content!)).toEqual([
      { type: "heading", props: { level: 2 }, content: [words("New books")], children: [] },
      {
        type: "paragraph",
        content: [words("Pick up "), words("a copy", { bold: true }), words(" at the "), { type: "link", href: "https://example.test/desk", content: [words("desk")] }, words(".")],
        children: [],
      },
      { type: "numberedListItem", props: { start: 3 }, content: [words("Read")], children: [] },
    ]);
  });

  it("applies a safe link still being entered, and stops the save for an unsafe one", async () => {
    await render(<AnnouncementForm announcement={{ ...formatted, content: older }} />);
    const second = screen.getByTestId("announcement-content-2");
    await fireEvent(second, "focus");
    await fireEvent(second, "selectionChange", { nativeEvent: { selection: { start: 0, end: 4 } } });
    await fireEvent.press(screen.getByLabelText("Create link"));
    await fireEvent.changeText(screen.getByTestId("link-address"), "example.com");
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    expect(screen.getByText("Enter a link that starts with http://, https://, mailto: or tel:.")).toBeTruthy();
    expect(api.saveAnnouncement).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("link-address"), "mailto:a@example.test");
    await fireEvent.press(screen.getByLabelText("Publish announcement"));
    await waitFor(() => expect(api.saveAnnouncement).toHaveBeenCalled());
    expect(JSON.parse(api.saveAnnouncement.mock.calls[0][3].content!)[1].content[0]).toMatchObject({ type: "link", href: "mailto:a@example.test" });
  });

  it("asks before it deletes, naming the announcement, then closes to the list", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<AnnouncementForm announcement={published} />);
    await fireEvent.press(screen.getByTestId("announcement-delete"));
    expect(alert).toHaveBeenCalledWith(
      "Delete Potluck sign-up is open?",
      "Members will no longer see it. This can't be undone.",
      expect.any(Array),
    );
    expect(api.deleteAnnouncement).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2]!;
    const confirm = buttons.find((b) => b.style === "destructive")!;
    expect(confirm.text).toBe("Delete");
    confirm.onPress!();
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith("/g/g1/announcements"));
    expect(api.deleteAnnouncement).toHaveBeenCalledWith(expect.anything(), "g1", "a1");
    expect(announcementSession.get().notice?.text).toBe("Announcement deleted.");
  });

  it.each([
    ["draft", () => draft],
    ["scheduled announcement", () => ({ ...draft, is_published: true, published_at: new Date(Date.now() + DAY).toISOString() })],
  ])("goes back to wherever a deleted %s was opened from, as it has no page of its own", async (_kind, target) => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<AnnouncementForm announcement={target()} />);
    await fireEvent.press(screen.getByTestId("announcement-delete"));
    alert.mock.calls.at(-1)![2]!.find((b) => b.style === "destructive")!.onPress!();
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(announcementSession.get().notice?.text).toBe("Announcement deleted.");
  });

  it("says when the announcement is gone", async () => {
    api.managedAnnouncement.mockResolvedValue(null);
    await render(<EditAnnouncementScreen id="gone" />);
    expect(await screen.findByText("This announcement isn’t available. It may have been deleted.")).toBeTruthy();
  });

  it("never reads for, or opens the form to, someone who doesn't manage announcements", async () => {
    as("member");
    await render(<EditAnnouncementScreen id="a1" />);
    expect(screen.getByText("Only people who manage this group’s announcements can add or edit them.")).toBeTruthy();
    expect(api.managedAnnouncement).not.toHaveBeenCalled();
  });
});
