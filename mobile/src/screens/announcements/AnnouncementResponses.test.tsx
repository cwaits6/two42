import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import { ReadError } from "@/data/backend";
import type { Viewer } from "@/data/types";
import { setBlocked } from "@/screens/messages/blocks";
import { backend } from "@/services";
import { reportTargets } from "@/screens/reportTarget";
import { showActionSheet } from "@/ui/actionSheet";
import { reactionUsage } from "@/ui/reactions/reactionUsage";
import type { AnnouncementResponsesView } from "@/shared/announcementResponses";

import { AnnouncementResponses } from "./AnnouncementResponses";

const mockGroup = { groupId: "g1", name: "Group A", isLeader: false, permissions: [] as string[], color: "" };

jest.mock("@/services", () => ({
  backend: {
    announcementResponses: jest.fn(),
    setAnnouncementReaction: jest.fn(),
    addAnnouncementComment: jest.fn(),
    saveAnnouncementComment: jest.fn(),
    deleteAnnouncementComment: jest.fn(),
    blockPerson: jest.fn(async () => ({ ok: true })),
  },
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: mockPush }) }));
jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));
jest.mock("@/ui/reactions/reactionUsage", () => ({
  reactionUsage: {
    held: jest.fn(() => null),
    load: jest.fn(async () => ["❤️", "👍", "😂", "🙏", "😮", "😢"]),
    record: jest.fn(async () => undefined),
    heldSkinTone: jest.fn(() => null),
    skinTone: jest.fn(async () => 0),
    setSkinTone: jest.fn(async () => undefined),
  },
}));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({ viewer: { userId: "me", orgId: "o1", timeZone: "America/New_York" }, group: mockGroup }),
}));

const api = jest.mocked(backend);
const now = new Date().toISOString();
const theirs = { id: "c1", writer: "Ava Sampleton", body: "We’ll bring a salad.", created_at: now, edited: true, mine: false };
const mine = { id: "c2", writer: "Henry Mockingham", body: "Count us in", created_at: now, edited: false, mine: true };

const responses = (over: Partial<AnnouncementResponsesView> = {}): AnnouncementResponsesView => ({
  reactions: [
    { emoji: "👍", count: 2, mine: false, names: ["Ava Sampleton", "Noah Sampleton"] },
    { emoji: "🥳", count: 1, mine: true, names: ["You"] },
  ],
  comments: [theirs, mine],
  ...over,
});

async function show(data = responses(), title?: string) {
  api.announcementResponses.mockResolvedValue(data);
  await render(<AnnouncementResponses announcementId="a1" title={title} />);
  await screen.findByText("Comments");
}

/** Presses the destructive button of the last alert shown. */
async function confirmAlert() {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
  await buttons.find((b) => b.style === "destructive")!.onPress!();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGroup.isLeader = false;
  mockGroup.permissions = [];
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

describe("AnnouncementResponses", () => {
  it("opens Report comment from the menu on someone else's comment, and offers no menu on the viewer's own", async () => {
    await show(responses(), "Potluck Sunday");
    const menus = screen.getAllByLabelText("More actions");
    expect(menus).toHaveLength(1);
    await fireEvent.press(menus[0]);
    const [options, choose] = jest.mocked(showActionSheet).mock.calls[0];
    expect(options.options).toEqual(["Report comment", "Cancel"]);
    choose(0);
    expect(reportTargets.get()).toEqual({
      kind: "announcement_comment",
      id: "c1",
      writer: "Ava Sampleton",
      text: "We’ll bring a salad.",
      where: "Comment on the announcement “Potluck Sunday” in Group A",
    });
    expect(mockPush).toHaveBeenCalledWith("/report?kind=announcement_comment&id=c1");
  });

  it("keeps Edit and Delete where they were on the viewer's own comment", async () => {
    await show();
    expect(screen.getByLabelText("Edit comment")).toBeTruthy();
    expect(screen.getByLabelText("Delete comment")).toBeTruthy();
  });

  it("shows the reaction row, the other emojis in use, their counts and which are the viewer's", async () => {
    await show();
    expect(screen.getByLabelText("👍 2, add your reaction").props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByLabelText("🥳 1, remove your reaction").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText("React with ❤️")).toBeTruthy();
    expect(screen.getByLabelText("React with another emoji")).toBeTruthy();
    expect(screen.getByText("3 reactions")).toBeTruthy();
  });

  it("adds the viewer's reaction and counts it", async () => {
    api.setAnnouncementReaction.mockResolvedValue({ ok: true });
    await show();
    await fireEvent.press(screen.getByLabelText("👍 2, add your reaction"));
    expect(api.setAnnouncementReaction).toHaveBeenCalledWith(expect.anything(), "a1", "👍", true);
    expect(await screen.findByLabelText("👍 3, remove your reaction")).toBeTruthy();
    expect(screen.getByText("4 reactions")).toBeTruthy();
  });

  it("removes the viewer's reaction, and drops an emoji nobody is left on", async () => {
    api.setAnnouncementReaction.mockResolvedValue({ ok: true });
    await show();
    await fireEvent.press(screen.getByLabelText("🥳 1, remove your reaction"));
    expect(api.setAnnouncementReaction).toHaveBeenCalledWith(expect.anything(), "a1", "🥳", false);
    await waitFor(() => expect(screen.queryByLabelText(/🥳/)).toBeNull());
    expect(screen.getByText("2 reactions")).toBeTruthy();
  });

  it("keeps the count and says why when a reaction is refused", async () => {
    api.setAnnouncementReaction.mockResolvedValue({ ok: false, message: "Couldn't add your reaction. Try again." });
    await show();
    await fireEvent.press(screen.getByLabelText("👍 2, add your reaction"));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Not saved", "Couldn't add your reaction. Try again."));
    expect(screen.getByLabelText("👍 2, add your reaction")).toBeTruthy();
  });

  it("adds an emoji chosen in the picker, and counts it toward the viewer's most used", async () => {
    api.setAnnouncementReaction.mockResolvedValue({ ok: true });
    await show();
    expect(screen.queryByLabelText("Emoji")).toBeNull();
    await fireEvent.press(screen.getByLabelText("React with another emoji"));
    await fireEvent.changeText(await screen.findByLabelText("Search emoji"), "raising hands");
    await fireEvent.press(await screen.findByLabelText("raising hands"));
    expect(api.setAnnouncementReaction).toHaveBeenCalledWith(expect.anything(), "a1", "🙌", true);
    expect(await screen.findByLabelText("🙌 1, remove your reaction")).toBeTruthy();
    expect(screen.queryByLabelText("Search emoji")).toBeNull();
    await waitFor(() => expect(reactionUsage.record).toHaveBeenCalledWith("me", "🙌"));
  });

  it("lists who reacted, by emoji, when the total is opened", async () => {
    await show();
    expect(screen.queryByText(/Ava Sampleton, Noah Sampleton/)).toBeNull();
    await fireEvent.press(screen.getByText("3 reactions"));
    expect(screen.getByText("👍  Ava Sampleton, Noah Sampleton")).toBeTruthy();
    expect(screen.getByText("🥳  You")).toBeTruthy();
  });

  it("marks an edited comment, and offers a member Edit and Delete on their own comment only", async () => {
    await show();
    expect(screen.getByText(/· Edited$/)).toBeTruthy();
    expect(screen.getAllByLabelText("Edit comment")).toHaveLength(1);
    expect(screen.getAllByLabelText("Delete comment")).toHaveLength(1);
  });

  it("offers whoever manages announcements Delete on every comment, and Edit only on their own", async () => {
    mockGroup.permissions = ["announcements"];
    await show();
    expect(screen.getAllByLabelText("Delete comment")).toHaveLength(2);
    expect(screen.getAllByLabelText("Edit comment")).toHaveLength(1);
  });

  it("posts a comment and shows it without reading again", async () => {
    api.addAnnouncementComment.mockResolvedValue({ ok: true, comment: { ...mine, id: "c3", body: "See you there" } });
    await show();
    await fireEvent.changeText(screen.getByLabelText("Add a comment"), "  See you there ");
    await fireEvent.press(screen.getByText("Post comment"));
    expect(api.addAnnouncementComment).toHaveBeenCalledWith(expect.anything(), "a1", "See you there");
    expect(await screen.findByText("See you there")).toBeTruthy();
    expect(api.announcementResponses).toHaveBeenCalledTimes(1);
  });

  it("shows a posted comment once when a read has brought it before the post is answered", async () => {
    const posted = { ...mine, id: "c3", body: "See you there" };
    api.addAnnouncementComment.mockResolvedValue({ ok: true, comment: posted });
    await show(responses({ comments: [theirs, mine, posted] }));
    await fireEvent.changeText(screen.getByLabelText("Add a comment"), "See you there");
    await fireEvent.press(screen.getByText("Post comment"));
    expect(screen.queryByDisplayValue("See you there")).toBeNull();
    expect(screen.getAllByText("See you there")).toHaveLength(1);
  });

  it("keeps the draft and shows the refusal when the post fails", async () => {
    api.addAnnouncementComment.mockResolvedValue({ ok: false, message: "Couldn't post your comment. Try again." });
    await show();
    await fireEvent.changeText(screen.getByLabelText("Add a comment"), "See you there");
    await fireEvent.press(screen.getByText("Post comment"));
    expect(await screen.findByText("Couldn't post your comment. Try again.")).toBeTruthy();
    expect(screen.getByDisplayValue("See you there")).toBeTruthy();
  });

  it("edits the viewer's own comment in place", async () => {
    api.saveAnnouncementComment.mockResolvedValue({ ok: true, comment: { ...mine, body: "Count four of us in", edited: true } });
    await show(responses({ comments: [mine] }));
    await fireEvent.press(screen.getByLabelText("Edit comment"));
    expect(screen.getByLabelText("Edit your comment").props.value).toBe("Count us in");
    await fireEvent.changeText(screen.getByLabelText("Edit your comment"), "Count four of us in");
    await fireEvent.press(screen.getByText("Save comment"));
    expect(api.saveAnnouncementComment).toHaveBeenCalledWith(expect.anything(), "c2", "Count four of us in");
    expect(await screen.findByText("Count four of us in")).toBeTruthy();
    expect(screen.getByText(/· Edited$/)).toBeTruthy();
    expect(screen.queryByLabelText("Edit your comment")).toBeNull();
  });

  it("opens the editor on the comment as it is stored now, not as the page showed it", async () => {
    await show(responses({ comments: [mine] }));
    let land: (data: AnnouncementResponsesView) => void = () => {};
    api.announcementResponses.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await fireEvent.press(screen.getByLabelText("Edit comment"));
    expect(screen.queryByLabelText("Edit your comment")).toBeNull();
    expect(screen.getByLabelText("Loading your comment")).toBeTruthy();
    await act(async () => land(responses({ comments: [{ ...mine, body: "Changed on another phone" }] })));
    expect(screen.getByLabelText("Edit your comment").props.value).toBe("Changed on another phone");
  });

  it("opens no editor for a comment deleted since, or one that can't be read until it can", async () => {
    await show(responses({ comments: [mine] }));
    api.announcementResponses.mockRejectedValueOnce(new ReadError("R1"));
    await fireEvent.press(screen.getByLabelText("Edit comment"));
    expect(screen.queryByLabelText("Edit your comment")).toBeNull();
    expect(screen.getByText("Count us in")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("announcement-comment-edit-retry"));
    expect(screen.getByLabelText("Edit your comment")).toBeTruthy();
    await fireEvent.press(screen.getByText("Cancel"));
    api.announcementResponses.mockResolvedValue(responses({ comments: [theirs] }));
    await fireEvent.press(screen.getByLabelText("Edit comment"));
    expect(screen.queryByLabelText("Edit your comment")).toBeNull();
    expect(screen.queryByText("Count us in")).toBeNull();
  });

  it("keeps what was typed when a new read brings other text", async () => {
    await show(responses({ comments: [mine] }));
    await fireEvent.press(screen.getByLabelText("Edit comment"));
    await fireEvent.changeText(screen.getByLabelText("Edit your comment"), "Being typed");
    api.announcementResponses.mockResolvedValue(responses({ comments: [{ ...mine, body: "Changed on another phone" }] }));
    await act(async () => void (await setBlocked({ userId: "me", orgId: "o1" } as Viewer, { id: "p9", firstName: "Bo" }, true)));
    expect(api.announcementResponses).toHaveBeenCalledTimes(3);
    expect(screen.getByLabelText("Edit your comment").props.value).toBe("Being typed");
  });

  it("leaves the comment as it was when the edit is cancelled", async () => {
    await show(responses({ comments: [mine] }));
    await fireEvent.press(screen.getByLabelText("Edit comment"));
    await fireEvent.changeText(screen.getByLabelText("Edit your comment"), "Something else");
    await fireEvent.press(screen.getByText("Cancel"));
    expect(screen.getByText("Count us in")).toBeTruthy();
    expect(api.saveAnnouncementComment).not.toHaveBeenCalled();
  });

  it("deletes a comment only after the confirmation", async () => {
    api.deleteAnnouncementComment.mockResolvedValue({ ok: true });
    await show();
    await fireEvent.press(screen.getByLabelText("Delete comment"));
    expect(Alert.alert).toHaveBeenCalledWith(
      "Delete this comment?",
      "It’s gone for good, for you and for everyone in the group.",
      expect.anything(),
    );
    expect(api.deleteAnnouncementComment).not.toHaveBeenCalled();
    await confirmAlert();
    expect(api.deleteAnnouncementComment).toHaveBeenCalledWith(expect.anything(), "c2");
    await waitFor(() => expect(screen.queryByText("Count us in")).toBeNull());
    expect(screen.getByText("We’ll bring a salad.")).toBeTruthy();
  });

  it("keeps the comment and says why when the delete is refused", async () => {
    api.deleteAnnouncementComment.mockResolvedValue({ ok: false, message: "Couldn't delete the comment. Try again." });
    await show();
    await fireEvent.press(screen.getByLabelText("Delete comment"));
    await confirmAlert();
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Not deleted", "Couldn't delete the comment. Try again."));
    expect(screen.getByText("Count us in")).toBeTruthy();
  });

  it("says reactions and comments couldn't load, and offers neither, when the read fails", async () => {
    api.announcementResponses.mockRejectedValue(new ReadError("ref-1"));
    await render(<AnnouncementResponses announcementId="a1" />);
    expect(await screen.findByText("Reactions and comments couldn’t load.")).toBeTruthy();
    expect(screen.queryByText("Post comment")).toBeNull();
    expect(screen.queryByLabelText("React with 👍")).toBeNull();
  });

  it("gives every reaction chip a touch target of at least 44 points", async () => {
    await show();
    for (const label of ["👍 2, add your reaction", "React with ❤️", "React with another emoji"]) {
      const style = screen.getByLabelText(label).props.style;
      const flat = Object.assign({}, ...[style].flat(3).filter(Boolean));
      expect(flat.minHeight).toBeGreaterThanOrEqual(44);
      expect(flat.minWidth).toBeGreaterThanOrEqual(44);
    }
  });
});
