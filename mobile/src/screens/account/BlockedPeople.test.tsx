import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet, useWindowDimensions } from "react-native";

import type { Viewer } from "@/data/types";
import { resetBlocks } from "@/screens/messages/blocks";
import { resetMessagesState } from "@/screens/messages/messagesState";
import { backend } from "@/services";

import { BlockedPeople } from "./BlockedPeople";

jest.mock("@/services", () => ({
  backend: {
    blockedPeople: jest.fn(),
    blockedNames: jest.fn(),
    unblockPerson: jest.fn(async () => ({ ok: true })),
  },
}));

jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const viewer = { userId: "me", orgId: "o1" } as Viewer;

beforeEach(() => {
  jest.clearAllMocks();
  resetBlocks();
  resetMessagesState();
});

describe("BlockedPeople", () => {
  it("lists the people blocked, and drops a row once its unblock lands", async () => {
    jest.mocked(backend.blockedPeople).mockResolvedValue(["ann", "bo"]);
    jest.mocked(backend.blockedNames).mockResolvedValue([
      { id: "ann", name: "Ann Lee", firstName: "Ann" },
      { id: "bo", name: "Bo Lee", firstName: "Bo" },
    ]);
    await render(<BlockedPeople viewer={viewer} />);
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    expect(backend.blockedNames).toHaveBeenCalledWith(viewer, ["ann", "bo"]);
    await fireEvent.press(screen.getByLabelText("Unblock Ann"));
    expect(backend.unblockPerson).toHaveBeenCalledWith(viewer, "ann");
    await waitFor(() => expect(screen.queryByText("Ann Lee")).toBeNull());
    expect(screen.getByText("Bo Lee")).toBeTruthy();
  });

  it("shows on refresh someone blocked away from this phone", async () => {
    jest.mocked(backend.blockedPeople).mockResolvedValue([]);
    jest.mocked(backend.blockedNames).mockResolvedValue([]);
    const view = await render(<BlockedPeople viewer={viewer} />);
    expect(await screen.findByText("You haven’t blocked anyone.")).toBeTruthy();
    jest.mocked(backend.blockedPeople).mockResolvedValue(["ann"]);
    jest.mocked(backend.blockedNames).mockResolvedValue([{ id: "ann", name: "Ann Lee", firstName: "Ann" }]);
    await view.unmount();
    await render(<BlockedPeople viewer={viewer} />);
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
  });

  it("says when nobody is blocked", async () => {
    jest.mocked(backend.blockedPeople).mockResolvedValue([]);
    jest.mocked(backend.blockedNames).mockResolvedValue([]);
    await render(<BlockedPeople viewer={viewer} />);
    expect(await screen.findByText("You haven’t blocked anyone.")).toBeTruthy();
  });

  it("puts Unblock under the name at the largest text size, so a name keeps whole words", async () => {
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
    jest.mocked(backend.blockedPeople).mockResolvedValue(["ann"]);
    jest.mocked(backend.blockedNames).mockResolvedValue([{ id: "ann", name: "Ann Sampleton", firstName: "Ann" }]);
    await render(<BlockedPeople viewer={viewer} />);
    const name = await screen.findByTestId("blocked-person");
    let row = name.parent;
    while (row && !StyleSheet.flatten(row.props.style)?.flexDirection) row = row.parent;
    expect(StyleSheet.flatten(row?.props.style).flexDirection).toBe("column");
  });
});
