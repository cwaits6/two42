import { fireEvent, render, screen } from "@testing-library/react-native";

import { COLOR_CHOICES, pickedColor } from "@/screens/groupSettings/labelColor";

import { ColorPickerField } from "./ColorPickerField.android";

describe("ColorPickerField on Android", () => {
  it("offers colors the forms accept as picked", () => {
    for (const { value } of COLOR_CHOICES) expect(pickedColor(value)).toBe(value);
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
});
