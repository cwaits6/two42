import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { ReadError } from "@/data/backend";
import { backend } from "@/services";
import type { AssignChoice } from "@/shared/eventItems";

import { AssignSomeone } from "./AssignSomeone";
import { useItemChanges } from "./itemChanges";

const mockBack = jest.fn();
jest.mock("@/services", () => ({ backend: { assignChoices: jest.fn(), assignItem: jest.fn() } }));
jest.mock("@/log", () => ({ logError: jest.fn(() => "REF12345") }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress }: { children?: string; onPress?: () => void }) => {
      const { Text } = jest.requireActual("react-native");
      return (
        <Text accessibilityRole="button" accessibilityLabel={children} onPress={onPress}>
          {children}
        </Text>
      );
    },
  });
  return { Stack: { Screen: () => null, Toolbar }, useRouter: () => ({ back: mockBack }), useFocusEffect: () => undefined };
});

const b = jest.mocked(backend);
const DATE = "2031-11-02";
const person = (id: string, first_name: string, last_name: string, has_login = true): AssignChoice => ({
  id,
  first_name,
  last_name,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  has_login,
});
const PEOPLE = [person("p2", "Ruth", "Fixtureton"), person("p1", "Isaac", "Seedly"), person("p3", "Nora", "Seedly", false)];
const changed = jest.fn();

function Page() {
  useItemChanges("e1", DATE, changed);
  return null;
}

async function show(people = PEOPLE) {
  b.assignChoices.mockResolvedValue(people);
  await render(
    <>
      <Page />
      <AssignSomeone eventId="e1" date={DATE} itemId="i1" />
    </>,
  );
  await waitFor(() => expect(b.assignChoices).toHaveBeenCalledWith("e1", "i1", DATE));
  await act(async () => {});
}
const rows = () => screen.queryAllByRole("button").map((node) => node.props.accessibilityLabel as string).filter((label) => label !== "Cancel");

beforeEach(() => {
  jest.clearAllMocks();
  b.assignItem.mockResolvedValue({ ok: true });
});

it("lists the group's members by name, and says who can't be told", async () => {
  await show();
  expect(screen.getByLabelText("Search members")).toBeTruthy();
  expect(rows()).toEqual(["Isaac Seedly", "Nora Seedly, No account, so we can’t tell them.", "Ruth Fixtureton"]);
});

it("searches by name, and says when nobody is found", async () => {
  await show();
  await fireEvent.changeText(screen.getByTestId("assign-search"), " seed ");
  expect(rows()).toEqual(["Isaac Seedly", "Nora Seedly, No account, so we can’t tell them."]);
  expect(screen.queryByText("No members found.")).toBeNull();
  await fireEvent.changeText(screen.getByTestId("assign-search"), "zzz");
  expect(rows()).toEqual([]);
  expect(screen.getByText("No members found.")).toBeTruthy();
});

it("assigns the person tapped, and closes", async () => {
  await show();
  await fireEvent.press(screen.getByLabelText("Ruth Fixtureton"));
  expect(b.assignItem).toHaveBeenCalledWith("i1", DATE, "p2");
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(changed).toHaveBeenCalledTimes(1);
});

it("stays open with the refusal when the item just filled up", async () => {
  b.assignItem.mockResolvedValue({ ok: false, message: "That one just filled up." });
  await show();
  await fireEvent.press(screen.getByLabelText("Isaac Seedly"));
  expect(await screen.findByText("That one just filled up.")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledTimes(1);
});

it("says when the members couldn't be read", async () => {
  b.assignChoices.mockRejectedValue(new ReadError("REF12345"));
  await render(<AssignSomeone eventId="e1" date={DATE} itemId="i1" />);
  expect(await screen.findByText("Couldn’t load members.")).toBeTruthy();
  expect(screen.queryByText("No members found.")).toBeNull();
});
