import type { DateTimePickerProps } from "@expo/ui/community/datetime-picker";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import DatePicker, { fromWallClock, pickerLabel, wallClock } from "./DatePicker.android";

let mockDialog: DateTimePickerProps | null = null;
jest.mock("@expo/ui/community/datetime-picker", () => (props: DateTimePickerProps) => {
  mockDialog = props;
  return null;
});

const event = { nativeEvent: { timestamp: 0, utcOffset: 0 } };
// 7:00 PM on December 17 in New York.
const value = new Date("2026-12-18T00:00:00Z");
const zone = "America/New_York";

describe("wallClock", () => {
  it("carries a reading between the form's zone and this phone's, and back", () => {
    const shown = wallClock(value, zone);
    expect([shown.getDate(), shown.getHours(), shown.getMinutes()]).toEqual([17, 19, 0]);
    expect(fromWallClock(shown, zone).toISOString()).toBe(value.toISOString());
    expect(wallClock(value, undefined)).toBe(value);
    expect(fromWallClock(value, undefined)).toBe(value);
  });
});

describe("pickerLabel", () => {
  it("reads the value in the form's zone", () => {
    expect(pickerLabel(value, "datetime", zone)).toMatch(/Dec 17, 2026.*7:00/);
    expect(pickerLabel(value, "date", zone)).toMatch(/Dec 17, 2026/);
    expect(pickerLabel(value, "time", zone)).toMatch(/^7:00/);
  });
});

describe("DatePicker on Android", () => {
  beforeEach(() => {
    mockDialog = null;
  });

  it("opens no dialog until its button is tapped", async () => {
    const changed = jest.fn();
    await render(<DatePicker testID="when" value={value} mode="date" timeZoneName={zone} onValueChange={changed} />);
    expect(mockDialog).toBeNull();
    await fireEvent.press(screen.getByTestId("when"));
    expect(mockDialog).toMatchObject({ mode: "date", presentation: "dialog" });
    await act(async () => mockDialog?.onDismiss?.());
    expect(changed).not.toHaveBeenCalled();
  });

  it("asks for the date and then the time, answering in the form's zone", async () => {
    const changed = jest.fn();
    await render(<DatePicker testID="when" value={value} mode="datetime" timeZoneName={zone} onValueChange={changed} />);
    await fireEvent.press(screen.getByTestId("when"));
    const date = mockDialog;
    const picked = wallClock(value, zone);
    picked.setDate(20);
    await act(async () => date?.onValueChange?.(event, picked));
    expect(changed).toHaveBeenLastCalledWith(event, new Date("2026-12-21T00:00:00Z"));
    expect(mockDialog).toMatchObject({ mode: "time" });
    // The date dialog's late dismissal must not close the time dialog.
    await act(async () => date?.onDismiss?.());
    const time = wallClock(value, zone);
    time.setHours(18, 30);
    await act(async () => mockDialog?.onValueChange?.(event, time));
    expect(changed).toHaveBeenLastCalledWith(event, new Date("2026-12-17T23:30:00Z"));
  });
});
