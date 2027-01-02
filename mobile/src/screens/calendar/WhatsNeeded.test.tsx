import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import { ReadError } from "@/data/backend";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import type { EventItem, EventItemList, ItemSignUp } from "@/shared/eventItems";
import { showActionSheet } from "@/ui/actionSheet";

import { publishItemChange } from "./itemChanges";
import { WhatsNeeded } from "./WhatsNeeded";

const mockPush = jest.fn();
const mockWidth = { value: 390 };
jest.mock("@/services", () => ({
  backend: { eventItems: jest.fn(), itemSignUpCount: jest.fn(), deleteEventItem: jest.fn(), removeItemSignUp: jest.fn(), setMembersAddItems: jest.fn() },
}));
jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: mockPush }) }));
jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));
jest.mock("@/ui/ListDetail", () => ({ useWide: () => mockWidth.value >= 600 }));
jest.mock("@/log", () => ({ logError: jest.fn(() => "REF12345") }));

const b = jest.mocked(backend);
const DATE = "2031-11-02";
const item = (id: string, name: string, needed: number, taken: number, over: Partial<EventItem> = {}): EventItem => ({
  id,
  name,
  needed,
  taken,
  is_every_date: false,
  is_own_date: false,
  is_member_added: false,
  can_edit: false,
  ...over,
});
const signUp = (id: string, item_id: string, over: Partial<ItemSignUp> = {}): ItemSignUp => ({
  id,
  item_id,
  profile_id: "p1",
  first_name: "Ruth",
  last_name: "Fixtureton",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  household: null,
  note: null,
  is_mine: false,
  is_ours: false,
  is_assigned: false,
  ...over,
});
const SMITHS = { id: "f1", name: "Smith Family", is_shared_name: false, adults: ["Robert", "Margaret"], signer: "Robert" };
const list = (over: Partial<EventItemList> = {}): EventItemList => ({
  can_change: true,
  is_host: false,
  repeats: false,
  members_add_items: false,
  sees_names: true,
  my_household: null,
  items: [item("i1", "Main dish", 2, 1), item("i2", "Dessert", 1, 1), item("i3", "Setup crew", 3, 0)],
  signups: [signUp("s1", "i1", { profile_id: null, household: SMITHS, note: "Lasagna" }), signUp("s2", "i2")],
  ...over,
});
const asHost = (over: Partial<EventItemList> = {}) => {
  const base = list();
  return list({ is_host: true, items: base.items.map((held) => ({ ...held, can_edit: true })), ...over });
};

async function show(read: EventItemList | null) {
  b.eventItems.mockResolvedValue(read);
  await render(<WhatsNeeded eventId="e1" date={DATE} dateLabel="Sunday, November 2, 2031" />);
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledWith("e1", DATE));
  await act(async () => {});
}
const labels = () => screen.queryAllByRole("button").map((node) => node.props.accessibilityLabel as string);
const opened = (params: object, pathname = "/event-item") => expect(mockPush).toHaveBeenLastCalledWith({ pathname, params: { eventId: "e1", date: DATE, ...params } });

beforeEach(() => {
  jest.clearAllMocks();
  mockWidth.value = 390;
  replyChanges.set(null);
  b.removeItemSignUp.mockResolvedValue({ ok: true });
  b.deleteEventItem.mockResolvedValue({ ok: true });
  b.setMembersAddItems.mockResolvedValue({ ok: true });
});

it("shows each item with how many it has, who is on it and their notes", async () => {
  await show(list());
  expect(screen.getByText("What’s needed")).toBeTruthy();
  expect(screen.getByText("2 still open")).toBeTruthy();
  expect(screen.getByText("1 of 2")).toBeTruthy();
  expect(screen.getByText("Full")).toBeTruthy();
  expect(screen.getByText("0 of 3")).toBeTruthy();
  expect(screen.getByText("Smith Family")).toBeTruthy();
  expect(screen.getByText("Lasagna")).toBeTruthy();
  expect(screen.getByText("Ruth Fixtureton")).toBeTruthy();
  expect(labels()).toEqual(["Sign up, Main dish", "Sign up, Setup crew"]);
});

it("says when everything is covered", async () => {
  await show(list({ items: [item("i2", "Dessert", 1, 1)] }));
  expect(screen.getByText("Everything is covered.")).toBeTruthy();
  expect(labels()).toEqual([]);
});

it("shows nothing while loading, when the list isn't the person's, or when it is empty and they can't add to it", async () => {
  await show(null);
  expect(screen.queryByTestId("whats-needed")).toBeNull();
  await screen.unmount();
  await show(list({ items: [], signups: [] }));
  expect(screen.queryByTestId("whats-needed")).toBeNull();
  await screen.unmount();
  await show(list({ items: [], signups: [], is_host: true, can_change: false }));
  expect(screen.queryByTestId("whats-needed")).toBeNull();
});

it("says the list couldn't load, and tries again", async () => {
  b.eventItems.mockRejectedValue(new ReadError("REF12345"));
  await render(<WhatsNeeded eventId="e1" date={DATE} dateLabel="" />);
  expect(await screen.findByText("Couldn’t load the list.")).toBeTruthy();
  b.eventItems.mockResolvedValue(list());
  await fireEvent.press(screen.getByText("Try again"));
  expect(await screen.findByText("2 still open")).toBeTruthy();
});

it("tells each empty list's reader what to add", async () => {
  await show(list({ items: [], signups: [], is_host: true }));
  expect(screen.getByText("Nothing on the list yet. Add what people should bring or do.")).toBeTruthy();
  expect(screen.queryByTestId("items-open")).toBeNull();
  await screen.unmount();
  await show(list({ items: [], signups: [], members_add_items: true }));
  expect(screen.getByText("Nothing on the list yet. Add what you’re bringing.")).toBeTruthy();
  expect(screen.queryByTestId("items-members-add")).toBeNull();
  await fireEvent.press(screen.getByText("Add item"));
  opened({ form: "item" });
});

it("gives a member their own sign-up's buttons, and their household's", async () => {
  await show(
    list({
      my_household: SMITHS,
      signups: [signUp("s1", "i1", { profile_id: null, household: SMITHS, is_ours: true }), signUp("s2", "i2", { is_mine: true }), signUp("s3", "i3")],
    }),
  );
  expect(labels()).toEqual([
    "Edit note, Main dish",
    "Take us off, Main dish",
    "Sign up, Main dish",
    "Edit note, Dessert",
    "Take my name off, Dessert",
    "Sign up, Setup crew",
  ]);
  expect(screen.getByText("Take us off")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Sign up, Setup crew"));
  opened({ form: "signUp", itemId: "i3" });
  await fireEvent.press(screen.getByLabelText("Edit note, Main dish"));
  opened({ form: "signUp", itemId: "i1", signUpId: "s1" });
  b.eventItems.mockResolvedValue(list());
  await fireEvent.press(screen.getByLabelText("Take my name off, Dessert"));
  expect(b.removeItemSignUp).toHaveBeenCalledWith("s2");
  await waitFor(() => expect(screen.queryByLabelText("Take my name off, Dessert")).toBeNull());
});

it("shows a member who sees only counts the numbers and their own sign-ups", async () => {
  await show(list({ sees_names: false, signups: [signUp("s2", "i2", { is_mine: true, note: "Apple pie" })] }));
  expect(screen.getByText("1 of 2")).toBeTruthy();
  expect(screen.queryByText("Smith Family")).toBeNull();
  expect(screen.getByText("Apple pie")).toBeTruthy();
});

it("gives a host each item's tools, and the switch with what it does", async () => {
  await show(asHost());
  expect(labels()).toEqual([
    "Remove, Smith Family, Main dish",
    "Sign up, Main dish",
    "Assign someone, Main dish",
    "Edit, Main dish",
    "Delete item, Main dish",
    "Remove, Ruth Fixtureton, Dessert",
    "Edit, Dessert",
    "Delete item, Dessert",
    "Sign up, Setup crew",
    "Assign someone, Setup crew",
    "Edit, Setup crew",
    "Delete item, Setup crew",
    "Add item",
  ]);
  expect(screen.getByText("Anyone in the group can add what they’re bringing.")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Edit, Dessert"));
  opened({ form: "item", itemId: "i2" });
  await fireEvent.press(screen.getByLabelText("Assign someone, Setup crew"));
  opened({ itemId: "i3" }, "/event-item-assign");
  await fireEvent.press(screen.getByLabelText("Remove, Ruth Fixtureton, Dessert"));
  expect(b.removeItemSignUp).toHaveBeenCalledWith("s2");
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledTimes(2));
});

it("turns the switch at once, and back when it wasn't saved", async () => {
  await show(asHost());
  const value = () => screen.getByTestId("items-members-add").props.value as boolean;
  b.eventItems.mockResolvedValue(asHost({ members_add_items: true }));
  await fireEvent(screen.getByTestId("items-members-add"), "valueChange", true);
  expect(b.setMembersAddItems).toHaveBeenCalledWith("e1", true);
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledTimes(2));
  expect(value()).toBe(true);
  b.setMembersAddItems.mockResolvedValue({ ok: false, message: "Couldn't save. Try again." });
  await fireEvent(screen.getByTestId("items-members-add"), "valueChange", false);
  expect(await screen.findByText("Couldn’t save. Try again.")).toBeTruthy();
  expect(value()).toBe(true);
});

it("shows a setting another host changed after this one saved", async () => {
  await show(asHost());
  b.eventItems.mockResolvedValue(asHost({ members_add_items: false }));
  await fireEvent(screen.getByTestId("items-members-add"), "valueChange", true);
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByTestId("items-members-add").props.value).toBe(false));
});

it("only reads a list that can't change now", async () => {
  await show(asHost({ can_change: false, items: list().items, signups: [signUp("s2", "i2", { is_mine: true })] }));
  expect(screen.getByText("Ruth Fixtureton")).toBeTruthy();
  expect(labels()).toEqual([]);
  expect(screen.queryByTestId("items-members-add")).toBeNull();
});

describe("deleting an item", () => {
  const alert = () => jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const press = (spy: jest.SpyInstance, text: string) => act(async () => void spy.mock.calls.at(-1)![2].find((button: { text: string }) => button.text === text).onPress());

  it("deletes at once when nobody is on it", async () => {
    const spy = alert();
    b.itemSignUpCount.mockResolvedValue(0);
    await show(asHost());
    await fireEvent.press(screen.getByLabelText("Delete item, Setup crew"));
    await waitFor(() => expect(b.deleteEventItem).toHaveBeenCalledWith("i3", DATE, false, 0));
    expect(b.itemSignUpCount).toHaveBeenCalledWith("i3", DATE, false);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    [1, "It has 1 sign-up. Nobody will be told."],
    [3, "It has 3 sign-ups. Nobody will be told."],
  ])("asks first when it has %i", async (count, text) => {
    const spy = alert();
    b.itemSignUpCount.mockResolvedValue(count);
    await show(asHost());
    await fireEvent.press(screen.getByLabelText("Delete item, Main dish"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("Delete this item?", text, expect.any(Array)));
    expect(spy.mock.calls[0][2]!.map((button) => button.text)).toEqual(["Cancel", "Delete item"]);
    expect(b.deleteEventItem).not.toHaveBeenCalled();
    await press(spy, "Delete item");
    expect(b.deleteEventItem).toHaveBeenCalledWith("i1", DATE, false, count);
  });

  it("asks which dates for an item on every date, then about the sign-ups still to come", async () => {
    const spy = alert();
    b.itemSignUpCount.mockResolvedValue(2);
    await show(asHost({ repeats: true, items: [item("i1", "Coffee", 2, 1, { is_every_date: true, is_own_date: true, can_edit: true })] }));
    await fireEvent.press(screen.getByLabelText("Delete item, Coffee"));
    expect(showActionSheet).toHaveBeenCalledWith(
      {
        title: "Delete which dates?",
        message: "This event repeats. Delete this item from only the Sunday, November 2, 2031 date, or from every date?",
        options: ["All dates", "This date only", "Cancel"],
        cancelButtonIndex: 2,
      },
      expect.any(Function),
    );
    const choose = jest.mocked(showActionSheet).mock.calls[0][1];
    await act(async () => choose(2));
    expect(b.itemSignUpCount).not.toHaveBeenCalled();
    await act(async () => choose(0));
    expect(b.itemSignUpCount).toHaveBeenCalledWith("i1", DATE, true);
    expect(spy).toHaveBeenCalledWith("Delete this item?", "It has 2 sign-ups on dates still to come. Nobody will be told.", expect.any(Array));
    await press(spy, "Delete item");
    expect(b.deleteEventItem).toHaveBeenCalledWith("i1", DATE, true, 2);
    await act(async () => choose(1));
    expect(b.itemSignUpCount).toHaveBeenLastCalledWith("i1", DATE, false);
  });

  it("says so when the sign-ups couldn't be counted, and deletes nothing", async () => {
    b.itemSignUpCount.mockRejectedValue(new ReadError("REF12345"));
    await show(asHost());
    await fireEvent.press(screen.getByLabelText("Delete item, Main dish"));
    expect(await screen.findByText("Couldn’t save. Try again.")).toBeTruthy();
    expect(b.deleteEventItem).not.toHaveBeenCalled();
  });
});

it("shows why a change was refused, and reads the list again", async () => {
  b.removeItemSignUp.mockResolvedValue({ ok: false, message: "This list can't change now." });
  await show(asHost());
  await fireEvent.press(screen.getByLabelText("Remove, Ruth Fixtureton, Dessert"));
  expect(await screen.findByText("This list can’t change now.")).toBeTruthy();
  expect(b.eventItems).toHaveBeenCalledTimes(2);
});

it("reads the list again after a form on this phone wrote to this date, or an answer to it changed", async () => {
  await show(list());
  await act(async () => publishItemChange({ eventId: "e1", date: "2031-11-09" }));
  expect(b.eventItems).toHaveBeenCalledTimes(1);
  await act(async () => publishItemChange({ eventId: "e1", date: DATE }));
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledTimes(2));
  await act(async () => publishReply({ eventId: "e1", date: DATE, status: "no" }));
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledTimes(3));
  await act(async () => publishReply({ eventId: "other", date: DATE, status: "no" }));
  expect(b.eventItems).toHaveBeenCalledTimes(3);
});

it("puts a sign-up's buttons beside its name on a wide window", async () => {
  mockWidth.value = 800;
  await show(list({ signups: [signUp("s2", "i2", { is_mine: true })] }));
  expect(screen.getByLabelText("Take my name off, Dessert")).toBeTruthy();
});
