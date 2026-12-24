import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import type { AnswerNoticesState } from "@/shared/answerNotices";

import { AnswerNotices } from "./AnswerNotices";

jest.mock("@/services", () => ({ backend: { answerNotices: jest.fn(), saveAnswerChoice: jest.fn() } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: () => {} }));

const mockPush = jest.fn();
const read = jest.mocked(backend.answerNotices);
const save = jest.mocked(backend.saveAnswerChoice);
const viewer = { userId: "me", orgId: "o1" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const FAILED = "Couldn't save your choice. Try again.";

async function show(over: Partial<AnswerNoticesState> | null = {}) {
  read.mockResolvedValue(over && { choice: "daily", push: true, email: false, repeats: false, ...over });
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <AnswerNotices eventId="s1" />
    </GroupContext.Provider>,
  );
  await waitFor(() => expect(read).toHaveBeenCalledWith(viewer, "g1", "s1"));
}
const chosen = () => screen.getByRole("tab", { selected: true });

beforeEach(() => jest.clearAllMocks());

it("saves a choice as soon as it is made", async () => {
  save.mockResolvedValue({ ok: true });
  await show();
  expect(await screen.findByText("Tell me about answers")).toBeTruthy();
  expect(chosen()).toHaveTextContent("Once a day");
  await fireEvent.press(screen.getByText("Each answer"));
  expect(save).toHaveBeenCalledWith(viewer, "s1", "each");
  expect(chosen()).toHaveTextContent("Each answer");
  expect(screen.queryByText(FAILED)).toBeNull();
});

it.each([
  ["refused", () => save.mockResolvedValue({ ok: false, message: FAILED })],
  ["lost", () => save.mockRejectedValue(new Error("offline"))],
])("goes back to the saved choice when the save is %s, and says so", async (_how, fail) => {
  fail();
  await show();
  await fireEvent.press(await screen.findByText("Off"));
  expect(chosen()).toHaveTextContent("Once a day");
  expect(screen.getByText(FAILED)).toBeTruthy();
});

it("says how a notice reaches the host, and opens the switches", async () => {
  await show({ repeats: true });
  await fireEvent.press(await screen.findByTestId("answer-notices-settings"));
  expect(screen.getByTestId("answer-notices-settings")).toHaveTextContent(
    "You get a notification in the two42 iPhone app. To get an email when we can't reach your phone, turn on Email in Settings.",
  );
  expect(mockPush).toHaveBeenCalledWith("/profile/notifications", { withAnchor: true });
  expect(screen.getByText("Only for you. Other hosts choose their own. For every date of this event.")).toBeTruthy();
});

it("links nothing with both switches on, and says nothing of it when Off", async () => {
  await show({ email: true });
  expect(await screen.findByText("You get a notification, or an email if we can't reach your phone.")).toBeTruthy();
  expect(screen.queryByTestId("answer-notices-settings")).toBeNull();
  save.mockResolvedValue({ ok: true });
  await fireEvent.press(screen.getByText("Off"));
  expect(screen.queryByText(/^You get/)).toBeNull();
});

it("shows nothing for an event with no answers to come", async () => {
  await show(null);
  expect(screen.queryByText("Tell me about answers")).toBeNull();
});
