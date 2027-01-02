import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import { ReadError } from "@/data/backend";
import type { ChurchReports, OpenContentReport, OpenReport } from "@/data/churchReports";
import { usePhotoLink } from "@/data/photoLinks";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { Reports } from "./Reports";

let mockViewer: Viewer;
jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  return {
    Stack: { Screen: () => null },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
  };
});
jest.mock("@/member/MemberContext", () => ({ useViewer: () => mockViewer }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: jest.fn(() => null) }));
jest.mock("@/services", () => ({
  backend: { churchReports: jest.fn(), dismissChurchReport: jest.fn(), deleteReported: jest.fn() },
}));

const b = jest.mocked(backend);
const admin = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;
const alert = jest.spyOn(Alert, "alert");

const person = (first_name: string, last_name: string) => ({ first_name, last_name, preferred_name: null, suffix: null });
const ana = person("Ana", "Okafor");
const ben = person("Ben", "Hale");

const message = (over: Partial<OpenReport> = {}): OpenReport => ({
  id: "r1",
  reported_text: "Reported words",
  photo_count: 0,
  note: null,
  created_at: "2026-12-17T15:00:00Z",
  message_deleted: false,
  reporter: ana,
  sender: ben,
  earlier: [],
  ...over,
});
const post = (over: Partial<OpenContentReport> = {}): OpenContentReport => ({
  id: "c1",
  kind: "prayer_request",
  author: ben,
  anonymous: false,
  group_name: "Tuesday Group",
  parent_title: null,
  text: "Request words",
  note: null,
  created_at: "2026-12-16T15:00:00Z",
  reporter: ana,
  has_photo: false,
  ...over,
});
const page = (over: Partial<ChurchReports> = {}): ChurchReports => ({
  reports: [],
  removed: [],
  content: [],
  deletedContent: [],
  photos: {},
  contentPhotos: {},
  ...over,
});

/** Presses the alert button with this label, from the latest alert. */
async function answer(label: string) {
  const buttons = (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  await act(async () => buttons.find((button) => button.text === label)?.onPress?.());
}

async function open(over: Partial<ChurchReports>) {
  b.churchReports.mockResolvedValue(page(over));
  const view = await render(<Reports />);
  await waitFor(() => expect(screen.queryByLabelText("Loading reports")).toBeNull());
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockViewer = admin;
  alert.mockImplementation(() => {});
});

it.each(["member", "leader"])("turns away a %s without reading anything", async (role) => {
  mockViewer = { ...admin, role } as Viewer;
  await render(<Reports />);
  expect(screen.getByText("Redirect to /profile")).toBeTruthy();
  expect(b.churchReports).not.toHaveBeenCalled();
});

describe("what a report shows", () => {
  it("says there are none, with no Removed part", async () => {
    await open({});
    expect(screen.getByText("No open reports.")).toBeTruthy();
    expect(screen.queryByText("Removed")).toBeNull();
  });

  it("shows a failed read with its reference, and tries again", async () => {
    b.churchReports.mockRejectedValueOnce(new ReadError("REF42"));
    await render(<Reports />);
    expect(await screen.findByText("Reference: REF42")).toBeTruthy();
    expect(screen.queryByText("No open reports.")).toBeNull();
    b.churchReports.mockResolvedValue(page());
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("No open reports.")).toBeTruthy();
  });

  it("shows a message with its note, earlier messages and who and when", async () => {
    await open({
      reports: [
        message({
          note: "Not kind",
          earlier: [
            { position: 1, body: "First words", has_photo: false, sender: ana },
            { position: 2, body: null, has_photo: true, sender: null },
          ],
        }),
      ],
    });
    expect(screen.getByText("Message")).toBeTruthy();
    expect(screen.getByText("From Ben Hale")).toBeTruthy();
    expect(screen.getByText("Reported by Ana Okafor on Dec 17, 2026, 10:00 AM")).toBeTruthy();
    expect(screen.getByText("Reported words")).toBeTruthy();
    expect(screen.getByText(/Not kind/)).toBeTruthy();
    const [first, second] = screen.getAllByTestId("earlier-message");
    expect(within(first).getByText("First words")).toBeTruthy();
    expect(within(second).getByText("someone no longer in Messages")).toBeTruthy();
    expect(within(second).getByText("Photo, not sent with the report")).toBeTruthy();
  });

  it.each([
    [post(), "Prayer request", "Prayer request in Tuesday Group", "Ben Hale"],
    [post({ kind: "prayer_comment", anonymous: true, author: null }), "Prayer comment", "Comment on a prayer request in Tuesday Group", "Anonymous"],
    [post({ kind: "announcement_comment", parent_title: "Picnic", author: null }), "Announcement comment", "Comment on “Picnic” in Tuesday Group", "A deleted account"],
  ])("shows %#: its kind, where it was posted and who wrote it", async (report, kind, where, writer) => {
    await open({ content: [report] });
    expect(screen.getAllByText(kind).length).toBeGreaterThan(0);
    expect(screen.getByText(where)).toBeTruthy();
    const copy = within(screen.getByTestId("content-copy"));
    expect(copy.getByText(writer)).toBeTruthy();
    expect(copy.getByText("Request words")).toBeTruthy();
    expect(screen.getByText("Reported by Ana Okafor · Dec 16, 2026, 10:00 AM")).toBeTruthy();
  });

  it("says when the text isn't available and when the reporter's account is gone", async () => {
    await open({ content: [post({ text: null, reporter: null })] });
    expect(screen.getByText("The text isn’t available.")).toBeTruthy();
    expect(screen.getByText(/^Reported by a deleted account/)).toBeTruthy();
  });

  it("puts every kind in one list, newest first", async () => {
    await open({ reports: [message({ id: "old", created_at: "2026-12-01T00:00:00Z" })], content: [post()] });
    expect(screen.getAllByText(/^(From Ben Hale|Prayer request in Tuesday Group)$/).map((line) => line.props.children)).toEqual([
      "Prayer request in Tuesday Group",
      "From Ben Hale",
    ]);
  });

  it("lists what was removed, without buttons", async () => {
    await open({
      removed: [{ id: "x1", reported_text: null, photo_count: 2, resolved_at: "2026-12-18T15:00:00Z", sender: ben, resolver: ana }],
      deletedContent: [{ ...post({ id: "x2", kind: "prayer_comment" }), resolved_at: "2026-12-19T15:00:00Z", resolver: null }],
    });
    expect(screen.getByText("Messages, posts, comments and photos deleted in the last 30 days.")).toBeTruthy();
    expect(within(screen.getByTestId("removed-x1")).getByText("Photos")).toBeTruthy();
    expect(screen.getByText("Removed by Ana Okafor on Dec 18, 2026, 10:00 AM")).toBeTruthy();
    expect(screen.getByText("Deleted by a deleted account on Dec 19, 2026, 10:00 AM")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("photos", () => {
  it("are never cached or asked of the app's kept links, in the list and full screen", async () => {
    await open({
      reports: [message({ photo_count: 3 })],
      photos: { r1: ["https://signed/0", "https://signed/1"] },
      content: [post({ kind: "profile", text: "Ben Hale", has_photo: true })],
      contentPhotos: { c1: "https://signed/c1" },
    });
    const photos = screen.getAllByTestId("report-photo", { includeHiddenElements: true });
    expect(photos.map((photo) => photo.props.source[0].uri)).toEqual(["https://signed/0", "https://signed/1", "https://signed/c1"]);
    for (const photo of photos) expect(photo.props.cachePolicy).toBe("none");
    expect(screen.getByText("1 photo isn't available.")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Photo 2 of 3 in the reported message"));
    const full = screen.getByTestId("photo-viewer-photo", { includeHiddenElements: true });
    expect(full.props.source).toEqual([{ uri: "https://signed/1" }]);
    expect(full.props.cachePolicy).toBe("none");
    expect(jest.mocked(usePhotoLink).mock.calls.every(([stored]) => !stored)).toBe(true);
  });

  it("that fail to load count as not available", async () => {
    await open({ reports: [message({ photo_count: 2 })], photos: { r1: ["https://signed/0", "https://signed/1"] } });
    await fireEvent(screen.getAllByTestId("report-photo", { includeHiddenElements: true })[0], "error", { nativeEvent: { error: "expired" } });
    expect(screen.getByText("1 photo isn't available.")).toBeTruthy();
    expect(screen.getByLabelText("Photo 2 of 2 in the reported message")).toBeTruthy();
    expect(screen.queryByLabelText("Photo 1 of 2 in the reported message")).toBeNull();
  });
});

describe("acting on a report", () => {
  it.each([
    ["Delete message", { reports: [message()] }, "Delete this message?", "Everyone in the conversation sees “Removed by the church” in its place. This can’t be undone.", { id: "r1", kind: "message" }, "Message deleted."],
    ["Delete request", { content: [post()] }, "Delete this prayer request?", "It’s deleted with its comments, for everyone who could see it. This can’t be undone.", { id: "c1", kind: "prayer_request" }, "Request deleted."],
    ["Delete comment", { content: [post({ kind: "prayer_comment" })] }, "Delete this comment?", "It’s deleted for everyone who could see it. This can’t be undone.", { id: "c1", kind: "prayer_comment" }, "Comment deleted."],
    ["Delete photo", { content: [post({ kind: "profile", text: "Ben Hale", has_photo: true })] }, "Delete this photo?", "Ben Hale’s photo is deleted from the directory. The name stays. This can’t be undone.", { id: "c1", kind: "profile" }, "Photo deleted."],
  ] as const)("%s asks the web's question and deletes only when agreed", async (label, over, title, description, ref, done) => {
    await open(over as unknown as Partial<ChurchReports>);
    b.deleteReported.mockResolvedValue({ ok: true, outcome: "deleted" });
    await fireEvent.press(screen.getByLabelText(label));
    expect(alert.mock.calls[0].slice(0, 2)).toEqual([title, description]);
    expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(["Cancel", label]);
    await answer("Cancel");
    expect(b.deleteReported).not.toHaveBeenCalled();
    await answer(label);
    expect(b.deleteReported).toHaveBeenCalledWith(ref);
    expect(await screen.findByText(done)).toBeTruthy();
    // The read after it still holds the report here; the card stays gone.
    expect(b.churchReports).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText(label)).toBeNull();
  });

  it("dismisses without asking", async () => {
    await open({ reports: [message()] });
    b.dismissChurchReport.mockResolvedValue({ ok: true });
    await fireEvent.press(screen.getByLabelText("Dismiss"));
    expect(alert).not.toHaveBeenCalled();
    expect(b.dismissChurchReport).toHaveBeenCalledWith({ id: "r1", kind: "message" });
    expect(await screen.findByText("Report dismissed.")).toBeTruthy();
    expect(screen.getByText("No open reports.")).toBeTruthy();
  });

  it.each([
    ["closed", "That report was already closed."],
    ["gone", "It was already deleted. The report is closed."],
  ] as const)("says so when it was %s first", async (outcome, words) => {
    await open({ content: [post()] });
    b.deleteReported.mockResolvedValue({ ok: true, outcome });
    b.churchReports.mockResolvedValue(page());
    await fireEvent.press(screen.getByLabelText("Delete request"));
    await answer("Delete request");
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByLabelText("Delete request")).toBeNull();
  });

  it("shows the report again, without the delete, when it is still open after its message went with the event", async () => {
    await open({ reports: [message()] });
    b.deleteReported.mockResolvedValue({ ok: true, outcome: "closed" });
    let land: (reports: ChurchReports) => void = () => {};
    b.churchReports.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await fireEvent.press(screen.getByLabelText("Delete message"));
    await answer("Delete message");
    expect(await screen.findByText("That report was already closed.")).toBeTruthy();
    expect(screen.queryByText("Reported words")).toBeNull();
    await act(async () => land(page({ reports: [message({ message_deleted: true })] })));
    expect(screen.getByText("Reported words")).toBeTruthy();
    expect(screen.queryByText("That report was already closed.")).toBeNull();
    expect(screen.queryByText("No open reports.")).toBeNull();
    expect(screen.queryByLabelText("Delete message")).toBeNull();
    expect(screen.getByLabelText("Dismiss")).toBeEnabled();
  });

  it("keeps the report and says why in an alert when it fails", async () => {
    await open({ reports: [message()] });
    b.dismissChurchReport.mockResolvedValue({ ok: false, message: "Couldn't dismiss the report. Try again." });
    await fireEvent.press(screen.getByLabelText("Dismiss"));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't dismiss the report. Try again."));
    expect(screen.getByText("Reported words")).toBeTruthy();
    b.deleteReported.mockResolvedValue({ ok: false, message: "Couldn't delete the message. Check your connection and try again." });
    await fireEvent.press(screen.getByLabelText("Delete message"));
    await answer("Delete message");
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Couldn't delete the message. Check your connection and try again."));
    expect(screen.getByLabelText("Delete message")).toBeTruthy();
  });

  it("offers no delete when the message is gone or the profile's photo changed", async () => {
    await open({ reports: [message({ message_deleted: true })], content: [post({ kind: "profile", text: "Ben Hale" })] });
    expect(screen.queryByLabelText("Delete message")).toBeNull();
    expect(screen.queryByLabelText("Delete photo")).toBeNull();
    expect(screen.getAllByLabelText("Dismiss")).toHaveLength(2);
  });

  it("holds every button while one report is being acted on", async () => {
    await open({ reports: [message(), message({ id: "r2" })] });
    b.dismissChurchReport.mockReturnValue(new Promise(() => {}));
    await fireEvent.press(screen.getAllByLabelText("Dismiss")[0]);
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  });
});
