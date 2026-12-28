import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Platform, StyleSheet } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import type { ContactList } from "@/shared/contactList";
import type { NameCard } from "@/shared/nameCards";

import { printContactList } from "./printContactList";
import { printNameCards } from "./printNameCards";
import { PrintScreen } from "./PrintScreen";

const mockBack = jest.fn();
let mockGroups: GroupMembership[] = [];

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => {
      const { Text } = jest.requireActual("react-native");
      return (
        <Text accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
          {children}
        </Text>
      );
    },
  });
  return { Stack: { Screen: () => null, Toolbar }, useRouter: () => ({ back: mockBack }) };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));
jest.mock("@/services", () => ({ backend: { contactList: jest.fn(), nameCards: jest.fn() } }));
jest.mock("./printContactList", () => ({ printContactList: jest.fn() }));
jest.mock("./printNameCards", () => ({ printNameCards: jest.fn() }));

const GROUP_A: GroupMembership = { groupId: "group-a", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const GROUP_B: GroupMembership = { groupId: "group-b", name: "Group B", isLeader: false, permissions: [], color: "#B85C38" };
const viewer = { userId: "viewer" } as Viewer;
const LIST: ContactList = {
  groups: ["Group A"],
  churchName: "Grace Fellowship",
  printedOn: "December 26, 2026",
  entries: [{ id: "p1", title: "Ada Barnes", householdPhoto: null, people: [], alsoListed: [], homePhone: null, address: null, anniversary: null }],
};

const CARDS: NameCard[] = [{ name: "Ruth Fixtureton", initials: "RF", photo: null, groups: [] }];
const INCLUDES_HIDDEN = "Includes people who hide their details from the directory, with only their name and photo.";

const readCards = jest.mocked(backend.nameCards);
const makeCards = jest.mocked(printNameCards);
const read = jest.mocked(backend.contactList);
const makePdf = jest.mocked(printContactList);
const os = Platform.OS;

function show() {
  return render(
    <GroupContext.Provider value={{ viewer, group: GROUP_A }}>
      <PrintScreen />
    </GroupContext.Provider>,
  );
}
const checked = (id: string) => screen.getByTestId(id).props.accessibilityState.checked;
const selected = (id: string) => screen.getByTestId(id).props.accessibilityState.selected;
const printOff = () => screen.getByTestId("print-button").props.accessibilityState.disabled;

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = "ios";
  // The member's groups in another order: the current group still comes first.
  mockGroups = [GROUP_B, GROUP_A];
  read.mockResolvedValue({ ok: true, list: LIST });
  makePdf.mockResolvedValue(true);
  readCards.mockResolvedValue({ ok: true, cards: CARDS });
  makeCards.mockResolvedValue(true);
});

afterAll(() => {
  Platform.OS = os;
});

it("starts with Contact list, the current group checked, the member's other groups offered, and With photos", async () => {
  await show();
  expect(selected("print-what-contact-list")).toBe(true);
  expect(checked("print-group-group-a")).toBe(true);
  expect(checked("print-group-group-b")).toBe(false);
  expect(screen.getAllByRole("checkbox").map((row) => row.props.accessibilityLabel)).toEqual(["Group A", "Group B"]);
  expect(selected("print-with-photos")).toBe(true);
  expect(selected("print-without-photos")).toBe(false);
  expect(printOff()).toBe(false);
  expect(screen.queryByTestId("print-message")).toBeNull();
});

it("turns Print off and asks for a group when none is checked", async () => {
  await show();
  await fireEvent.press(screen.getByTestId("print-group-group-a"));
  expect(printOff()).toBe(true);
  expect(screen.getByText("Choose at least one group.")).toBeTruthy();
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(read).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId("print-group-group-b"));
  expect(printOff()).toBe(false);
  expect(screen.queryByTestId("print-message")).toBeNull();
});

it("reads the list once for the checked groups, then makes its PDF", async () => {
  await show();
  await fireEvent.press(screen.getByTestId("print-group-group-b"));
  await fireEvent.press(screen.getByTestId("print-without-photos"));
  await fireEvent.press(screen.getByTestId("print-button"));
  await waitFor(() => expect(makePdf).toHaveBeenCalledTimes(1));
  expect(read.mock.calls).toEqual([[viewer, "group-a", ["group-a", "group-b"], false]]);
  expect(makePdf.mock.calls[0].slice(0, 2)).toEqual([LIST, false]);
  await waitFor(() => expect(printOff()).toBe(false));
  expect(screen.queryByTestId("print-message")).toBeNull();
});

it("says the list is being made, and a second tap starts no second list", async () => {
  let answer: (value: { ok: true; list: ContactList }) => void = () => {};
  read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await show();
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(screen.getByText("Making the contact list…")).toBeTruthy();
  expect(printOff()).toBe(true);
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => answer({ ok: true, list: LIST }));
  await waitFor(() => expect(printOff()).toBe(false));
  expect(makePdf).toHaveBeenCalledTimes(1);
});

it("stops saying so once the PDF is made, while the share sheet is still open", async () => {
  let close: (shown: boolean) => void = () => {};
  makePdf.mockImplementation((_list, _withPhotos, onMade) => {
    onMade?.();
    return new Promise((resolve) => (close = resolve));
  });
  await show();
  await fireEvent.press(screen.getByTestId("print-button"));
  await waitFor(() => expect(makePdf).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Making the contact list…")).toBeNull());
  // Still one list at a time until the sheet closes.
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => close(true));
  expect(screen.queryByTestId("print-message")).toBeNull();
});

it("keeps the choices and shows no message after the share sheet closes", async () => {
  await show();
  await fireEvent.press(screen.getByTestId("print-group-group-b"));
  await fireEvent.press(screen.getByTestId("print-button"));
  await waitFor(() => expect(makePdf).toHaveBeenCalled());
  await waitFor(() => expect(printOff()).toBe(false));
  expect(checked("print-group-group-b")).toBe(true);
  expect(screen.queryByTestId("print-message")).toBeNull();
});

it("makes no PDF for an empty list", async () => {
  read.mockResolvedValue({ ok: true, list: { ...LIST, entries: [] } });
  await show();
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(await screen.findByText("No one in these groups is listed in the directory.")).toBeTruthy();
  expect(makePdf).not.toHaveBeenCalled();
});

it("makes no PDF after a failed read, keeps the choices, and prints on a retry", async () => {
  read.mockResolvedValueOnce({ ok: false, failure: "failed" });
  await show();
  await fireEvent.press(screen.getByTestId("print-group-group-b"));
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(await screen.findByText("Couldn't make the contact list. Try again.")).toBeTruthy();
  expect(makePdf).not.toHaveBeenCalled();
  expect(checked("print-group-group-b")).toBe(true);
  await fireEvent.press(screen.getByTestId("print-button"));
  await waitFor(() => expect(makePdf).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByTestId("print-message")).toBeNull());
});

it("says to check the connection when two42 can't be reached", async () => {
  read.mockResolvedValue({ ok: false, failure: "network" });
  await show();
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(await screen.findByText("Couldn't make the contact list. Check your connection and try again.")).toBeTruthy();
  expect(makePdf).not.toHaveBeenCalled();
});

it("says the list couldn't be made when the PDF can't be built, and keeps the choices", async () => {
  makePdf.mockResolvedValue(false);
  await show();
  await fireEvent.press(screen.getByTestId("print-without-photos"));
  await fireEvent.press(screen.getByTestId("print-button"));
  expect(await screen.findByText("Couldn't make the contact list. Try again.")).toBeTruthy();
  expect(selected("print-without-photos")).toBe(true);
  expect(printOff()).toBe(false);
});

it("closes with Done", async () => {
  await show();
  await fireEvent.press(screen.getByText("Done"));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it("has nothing to print in the Android app", async () => {
  Platform.OS = "android";
  await show();
  expect(screen.queryByTestId("print-button")).toBeNull();
  expect(screen.queryByText("Contact list")).toBeNull();
});

describe("Name cards", () => {
  async function showNameCards() {
    await show();
    await fireEvent.press(screen.getByTestId("print-what-name-cards"));
  }

  it("is offered beside Contact list to a member who leads no group", async () => {
    await show();
    expect(screen.getByText("Contact list")).toBeTruthy();
    expect(screen.getByText("Name cards")).toBeTruthy();
    expect(selected("print-what-name-cards")).toBe(false);
    expect(screen.queryByText(INCLUDES_HIDDEN)).toBeNull();
    expect(screen.queryByText("Fold in half")).toBeNull();
  });

  it("says it includes hidden people, offers the two styles with their help, and offers no photo choice", async () => {
    await showNameCards();
    expect(screen.getByText(INCLUDES_HIDDEN)).toBeTruthy();
    expect(selected("print-style-fold")).toBe(true);
    expect(selected("print-style-both-sides")).toBe(false);
    expect(screen.getByText("Cut along the long dashed lines, then fold each card in half.")).toBeTruthy();
    expect(screen.getByText("Set your printer to print on both sides, flipping on the long edge.")).toBeTruthy();
    expect(screen.queryByText("With photos")).toBeNull();
    expect(screen.queryByText("Without photos")).toBeNull();
    expect(checked("print-group-group-a")).toBe(true);
    expect(screen.getAllByRole("checkbox").map((row) => row.props.accessibilityLabel)).toEqual(["Group A", "Group B"]);
  });

  it("reads a style's help with its name", async () => {
    await showNameCards();
    expect(screen.getByTestId("print-style-fold").props.accessibilityLabel).toBe(
      "Fold in half, Cut along the long dashed lines, then fold each card in half.",
    );
  });

  it("brings the photo choice back as it was with Contact list", async () => {
    await show();
    await fireEvent.press(screen.getByTestId("print-without-photos"));
    await fireEvent.press(screen.getByTestId("print-what-name-cards"));
    await fireEvent.press(screen.getByTestId("print-what-contact-list"));
    expect(selected("print-without-photos")).toBe(true);
    expect(screen.queryByText(INCLUDES_HIDDEN)).toBeNull();
    expect(screen.queryByText("Fold in half")).toBeNull();
  });

  it.each(["print-what-name-cards", "print-style-fold", "print-style-both-sides"])("%s is at least 44 points tall", async (id) => {
    await showNameCards();
    expect(StyleSheet.flatten(screen.getByTestId(id).props.style).minHeight).toBeGreaterThanOrEqual(44);
  });

  it("reads the cards once for the checked groups, then makes their PDF, folded unless told otherwise", async () => {
    await showNameCards();
    await fireEvent.press(screen.getByTestId("print-group-group-b"));
    await fireEvent.press(screen.getByTestId("print-button"));
    await waitFor(() => expect(makeCards).toHaveBeenCalledTimes(1));
    expect(readCards.mock.calls).toEqual([[viewer, "group-a", ["group-a", "group-b"]]]);
    expect(makeCards.mock.calls[0].slice(0, 2)).toEqual([CARDS, "fold"]);
    expect(read).not.toHaveBeenCalled();
    await waitFor(() => expect(printOff()).toBe(false));
    await fireEvent.press(screen.getByTestId("print-style-both-sides"));
    await fireEvent.press(screen.getByTestId("print-button"));
    await waitFor(() => expect(makeCards).toHaveBeenCalledTimes(2));
    expect(makeCards.mock.calls[1][1]).toBe("both-sides");
  });

  it("says so while the cards are made, starts no second set, and keeps the choices after the sheet closes", async () => {
    let answer: (value: { ok: true; cards: NameCard[] }) => void = () => {};
    readCards.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await showNameCards();
    await fireEvent.press(screen.getByTestId("print-style-both-sides"));
    await fireEvent.press(screen.getByTestId("print-button"));
    expect(screen.getByText("Making the contact list…")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("print-button"));
    expect(readCards).toHaveBeenCalledTimes(1);
    for (const id of ["print-style-fold", "print-style-both-sides"])
      expect(screen.getByTestId(id).props.accessibilityState.disabled).toBe(true);
    await act(async () => answer({ ok: true, cards: CARDS }));
    await waitFor(() => expect(printOff()).toBe(false));
    expect(screen.queryByTestId("print-message")).toBeNull();
    expect(selected("print-what-name-cards")).toBe(true);
    expect(selected("print-style-both-sides")).toBe(true);
  });

  it("stops saying so once the PDF is made, while the share sheet is still open", async () => {
    let close: (shown: boolean) => void = () => {};
    makeCards.mockImplementation((_cards, _style, onMade) => {
      onMade?.();
      return new Promise((resolve) => (close = resolve));
    });
    await showNameCards();
    await fireEvent.press(screen.getByTestId("print-button"));
    await waitFor(() => expect(makeCards).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Making the contact list…")).toBeNull());
    await act(async () => close(true));
    expect(screen.queryByTestId("print-message")).toBeNull();
  });

  it("makes no PDF with no one to make a card for, and says so in its own words only while it is chosen", async () => {
    readCards.mockResolvedValue({ ok: true, cards: [] });
    await showNameCards();
    await fireEvent.press(screen.getByTestId("print-button"));
    expect(await screen.findByText("There's no one in these groups to make cards for.")).toBeTruthy();
    expect(screen.queryByText("No one in these groups is listed in the directory.")).toBeNull();
    expect(makeCards).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("print-what-contact-list"));
    expect(screen.queryByTestId("print-message")).toBeNull();
  });

  it.each([
    ["failed", "Couldn't make the contact list. Try again."],
    ["network", "Couldn't make the contact list. Check your connection and try again."],
  ] as const)("makes no PDF after a read that is %s", async (failure, message) => {
    readCards.mockResolvedValue({ ok: false, failure });
    await showNameCards();
    await fireEvent.press(screen.getByTestId("print-button"));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(makeCards).not.toHaveBeenCalled();
  });

  it("says so when the PDF can't be built", async () => {
    makeCards.mockResolvedValue(false);
    await showNameCards();
    await fireEvent.press(screen.getByTestId("print-button"));
    expect(await screen.findByText("Couldn't make the contact list. Try again.")).toBeTruthy();
  });
});
