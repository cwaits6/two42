import { fireEvent, render, screen } from "@testing-library/react-native";

import { Stepper } from "./Stepper";

const onChange = jest.fn();
const onLimit = jest.fn();
const show = (value: number, disabled = false) =>
  render(<Stepper label="Adults" value={value} onChange={onChange} max={2} onLimit={onLimit} disabled={disabled} testID="adults" />);
const swipe = (actionName: string) => fireEvent(screen.getByTestId("adults"), "accessibilityAction", { nativeEvent: { actionName } });

beforeEach(() => jest.clearAllMocks());

it("goes up and down by one, by button and by a VoiceOver swipe", async () => {
  await show(1);
  await fireEvent.press(screen.getByLabelText("Increase Adults"));
  await fireEvent.press(screen.getByLabelText("Decrease Adults"));
  await swipe("increment");
  await swipe("decrement");
  expect(onChange.mock.calls.flat()).toEqual([2, 0, 2, 0]);
  expect(screen.getByTestId("adults").props).toMatchObject({ accessibilityRole: "adjustable", accessibilityLabel: "Adults", accessibilityValue: { text: "1" } });
});

it("stays at the top and says why, however it was asked", async () => {
  await show(2);
  await fireEvent.press(screen.getByLabelText("Increase Adults"));
  await swipe("increment");
  expect(onChange).not.toHaveBeenCalled();
  expect(onLimit).toHaveBeenCalledTimes(2);
});

it("stays at the bottom", async () => {
  await show(0);
  await fireEvent.press(screen.getByLabelText("Decrease Adults"));
  expect(onChange).not.toHaveBeenCalled();
});

it("does nothing while disabled", async () => {
  await show(1, true);
  await fireEvent.press(screen.getByLabelText("Increase Adults"));
  await swipe("increment");
  expect(onChange).not.toHaveBeenCalled();
});
