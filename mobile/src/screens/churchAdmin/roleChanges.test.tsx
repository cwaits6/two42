import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { ReadError } from "@/data/backend";
import type { RoleChangesPage } from "@/data/roleChanges";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { RoleChanges } from "./RoleChanges";

let mockViewer: Viewer;
jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  return { Stack: { Screen: () => null }, Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text> };
});
jest.mock("@/member/MemberContext", () => ({ useViewer: () => mockViewer }));
jest.mock("@/services", () => ({ backend: { roleChanges: jest.fn() } }));

const read = jest.mocked(backend.roleChanges);
const admin = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;
const line = (id: string) => ({ id, text: `Change ${id}.`, detail: `By Dana Lee on day ${id}` });
const CURSOR = { id: "1", created_at: "2026-12-10T20:04:00Z" };
const first: RoleChangesPage = { lines: [line("1")], next: CURSOR };

beforeEach(() => {
  read.mockReset();
  mockViewer = admin;
});

it.each(["member", "leader"])("turns away a %s without reading anything", async (role) => {
  mockViewer = { ...admin, role } as Viewer;
  await render(<RoleChanges />);
  expect(screen.getByText("Redirect to /profile")).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
});

it("says there are none yet", async () => {
  read.mockResolvedValue({ lines: [], next: null });
  await render(<RoleChanges />);
  expect(await screen.findByText("No role changes yet.")).toBeTruthy();
});

it("adds the next lines under those shown, until the end of the list", async () => {
  read.mockResolvedValueOnce(first).mockResolvedValueOnce({ lines: [line("2")], next: null });
  await render(<RoleChanges />);
  expect(await screen.findByLabelText("Change 1. By Dana Lee on day 1")).toBeTruthy();
  await fireEvent.press(screen.getByText("Show more"));
  expect(read).toHaveBeenLastCalledWith(admin, CURSOR);
  expect(await screen.findByText("Change 2.")).toBeTruthy();
  expect(screen.getByText("Change 1.")).toBeTruthy();
  expect(screen.queryByText("Show more")).toBeNull();
});

it("asks once for two quick taps", async () => {
  read.mockResolvedValueOnce(first).mockReturnValue(new Promise(() => {}));
  await render(<RoleChanges />);
  const more = await screen.findByText("Show more");
  await act(async () => {
    fireEvent.press(more);
    fireEvent.press(more);
  });
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps the lines on screen when the next ones can't be read, and tries again", async () => {
  read.mockResolvedValueOnce(first).mockRejectedValueOnce(new ReadError("REF7")).mockResolvedValueOnce({ lines: [line("2")], next: null });
  await render(<RoleChanges />);
  await fireEvent.press(await screen.findByText("Show more"));
  expect(await screen.findByText("Reference: REF7")).toBeTruthy();
  expect(screen.getByText("Change 1.")).toBeTruthy();
  await fireEvent.press(screen.getByText("Try again"));
  expect(await screen.findByText("Change 2.")).toBeTruthy();
});

it("starts again from the newest lines on a pull down", async () => {
  const later = { id: "9", created_at: "2026-12-12T20:04:00Z" };
  read
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ lines: [line("2")], next: null })
    .mockResolvedValueOnce({ lines: [line("9")], next: later })
    .mockResolvedValueOnce({ lines: [], next: null });
  await render(<RoleChanges />);
  await fireEvent.press(await screen.findByText("Show more"));
  expect(await screen.findByText("Change 2.")).toBeTruthy();
  await act(async () => screen.root!.props.refreshControl.props.onRefresh());
  expect(read).toHaveBeenLastCalledWith(admin, null);
  expect(screen.getByText("Change 9.")).toBeTruthy();
  expect(screen.queryByText("Change 1.")).toBeNull();
  expect(screen.queryByText("Change 2.")).toBeNull();
  await fireEvent.press(screen.getByText("Show more"));
  expect(read).toHaveBeenLastCalledWith(admin, later);
});

it("shows a failed first read with its reference", async () => {
  read.mockRejectedValue(new ReadError("REF8"));
  await render(<RoleChanges />);
  expect(await screen.findByText("Couldn’t load the role changes.")).toBeTruthy();
  expect(screen.getByText("Reference: REF8")).toBeTruthy();
});
