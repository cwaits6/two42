import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { EventDetail } from "@/data/backend";
import type { Event } from "@/data/types";
import { backend } from "@/services";

import { SendMessageButton } from "./SendMessageButton";
import { SendMessageForm } from "./SendMessageForm";

const mockBack = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-crypto", () => {
  let serial = 0;
  return { randomUUID: () => `request-${++serial}` };
});
jest.mock("@/services", () => ({ backend: { event: jest.fn(), ownAddress: jest.fn(), hostMessageCount: jest.fn(), sendHostMessage: jest.fn() } }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "me", timeZone: "America/New_York" }) }));
jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => {
      const { Text } = jest.requireActual("react-native");
      return (
        <Text accessibilityRole="button" accessibilityLabel={children} accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
          {children}
        </Text>
      );
    },
  });
  return { Stack: { Screen: () => null, Toolbar }, useRouter: () => ({ back: mockBack, push: mockPush }), useFocusEffect: () => undefined };
});

const b = jest.mocked(backend);
const event = { id: "e1", title: "Potluck", start_time: "2026-11-15T23:00:00Z", series_id: null, series_occurrence_date: null, is_rsvp_enabled: true } as Event;
const read = (over: { canEdit?: boolean; waiting?: number; event?: Partial<Event> } = {}) =>
  ({
    event: { ...event, ...over.event },
    groupName: "Group A",
    replies: { going: 0, maybe: 0, goingNames: [], mine: null, household: [], waiting: { size: over.waiting ?? 0, entries: [] } },
    hosts: { maker: null, makerShown: true, coHosts: [] },
    access: { canEdit: over.canEdit ?? true, canDelete: false }, hasDateToCome: true, removed: false,
  }) as EventDetail;

async function show(over: Parameters<typeof read>[0] = {}) {
  b.event.mockResolvedValue(read(over));
  await render(<SendMessageForm groupId="g1" eventId="e1" occurrence={null} />);
  await screen.findByText(over.canEdit === false || over.event ? "This event isn’t open to you." : "Send a message about Potluck");
}
const isOff = (label: string) => screen.getByLabelText(label).props.accessibilityState.disabled as boolean;
const write = (text: string) => fireEvent.changeText(screen.getByTestId("event-message-text"), text);

beforeEach(() => {
  jest.clearAllMocks();
  b.ownAddress.mockResolvedValue("zoe@example.test");
  b.hostMessageCount.mockResolvedValue({ people: 8, unreachable: 1 });
  b.sendHostMessage.mockResolvedValue({ status: "sent", result: { sent: 8, waiting: 0, missed: 0 } });
});

it("opens with nothing chosen, on its date, with the host's own address", async () => {
  await show();
  expect(screen.getByText("Sunday, November 15")).toBeTruthy();
  expect(screen.queryByRole("tab", { selected: true })).toBeNull();
  expect(screen.getByText("Replies to the email go to zoe@example.test. Everyone who gets the email can see that address.")).toBeTruthy();
  expect(isOff("Send")).toBe(true);
});

it("sends once there is a choice, someone to get it and a message, and the page says how it went", async () => {
  await render(<SendMessageButton event={event} groupId="g1" date="2026-11-15" />);
  await fireEvent.press(screen.getByTestId("event-send-message"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/event-message", params: { groupId: "g1", eventId: "e1", occurrence: event.start_time } });
  b.event.mockResolvedValue(read());
  await screen.rerender(
    <>
      <SendMessageButton event={event} groupId="g1" date="2026-11-15" />
      <SendMessageForm groupId="g1" eventId="e1" occurrence={null} />
    </>,
  );
  await fireEvent.press(await screen.findByText("No reply yet"));
  expect(await screen.findByText("8 people will get this.")).toBeTruthy();
  expect(screen.getByText("1 more can't be reached by email or phone.")).toBeTruthy();
  await write("   ");
  expect(isOff("Send to 8 people")).toBe(true);
  await write(" Bring a chair ");
  await fireEvent.press(screen.getByLabelText("Send to 8 people"));
  expect(b.sendHostMessage).toHaveBeenCalledWith("e1", expect.objectContaining({ date: "2026-11-15", choice: "no_reply", message: "Bring a chair" }));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId("event-message-result")).toHaveTextContent("Sent to 8 people.");
});

it("keeps the newest choice's number when an earlier count answers late", async () => {
  await show();
  let late!: (count: { people: number; unreachable: number }) => void;
  b.hostMessageCount.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
  await fireEvent.press(screen.getByText("Going"));
  await fireEvent.press(screen.getByText("Maybe"));
  await act(async () => late({ people: 20, unreachable: 0 }));
  expect(screen.getByText("8 people will get this.")).toBeTruthy();
  expect(screen.queryByText("20 people will get this.")).toBeNull();
});

it("counts again when the count failed", async () => {
  await show();
  b.hostMessageCount.mockRejectedValueOnce(new Error("offline"));
  await fireEvent.press(screen.getByText("Everyone"));
  expect(await screen.findByText("Couldn't count who gets this. Try again.")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Try again"));
  expect(await screen.findByText("8 people will get this.")).toBeTruthy();
});

it("keeps the text and the same request after a failed send, and asks for a new one once the text changes", async () => {
  await show();
  await fireEvent.press(screen.getByText("Everyone"));
  await write("Hi");
  b.sendHostMessage.mockResolvedValueOnce({ status: "failed" }).mockResolvedValueOnce({ status: "failed" });
  await fireEvent.press(await screen.findByLabelText("Send to 8 people"));
  expect(await screen.findByText("Couldn't send the message. Try again.")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText("Send to 8 people"));
  await write("Hi all");
  await fireEvent.press(await screen.findByLabelText("Send to 8 people"));
  const [first, second, third] = b.sendHostMessage.mock.calls.map(([, message]) => message.requestId);
  expect(second).toBe(first);
  expect(third).not.toBe(first);
});

it("stays open with the new number when nobody is left to send to", async () => {
  await show();
  await fireEvent.press(screen.getByText("Maybe"));
  await write("Hi");
  b.sendHostMessage.mockResolvedValue({ status: "nobody", count: { people: 0, unreachable: 0 } });
  await fireEvent.press(await screen.findByLabelText("Send to 8 people"));
  expect(await screen.findByText("No one is in this list.")).toBeTruthy();
  expect(isOff("Send")).toBe(true);
  expect(screen.getByTestId("event-message-text").props.value).toBe("Hi");
  expect(mockBack).not.toHaveBeenCalled();
});

it("asks before a written message is lost", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await show();
  await write("Hi");
  await fireEvent.press(screen.getByLabelText("Cancel"));
  expect(alert).toHaveBeenCalledWith("Leave without sending?", "Your message will be lost.", expect.anything());
  const [keep, leave] = alert.mock.calls[0][2]!;
  keep.onPress?.();
  expect(mockBack).not.toHaveBeenCalled();
  expect(screen.getByTestId("event-message-text").props.value).toBe("Hi");
  expect(leave).toMatchObject({ text: "Leave without sending", style: "destructive" });
  leave.onPress?.();
  expect(mockBack).toHaveBeenCalledTimes(1);
  await write("");
  await fireEvent.press(screen.getByLabelText("Cancel"));
  expect(alert).toHaveBeenCalledTimes(1);
  expect(mockBack).toHaveBeenCalledTimes(2);
});

it("says Everyone includes the waiting list only when there is one", async () => {
  await show({ waiting: 2 });
  await fireEvent.press(screen.getByText("Going"));
  expect(screen.queryByText("Includes the waiting list.")).toBeNull();
  await fireEvent.press(screen.getByText("Everyone"));
  expect(screen.getByText("Includes the waiting list.")).toBeTruthy();
});

it("says why a host with no address can't send", async () => {
  b.ownAddress.mockResolvedValue(null);
  await show();
  expect(screen.getByText("You need an email address on your account to send a message.")).toBeTruthy();
  await fireEvent.press(screen.getByText("Everyone"));
  await write("Hi");
  expect(await screen.findByText("8 people will get this.")).toBeTruthy();
  expect(isOff("Send to 8 people")).toBe(true);
});

it.each([
  ["anyone who is not a host", { canEdit: false }],
  ["an event that takes no RSVPs", { event: { is_rsvp_enabled: false } }],
])("isn't open to %s", async (_who, over) => {
  await show(over);
  expect(screen.queryByTestId("event-message-text")).toBeNull();
});
