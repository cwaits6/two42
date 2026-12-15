import type { DateTimePickerProps } from "@expo/ui/community/datetime-picker";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import DatePicker, { dialogValue, pickerLabel, withPicked } from "./DatePicker.android";

let mockDialog: DateTimePickerProps | null = null;
jest.mock("@expo/ui/community/datetime-picker", () => (props: DateTimePickerProps) => {
  mockDialog = props;
  return null;
});

const event = { nativeEvent: { timestamp: 0, utcOffset: 0 } };
// 7:00 PM on December 17 in New York.
const value = new Date("2026-12-18T00:00:00Z");
const zone = "America/New_York";

describe("dialogValue and withPicked", () => {
  it("shows the dialog the reading in the form's zone and sets the answer there", () => {
    const day = dialogValue(value, "date", zone);
    expect([day.getFullYear(), day.getMonth(), day.getDate()]).toEqual([2026, 11, 17]);
    const time = dialogValue(value, "time", zone);
    expect([time.getHours(), time.getMinutes()]).toEqual([19, 0]);
    expect(withPicked(value, new Date(2026, 11, 20, 12), "date", zone).toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(withPicked(value, new Date(2000, 0, 15, 18, 30), "time", zone).toISOString()).toBe("2026-12-17T23:30:00.000Z");
  });

  it("keeps a reading this phone's zone may skip", () => {
    // 2:30 AM does not exist in New York on this day, and the form's zone here is UTC.
    const skipped = new Date("2026-03-08T02:30:00Z");
    const time = dialogValue(skipped, "time", "UTC");
    expect([time.getHours(), time.getMinutes()]).toEqual([2, 30]);
    expect(dialogValue(skipped, "date", "UTC").getHours()).toBe(12);
    expect(withPicked(skipped, time, "time", "UTC")).toBe(skipped);
  });

  it("tries another day when this phone's clocks skipped the reading on the first", () => {
    // What a phone in Khartoum reads for 12:30 PM on January 15, 2000, when its clocks went from 12:00 to 1:00 PM.
    const hours = jest.spyOn(Date.prototype, "getHours").mockReturnValueOnce(13);
    const time = dialogValue(new Date("2026-12-17T12:30:00Z"), "time", "UTC");
    hours.mockRestore();
    expect([time.getFullYear(), time.getHours(), time.getMinutes()]).toEqual([2001, 12, 30]);
  });

  it("keeps the moment when the answer is the reading already shown", () => {
    // Both are 1:30 AM in New York on the day the clocks go back.
    for (const iso of ["2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"]) {
      const at = new Date(iso);
      expect(withPicked(at, dialogValue(at, "time", zone), "time", zone)).toBe(at);
      expect(withPicked(at, dialogValue(at, "date", zone), "date", zone)).toBe(at);
    }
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
    await act(async () => date?.onValueChange?.(event, new Date(2026, 11, 20, 12)));
    expect(changed).toHaveBeenLastCalledWith(event, new Date("2026-12-21T00:00:00Z"));
    expect(mockDialog).toMatchObject({ mode: "time" });
    // The date dialog's late dismissal must not close the time dialog.
    await act(async () => date?.onDismiss?.());
    await act(async () => mockDialog?.onValueChange?.(event, new Date(2000, 0, 15, 18, 30)));
    expect(changed).toHaveBeenLastCalledWith(event, new Date("2026-12-17T23:30:00Z"));
  });

  it("limits the date step to the days the limits fall on in the form's zone", async () => {
    // 7:00 PM on December 10 and on December 24 in New York.
    const limits = { minimumDate: new Date("2026-12-11T00:00:00Z"), maximumDate: new Date("2026-12-25T00:00:00Z") };
    await render(<DatePicker testID="when" value={value} mode="datetime" timeZoneName={zone} {...limits} />);
    await fireEvent.press(screen.getByTestId("when"));
    const days = [mockDialog?.minimumDate, mockDialog?.maximumDate].map((d) => [d?.getMonth(), d?.getDate()]);
    expect(days).toEqual([
      [11, 10],
      [11, 24],
    ]);
    await act(async () => mockDialog?.onValueChange?.(event, new Date(2026, 11, 20, 12)));
    expect(mockDialog).toMatchObject({ mode: "time", minimumDate: undefined, maximumDate: undefined });
  });

  it("names its button when two could show the same value", async () => {
    await render(<DatePicker testID="from" accessibilityLabel="From" value={value} mode="date" timeZoneName={zone} />);
    expect(screen.getByTestId("from").props.accessibilityLabel).toMatch(/^From, .*Dec 17, 2026/);
  });
});
