import { fireEvent, render, screen } from "@testing-library/react-native";

import { showActionSheet } from "@/ui/actionSheet";

import type { WriteResult } from "@/data/backend";
import type { PrayerComment, PrayerWallRow } from "@/data/types";

import { PrayerThread } from "./PrayerThread";

jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));

const request = (over: Partial<PrayerWallRow> = {}) =>
  ({ id: "r1", is_anonymous: false, mine: false, first_name: "Ada", last_name: "Author", ...over }) as PrayerWallRow;

const comment = (over: Partial<PrayerComment> = {}): PrayerComment => ({
  id: "c1",
  request_id: "r1",
  body: "Praying with you.",
  only_asker: false,
  hide_name: false,
  created_at: new Date().toISOString(),
  mine: false,
  can_delete: false,
  first_name: "Ben",
  last_name: "Writer",
  preferred_name: null,
  suffix: null,
  ...over,
});

const show = (
  row: PrayerWallRow,
  comments: PrayerComment[] | null = [],
  onComment: () => Promise<WriteResult> = async () => ({ ok: true }),
  onDeleteComment: (comment: PrayerComment) => void = () => {},
  onReportComment?: (comment: PrayerComment) => void,
) =>
  render(
    <PrayerThread
      request={row}
      comments={comments}
      zone="America/New_York"
      onComment={onComment}
      onDeleteComment={onDeleteComment}
      onReportComment={onReportComment}
    />,
  );

describe("PrayerThread", () => {
  it("names a comment's writer, and shows a hidden-name comment as Anonymous", async () => {
    await show(request(), [comment(), comment({ id: "c2", hide_name: true, first_name: null, last_name: null, mine: true, only_asker: true })]);
    expect(screen.getByText("Ben Writer")).toBeTruthy();
    expect(screen.getByText("Anonymous")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.getByText("Private")).toBeTruthy();
  });

  it("says comments couldn't load, and offers no way to add one, when they couldn't be read", async () => {
    await show(request(), null);
    expect(screen.getByText("Comments couldn’t load.")).toBeTruthy();
    expect(screen.queryByText("Post comment")).toBeNull();
  });

  it("posts a private comment to the person who asked", async () => {
    const onComment = jest.fn(async () => ({ ok: true as const }));
    await show(request(), [], onComment);
    await fireEvent.changeText(screen.getByLabelText("Add a comment"), "  Praying  ");
    await fireEvent(screen.getByLabelText("Only Ada Author can see this"), "valueChange", true);
    await fireEvent.press(screen.getByText("Post comment"));
    expect(onComment).toHaveBeenCalledWith({ body: "Praying", only_asker: true, hide_name: false });
  });

  it("offers no private comment on the viewer's own request, and starts with the name hidden on an anonymous one", async () => {
    const onComment = jest.fn(async () => ({ ok: true as const }));
    await show(request({ mine: true, is_anonymous: true }), [], onComment);
    expect(screen.queryByText(/can see this/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Add a comment"), "Thank you all");
    await fireEvent.press(screen.getByText("Post comment"));
    expect(onComment).toHaveBeenCalledWith({ body: "Thank you all", only_asker: false, hide_name: true });
  });

  it("keeps the draft and shows the refusal when the post fails", async () => {
    await show(request(), [], jest.fn(async () => ({ ok: false as const, message: "Couldn't post your comment. Try again." })));
    await fireEvent.changeText(screen.getByLabelText("Add a comment"), "Praying");
    await fireEvent.press(screen.getByText("Post comment"));
    expect(screen.getByText("Couldn't post your comment. Try again.")).toBeTruthy();
    expect(screen.getByDisplayValue("Praying")).toBeTruthy();
  });

  it("offers Delete only on the comments the route says the viewer may delete", async () => {
    const onDelete = jest.fn();
    const deletable = comment({ id: "c2", body: "Mine to delete", can_delete: true });
    await show(request(), [comment(), deletable], undefined, onDelete);
    const buttons = screen.getAllByLabelText("Delete comment");
    expect(buttons).toHaveLength(1);
    await fireEvent.press(buttons[0]);
    expect(onDelete).toHaveBeenCalledWith(deletable);
  });

  it("offers Report comment in a menu on others' comments only, beside Delete", async () => {
    const onReport = jest.fn();
    const theirs = comment({ can_delete: true });
    await show(request({ mine: true }), [theirs, comment({ id: "c2", mine: true, can_delete: true })], undefined, undefined, onReport);
    const menus = screen.getAllByLabelText("More actions");
    expect(menus).toHaveLength(1);
    expect(screen.getAllByLabelText("Delete comment")).toHaveLength(2);
    await fireEvent.press(menus[0]);
    const [options, choose] = jest.mocked(showActionSheet).mock.calls[0];
    expect(options.options).toEqual(["Report comment", "Cancel"]);
    choose(1);
    expect(onReport).not.toHaveBeenCalled();
    choose(0);
    expect(onReport).toHaveBeenCalledWith(theirs);
  });
});
