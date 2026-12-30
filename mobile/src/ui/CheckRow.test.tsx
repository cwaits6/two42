import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, useWindowDimensions } from "react-native";

import { CheckRow } from "./CheckRow";

jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const dimensions = jest.mocked(useWindowDimensions);

it("is a checkbox that says its state and takes a tap", async () => {
  const toggle = jest.fn();
  await render(<CheckRow label="Men" trailing="Some" checked="mixed" onToggle={toggle} />);
  const row = screen.getByRole("checkbox");
  expect(row.props.accessibilityLabel).toBe("Men, Some");
  expect(row.props.accessibilityState).toEqual({ checked: "mixed", disabled: false });
  expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(48);
  await fireEvent.press(row);
  expect(toggle).toHaveBeenCalledTimes(1);
});

it("takes no tap while it is off", async () => {
  const toggle = jest.fn();
  await render(<CheckRow label="Men" checked={false} disabled onToggle={toggle} />);
  await fireEvent.press(screen.getByRole("checkbox"));
  expect(toggle).not.toHaveBeenCalled();
});

it("stacks at the largest text sizes, and never cuts a line off", async () => {
  dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
  await render(<CheckRow label="Everyone who helps on Tuesday evenings" trailing="Some" checked="mixed" onToggle={() => {}} testID="row" />);
  const label = screen.getByText("Everyone who helps on Tuesday evenings");
  expect(label.props.numberOfLines).toBeUndefined();
  let parent = screen.getByText("Some").parent;
  while (parent && typeof parent.type !== "string") parent = parent.parent;
  expect(StyleSheet.flatten(parent?.props.style).flexDirection).toBe("column");
});
