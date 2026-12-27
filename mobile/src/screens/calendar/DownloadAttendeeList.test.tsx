import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, Platform } from "react-native";

import { backend } from "@/services";
import { shareTempFile } from "@/ui/shareTempFile";

import { DownloadAttendeeList, showsAttendeeDownload } from "./DownloadAttendeeList";

jest.mock("@/services", () => ({ backend: { attendeeList: jest.fn() } }));
jest.mock("@/ui/shareTempFile", () => ({ shareTempFile: jest.fn() }));

const attendeeList = jest.mocked(backend.attendeeList);
const share = jest.mocked(shareTempFile);
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const FILE = { ok: true as const, fileName: "attendee-list-canoe-trip-2026-10-04.csv", csv: "\uFEFFName" };

beforeEach(() => {
  jest.clearAllMocks();
  attendeeList.mockResolvedValue(FILE);
  share.mockResolvedValue(true);
});

const show = () => render(<DownloadAttendeeList groupId="g1" eventId="e1" date="2026-10-04" />);
const tap = () => fireEvent.press(screen.getByTestId("event-download-list"));

it("hands the date's file to the share sheet under its own name, with no message", async () => {
  await show();
  expect(screen.getByText("Download attendee list")).toBeTruthy();
  await tap();
  expect(attendeeList).toHaveBeenCalledWith("g1", "e1", "2026-10-04");
  expect(share).toHaveBeenCalledWith(
    { folder: "attendee-list", name: FILE.fileName, contents: FILE.csv },
    { route: "/g/[groupId]/calendar/[id]", step: "attendee_list", what: "Attendee list" },
  );
  expect(alert).not.toHaveBeenCalled();
  expect(screen.getByText("Download attendee list")).toBeTruthy();
});

it("says so while the list is made, and a second tap starts no second list", async () => {
  let finish: (file: typeof FILE) => void = () => {};
  attendeeList.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await show();
  await tap();
  expect(screen.getByText("Making the list…")).toBeTruthy();
  expect(screen.getByTestId("event-download-list")).toBeDisabled();
  await tap();
  expect(attendeeList).toHaveBeenCalledTimes(1);
  await act(async () => finish(FILE));
  expect(screen.getByTestId("event-download-list")).toBeEnabled();
});

it("shows the message when the list can't be made, and opens no sheet", async () => {
  attendeeList.mockResolvedValue({ ok: false, message: "Couldn't make the attendee list. You don't have permission to do that." });
  await show();
  await tap();
  expect(alert.mock.calls).toEqual([["Couldn't make the attendee list. You don't have permission to do that."]]);
  expect(share).not.toHaveBeenCalled();
});

it("shows the message when the file can't be shared", async () => {
  share.mockResolvedValue(false);
  await show();
  await tap();
  expect(alert.mock.calls).toEqual([["Couldn't make the attendee list. Try again."]]);
});

it("shows on iPhone and iPad only", async () => {
  expect([showsAttendeeDownload("ios"), showsAttendeeDownload("android")]).toEqual([true, false]);
  const os = jest.replaceProperty(Platform, "OS", "android");
  await show();
  expect(screen.queryByTestId("event-download-list")).toBeNull();
  os.restore();
});
