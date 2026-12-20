import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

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

  it("says when nobody is blocked", async () => {
    jest.mocked(backend.blockedPeople).mockResolvedValue([]);
    jest.mocked(backend.blockedNames).mockResolvedValue([]);
    await render(<BlockedPeople viewer={viewer} />);
    expect(await screen.findByText("You haven’t blocked anyone.")).toBeTruthy();
  });
});
