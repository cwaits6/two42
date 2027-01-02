import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";

import { ReadError } from "@/data/backend";
import { backend } from "@/services";
import type { EventItem, EventItemList, ItemSignUp } from "@/shared/eventItems";

import { useItemChanges } from "./itemChanges";
import { ItemForm, type ItemFormAsk } from "./ItemForm";

const mockBack = jest.fn();
jest.mock("@/services", () => ({
  backend: { eventItems: jest.fn(), addEventItem: jest.fn(), changeEventItem: jest.fn(), signUpForItem: jest.fn(), setItemNote: jest.fn() },
}));
jest.mock("@/log", () => ({ logError: jest.fn(() => "REF12345") }));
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
  return { Stack: { Screen: () => null, Toolbar }, useRouter: () => ({ back: mockBack }), useFocusEffect: () => undefined };
});

const b = jest.mocked(backend);
const DATE = "2031-11-02";
const SMITHS = { id: "f1", name: "Smith Family", is_shared_name: true, adults: ["Robert", "Margaret"], signer: "Robert" };
const item = (over: Partial<EventItem> = {}): EventItem => ({
  id: "i1",
  name: "Main dish",
  needed: 2,
  taken: 0,
  is_every_date: false,
  is_own_date: false,
  is_member_added: false,
  can_edit: true,
  ...over,
});
const signUp = (over: Partial<ItemSignUp> = {}): ItemSignUp => ({
  id: "s1",
  item_id: "i1",
  profile_id: "me",
  first_name: "Robert",
  last_name: "Smith",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  household: null,
  note: "Lasagna",
  is_mine: true,
  is_ours: false,
  is_assigned: false,
  ...over,
});
const list = (over: Partial<EventItemList> = {}): EventItemList => ({
  can_change: true,
  is_host: true,
  repeats: false,
  members_add_items: false,
  sees_names: true,
  my_household: null,
  items: [item()],
  signups: [],
  ...over,
});
const ADD: ItemFormAsk = { form: "item", itemId: null, signUpId: null };
const EDIT: ItemFormAsk = { form: "item", itemId: "i1", signUpId: null };
const SIGN_UP: ItemFormAsk = { form: "signUp", itemId: "i1", signUpId: null };
const NOTE: ItemFormAsk = { form: "signUp", itemId: "i1", signUpId: "s1" };

function Page({ onChange }: { onChange: () => void }) {
  useItemChanges("e1", DATE, onChange);
  return null;
}
const changed = jest.fn();

async function show(read: EventItemList | null, ask: ItemFormAsk) {
  b.eventItems.mockResolvedValue(read);
  await render(
    <>
      <Page onChange={changed} />
      <ItemForm eventId="e1" date={DATE} ask={ask} />
    </>,
  );
  await waitFor(() => expect(b.eventItems).toHaveBeenCalledWith("e1", DATE));
  await act(async () => {});
}
const isOff = (label: string) => screen.getByLabelText(label).props.accessibilityState.disabled as boolean;
const chosen = () => screen.queryAllByRole("tab", { selected: true }).map((tab) => within(tab).getByText(/./).props.children as string);
const type = (testID: string, text: string) => fireEvent.changeText(screen.getByTestId(testID), text);

beforeEach(() => {
  jest.clearAllMocks();
  for (const write of [b.addEventItem, b.changeEventItem, b.signUpForItem, b.setItemNote]) write.mockResolvedValue({ ok: true });
});

describe("a host adding an item", () => {
  it("asks for a name and a number that starts at 1, and no dates on an event that happens once", async () => {
    await show(list(), ADD);
    expect(screen.getByText("Add item")).toBeTruthy();
    expect(screen.getByLabelText("Item or job").props.value).toBe("");
    expect(screen.getByLabelText("Number needed").props.value).toBe("1");
    expect(screen.queryByText("Add to")).toBeNull();
    expect(screen.queryByText("Note (optional)")).toBeNull();
    expect(isOff("Save")).toBe(true);
    await type("item-name", " Dessert ");
    await type("item-needed", "2");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.addEventItem).toHaveBeenCalledWith("e1", DATE, { name: "Dessert", needed: 2, everyDate: false });
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("offers both dates on a repeating event, starting on this date only", async () => {
    await show(list({ repeats: true, my_household: SMITHS }), ADD);
    expect(screen.getByText("Add to")).toBeTruthy();
    expect(chosen()).toEqual(["This date only"]);
    expect(screen.queryByText("Who is signing up?")).toBeNull();
    await type("item-name", "Coffee");
    await fireEvent.press(screen.getByText("Every date"));
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.addEventItem).toHaveBeenCalledWith("e1", DATE, { name: "Coffee", needed: 1, everyDate: true });
  });

  it.each(["0", "100", "2.5", ""])("can't save %j as the number needed", async (needed) => {
    await show(list(), ADD);
    await type("item-name", "Dessert");
    await type("item-needed", needed);
    expect(isOff("Save")).toBe(true);
  });
});

describe("a host changing an item", () => {
  it("starts on what the item has, and saves without a choice of dates for a this-date item", async () => {
    await show(list({ repeats: true }), EDIT);
    expect(screen.getByText("Main dish")).toBeTruthy();
    expect(screen.getByLabelText("Item or job").props.value).toBe("Main dish");
    expect(screen.getByLabelText("Number needed").props.value).toBe("2");
    expect(screen.queryByRole("tab")).toBeNull();
    await type("item-needed", "3");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.changeEventItem).toHaveBeenCalledWith("i1", DATE, { name: "Main dish", needed: 3, everyDate: false });
  });

  it("asks which dates for an item on every date", async () => {
    await show(list({ repeats: true, items: [item({ is_every_date: true })] }), EDIT);
    expect(screen.getByText("Save your changes for this date only, or for every date.")).toBeTruthy();
    expect(chosen()).toEqual(["This date only"]);
    await fireEvent.press(screen.getByText("Every date"));
    await type("item-name", "Mains");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.changeEventItem).toHaveBeenCalledWith("i1", DATE, { name: "Mains", needed: 2, everyDate: true });
  });

  it("doesn't ask on a date that is already on its own", async () => {
    await show(list({ repeats: true, items: [item({ is_every_date: true, is_own_date: true })] }), EDIT);
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("keeps the form open with the refusal, and tells the page to read the list again", async () => {
    b.changeEventItem.mockResolvedValue({ ok: false, message: "2 already signed up. Remove one first." });
    await show(list(), EDIT);
    await type("item-needed", "1");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("2 already signed up. Remove one first.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Number needed").props.value).toBe("1");
  });
});

describe("a member's own item", () => {
  const forMember = (over: Partial<EventItemList> = {}) => list({ is_host: false, members_add_items: true, items: [], ...over });

  it("is added with their sign-up on it, for the household first, and with no number", async () => {
    await show(forMember({ my_household: SMITHS, repeats: true }), ADD);
    expect(screen.queryByLabelText("Number needed")).toBeNull();
    expect(screen.queryByText("Add to")).toBeNull();
    expect(screen.getByText("Who is signing up?")).toBeTruthy();
    expect(chosen()).toEqual(["Smith Family (Robert and Margaret)"]);
    expect(screen.getByText("Such as what you’re bringing.")).toBeTruthy();
    await type("item-name", "Chips");
    await type("item-note", " Salsa too ");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.addEventItem).toHaveBeenCalledWith("e1", DATE, { name: "Chips", needed: 1, everyDate: false, forHousehold: true, note: "Salsa too" });
  });

  it("is in their own name when they have no household, or choose Just me", async () => {
    await show(forMember(), ADD);
    expect(screen.queryByText("Who is signing up?")).toBeNull();
    await type("item-name", "Chips");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.addEventItem).toHaveBeenCalledWith("e1", DATE, { name: "Chips", needed: 1, everyDate: false, forHousehold: false, note: "" });
    await screen.unmount();
    await show(forMember({ my_household: SMITHS }), ADD);
    await fireEvent.press(screen.getByText("Just me"));
    await type("item-name", "Chips");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.addEventItem).toHaveBeenLastCalledWith("e1", DATE, expect.objectContaining({ forHousehold: false }));
  });

  it("changes only its name", async () => {
    await show(forMember({ items: [item({ name: "Chips", needed: 1, is_member_added: true })] }), EDIT);
    expect(screen.queryByLabelText("Number needed")).toBeNull();
    expect(screen.queryByText("Note (optional)")).toBeNull();
    await type("item-name", "Chips and dip");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.changeEventItem).toHaveBeenCalledWith("i1", DATE, { name: "Chips and dip", needed: 1, everyDate: false });
  });

  it("can't be added once the switch is off", async () => {
    await show(forMember({ members_add_items: false }), ADD);
    expect(screen.getByText("This list can’t change now.")).toBeTruthy();
    expect(isOff("Save")).toBe(true);
  });
});

describe("signing up", () => {
  const forMember = (over: Partial<EventItemList> = {}) => list({ is_host: false, items: [item({ can_edit: false })], ...over });

  it("starts on the household, with its name as the list shows it, and takes a note", async () => {
    await show(forMember({ my_household: SMITHS }), SIGN_UP);
    expect(screen.getByText("Main dish")).toBeTruthy();
    expect(chosen()).toEqual(["Smith Family (Robert and Margaret)"]);
    expect(screen.queryByLabelText("Item or job")).toBeNull();
    await type("item-note", "Lasagna");
    await fireEvent.press(screen.getByLabelText("Sign up"));
    expect(b.signUpForItem).toHaveBeenCalledWith("i1", DATE, { forHousehold: true, note: "Lasagna" });
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  });

  it("is for Just me when chosen", async () => {
    await show(forMember({ my_household: SMITHS }), SIGN_UP);
    await fireEvent.press(screen.getByText("Just me"));
    await fireEvent.press(screen.getByLabelText("Sign up"));
    expect(b.signUpForItem).toHaveBeenCalledWith("i1", DATE, { forHousehold: false, note: "" });
  });

  it.each([
    ["a member with no household", forMember()],
    ["a member whose household is on the item already", forMember({ my_household: SMITHS, signups: [signUp({ profile_id: null, household: SMITHS, is_mine: false, is_ours: true })] })],
  ])("has no choice for %s, and signs up in their own name", async (_who, read) => {
    await show(read, SIGN_UP);
    expect(screen.queryByText("Who is signing up?")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Sign up"));
    expect(b.signUpForItem).toHaveBeenCalledWith("i1", DATE, { forHousehold: false, note: "" });
  });

  it("says when the item just filled up, and stays open", async () => {
    b.signUpForItem.mockResolvedValue({ ok: false, message: "That one just filled up." });
    await show(forMember(), SIGN_UP);
    await fireEvent.press(screen.getByLabelText("Sign up"));
    expect(await screen.findByText("That one just filled up.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it.each([
    ["full", forMember({ items: [item({ taken: 2 })] })],
    ["one they are on already", forMember({ signups: [signUp()] })],
    ["on a date that has ended", forMember({ can_change: false })],
    ["gone", forMember({ items: [] })],
  ])("offers nothing for an item that is %s", async (_what, read) => {
    await show(read, SIGN_UP);
    expect(screen.getByText("This list can’t change now.")).toBeTruthy();
    expect(screen.queryByTestId("item-note")).toBeNull();
  });

  it("changes a note, their own or their household's, with nothing else to choose", async () => {
    await show(forMember({ my_household: SMITHS, signups: [signUp()] }), NOTE);
    expect(screen.getByText("Main dish")).toBeTruthy();
    expect(screen.getByLabelText("Note (optional)").props.value).toBe("Lasagna");
    expect(screen.queryByText("Who is signing up?")).toBeNull();
    await type("item-note", "");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.setItemNote).toHaveBeenCalledWith("s1", "");
  });

  it("doesn't open someone else's note", async () => {
    await show(forMember({ is_host: true, signups: [signUp({ is_mine: false })] }), NOTE);
    expect(screen.getByText("This list can’t change now.")).toBeTruthy();
  });
});

it("says the list couldn't load, with Cancel still there", async () => {
  b.eventItems.mockRejectedValue(new ReadError("REF12345"));
  await render(<ItemForm eventId="e1" date={DATE} ask={ADD} />);
  expect(await screen.findByText("Couldn’t load the list.")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Cancel"));
  expect(mockBack).toHaveBeenCalledTimes(1);
});
