import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { SuggestedChild } from "@/data/profileRecords";
import { backend } from "@/services";

import { SuggestedChildrenCard } from "./SuggestedChildrenCard";

const mockViewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" };
const emma: SuggestedChild = { id: "s1", first_name: "Emma", last_name: "Mockingham", birth_month: 5, birth_day: 9, graduation_year: null };

jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => mockViewer }));
jest.mock("@/services", () => {
  // Its writes reach each other through `this`, as the demo backend's do.
  const backend = {
    open: [] as unknown[],
    added: jest.fn(async (_child: unknown) => ({ ok: true })),
    async suggestedChildren(): Promise<unknown[]> {
      return [...this.open];
    },
    async addSuggestedChild(child: unknown) {
      const result = await this.added(child);
      this.open = [];
      return result;
    },
    async dismissSuggestedChild() {
      this.open = [];
      return { ok: true };
    },
  };
  return { backend };
});

const fake = backend as unknown as { open: SuggestedChild[]; added: jest.Mock };

async function show() {
  const onAdded = jest.fn();
  await render(<SuggestedChildrenCard householdId="h1" onAdded={onAdded} />);
  await screen.findByText("Emma Mockingham");
  return onAdded;
}

beforeEach(() => {
  fake.open = [emma];
  fake.added.mockReset().mockResolvedValue({ ok: true });
});

describe("the suggested children card", () => {
  it("shows nothing when the church suggests no one", async () => {
    fake.open = [];
    await render(<SuggestedChildrenCard householdId="h1" onAdded={jest.fn()} />);
    await act(async () => {});
    expect(screen.queryByTestId("suggested-children")).toBeNull();
  });

  it("adds a child to the household and says so", async () => {
    const onAdded = await show();
    expect(screen.getByText("Birthday May 9")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Add Emma Mockingham to household"));
    expect(await screen.findByText("Added Emma Mockingham to your household.")).toBeTruthy();
    expect(fake.added).toHaveBeenCalledWith(emma);
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Emma Mockingham")).toBeNull();
  });

  it("dismisses a child only after the member confirms", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const onAdded = await show();
    await fireEvent.press(screen.getByLabelText("Dismiss Emma Mockingham"));
    expect(alert).toHaveBeenCalledWith("Dismiss Emma?", "two42 won't suggest them again. You can still add them yourself.", expect.any(Array));
    expect(screen.getByText("Emma Mockingham")).toBeTruthy();
    const confirm = (alert.mock.calls[0][2] ?? []).find((button) => button.text === "Dismiss");
    await act(async () => confirm?.onPress?.());
    expect(await screen.findByText("Dismissed. Emma Mockingham won't be suggested again.")).toBeTruthy();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("says so and frees the buttons when a write throws", async () => {
    fake.added.mockRejectedValue(new Error("offline"));
    const onAdded = await show();
    await fireEvent.press(screen.getByLabelText("Add Emma Mockingham to household"));
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeTruthy();
    // The add may have landed before the answer was lost.
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Dismiss Emma Mockingham").props.accessibilityState?.disabled).toBeFalsy();
  });
});
