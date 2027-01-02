import { act, render, screen } from "@testing-library/react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { publishEventChange } from "./eventChanges";
import { HostNotes } from "./HostNotes";

jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));
jest.mock("@/services", () => ({ backend: { hostNotes: jest.fn() } }));

const read = jest.mocked(backend.hostNotes);
const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const zoe = { first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null };
const cancelled = { id: "n1", note: "The hall is closed.", told_at: "2027-01-04T15:00:00Z", ...zoe };
const restored = { id: "n2", note: "It's open again.\nSee you there.", told_at: "2027-01-06T03:00:00Z", first_name: null, last_name: null, preferred_name: null, suffix: null };

const show = async () => {
  await render(<HostNotes viewer={viewer} of={{ eventId: "e1", date: "2027-01-10" }} isWhole />);
  await act(async () => {});
};

beforeEach(() => jest.clearAllMocks());

it("names who wrote each note and the day it was sent, newest first, and a host who left as a host", async () => {
  read.mockResolvedValue([restored, cancelled]);
  await show();
  expect(read).toHaveBeenCalledWith(viewer, { eventId: "e1", date: "2027-01-10" }, true);
  expect(screen.getAllByText(/^Note from/).map((node) => node.props.children)).toEqual([
    "Note from a host, January 5:",
    "Note from Zoe Dummyfield, January 4:",
  ]);
  expect(screen.getByText("It's open again.\nSee you there.")).toBeTruthy();
});

it("shows nothing without a note, and reads again after a change on this phone", async () => {
  read.mockResolvedValue([]);
  await show();
  expect(screen.queryByTestId("host-notes")).toBeNull();
  read.mockResolvedValue([cancelled]);
  await act(async () => publishEventChange("marked"));
  expect(await screen.findByText("The hall is closed.")).toBeTruthy();
});
