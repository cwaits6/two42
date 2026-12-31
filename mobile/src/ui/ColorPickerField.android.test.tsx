import { fireEvent, render, screen } from "@testing-library/react-native";

import { COLOR_CHOICES, pickedColor } from "@/screens/groupSettings/labelColor";
import { validateGroupColor } from "@/shared/groupSettings";

import { ColorPickerField } from "./ColorPickerField.android";

jest.mock("./Icon", () => {
  const { View } = jest.requireActual("react-native");
  return { Icon: ({ name, tintColor }: { name: string; tintColor: string }) => <View testID={`icon-${name}`} style={{ tintColor }} /> };
});

const names = () => screen.getAllByRole("radio").map((choice) => choice.props.accessibilityLabel);
const chosen = () =>
  screen.getAllByRole("radio").filter((choice) => choice.props.accessibilityState.selected).map((choice) => choice.props.accessibilityLabel);

describe("ColorPickerField on Android", () => {
  it("offers colors the forms accept as picked", () => {
    for (const { value } of COLOR_CHOICES) {
      expect(pickedColor(value)).toBe(value);
      expect(validateGroupColor(value).ok).toBe(true);
    }
  });

  it("marks the form's color and reports the one tapped", async () => {
    const changed = jest.fn();
    await render(<ColorPickerField selection="#B85C38" onSelectionChange={changed} />);
    expect(screen.getByLabelText("Clay").props.accessibilityState.selected).toBe(true);
    expect(screen.getByLabelText("Blue").props.accessibilityState.selected).toBe(false);
    await fireEvent.press(screen.getByLabelText("Blue"));
    expect(changed).toHaveBeenCalledWith("#2e6f9e");
  });

  it("takes no taps while the form saves", async () => {
    const changed = jest.fn();
    await render(<ColorPickerField selection="#b85c38" disabled onSelectionChange={changed} />);
    await fireEvent.press(screen.getByLabelText("Blue"));
    expect(changed).not.toHaveBeenCalled();
  });

  it("marks the chosen color with a check that reads on it", async () => {
    for (const [selection, tint] of [["#2e6f9e", "#FFFFFF"], ["#e8a33d", "#2A211A"]]) {
      await render(<ColorPickerField selection={selection} onSelectionChange={jest.fn()} />);
      expect(screen.getAllByTestId("icon-check")).toHaveLength(1);
      expect(screen.getByTestId("icon-check")).toHaveStyle({ tintColor: tint });
    }
  });

  it("offers a saved color outside the eight as a ninth, until another is saved", async () => {
    const changed = jest.fn();
    const shown = await render(<ColorPickerField selection="#336699" saved="#336699" onSelectionChange={changed} />);
    expect(names()).toEqual([...COLOR_CHOICES.map(({ name }) => name), "Color, #336699"]);
    expect(chosen()).toEqual(["Color, #336699"]);
    await shown.rerender(<ColorPickerField selection="#2e6f9e" saved="#336699" onSelectionChange={changed} />);
    expect(chosen()).toEqual(["Blue"]);
    await fireEvent.press(screen.getByLabelText("Color, #336699"));
    expect(changed).toHaveBeenCalledWith("#336699");
    await shown.rerender(<ColorPickerField selection="#2e6f9e" saved="#2e6f9e" onSelectionChange={changed} />);
    expect(names()).toHaveLength(8);
  });

  it("keeps the color it opened with for a form that does not say what is saved", async () => {
    const shown = await render(<ColorPickerField selection="#336699" onSelectionChange={jest.fn()} />);
    await shown.rerender(<ColorPickerField selection="#2e6f9e" onSelectionChange={jest.fn()} />);
    expect(names()).toContain("Color, #336699");
  });

  it("marks none when there is no color yet", async () => {
    await render(<ColorPickerField selection="#b85c38" saved={null} unset onSelectionChange={jest.fn()} />);
    expect(chosen()).toEqual([]);
    expect(names()).toHaveLength(8);
  });
});
