import type { DatePickerDialogProps, TimePickerDialogProps } from "@expo/ui/jetpack-compose";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import * as ReactNative from "react-native";

import { dateKey, keyDate } from "@/screens/serving/teamSettingsDraft";
import { isoToLocalInput, localToUTCISO } from "@/shared/zone";
import { palette } from "@/theme/palette";

import DatePicker, { dialogValue, pickerLabel, withPicked } from "./DatePicker.android";

type Dialog = ({ mode: "date" } & DatePickerDialogProps) | ({ mode: "time" } & TimePickerDialogProps);
let mockDialog: Dialog | null = null;
let mockHost: { colorScheme: string; colorOverrides: Record<string, string> };
jest.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children, ...props }: { children: ReactNode } & typeof mockHost) => {
    const { View } = jest.requireActual<typeof ReactNative>("react-native");
    mockHost = props;
    return <View testID="dialog">{children}</View>;
  },
  DatePickerDialog: (props: DatePickerDialogProps) => {
    mockDialog = { mode: "date", ...props };
    return null;
  },
  TimePickerDialog: (props: TimePickerDialogProps) => {
    mockDialog = { mode: "time", ...props };
    return null;
  },
}));

const event = expect.objectContaining({ nativeEvent: expect.anything() });
/** Taps OK on the open dialog, as Material answers: a day as its midnight UTC, a time as a moment on this phone. */
const pickDay = (day: string, dialog = mockDialog) => act(async () => dialog?.onDateSelected?.(new Date(`${day}T00:00:00Z`)));
const pickTime = (hour: number, minute: number) =>
  act(async () => mockDialog?.onDateSelected?.(new Date(2000, 0, 15, hour, minute)));
const dismiss = (dialog = mockDialog) => act(async () => dialog?.onDismissRequest());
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
    expect(mockDialog).toMatchObject({ mode: "date", initialDate: "2026-12-17T00:00:00.000Z" });
    await dismiss();
    expect(changed).not.toHaveBeenCalled();
  });

  it("asks for the date and then the time, answering in the form's zone", async () => {
    const changed = jest.fn();
    await render(<DatePicker testID="when" value={value} mode="datetime" timeZoneName={zone} onValueChange={changed} />);
    await fireEvent.press(screen.getByTestId("when"));
    const date = mockDialog;
    await pickDay("2026-12-20");
    expect(changed).not.toHaveBeenCalled();
    expect(mockDialog).toMatchObject({ mode: "time" });
    // The date dialog's late dismissal must not close the time dialog.
    await dismiss(date);
    expect(screen.getByTestId("dialog")).toBeOnTheScreen();
    await pickTime(18, 30);
    expect(changed.mock.calls).toEqual([[event, new Date("2026-12-20T23:30:00Z")]]);
  });

  // The native dialog stays on the screen until it is no longer drawn.
  const isOpen = () => screen.queryByTestId("dialog") !== null;

  it.each(["date", "time", "datetime"] as const)("closes on Back or Cancel in %s mode, and opens again", async (mode) => {
    await render(<DatePicker testID="when" value={value} mode={mode} timeZoneName={zone} />);
    for (let time = 0; time < 2; time += 1) {
      await fireEvent.press(screen.getByTestId("when"));
      expect(isOpen()).toBe(true);
      await dismiss();
      expect(isOpen()).toBe(false);
    }
  });

  it("closes on Back or Cancel at the time step, and drops the day chosen before it", async () => {
    const changed = jest.fn();
    await render(<DatePicker testID="when" value={value} mode="datetime" timeZoneName={zone} onValueChange={changed} />);
    await fireEvent.press(screen.getByTestId("when"));
    await pickDay("2026-12-20");
    expect(mockDialog).toMatchObject({ mode: "time" });
    expect(isOpen()).toBe(true);
    await dismiss();
    expect(isOpen()).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("when"));
    expect(mockDialog).toMatchObject({ mode: "date", initialDate: "2026-12-17T00:00:00.000Z" });
  });

  it.each(["date", "time", "datetime"] as const)("closes after the last choice in %s mode", async (mode) => {
    await render(<DatePicker testID="when" value={value} mode={mode} timeZoneName={zone} />);
    await fireEvent.press(screen.getByTestId("when"));
    if (mode !== "time") await pickDay("2026-12-20");
    if (mode === "datetime") expect(isOpen()).toBe(true);
    if (mode !== "date") await pickTime(18, 30);
    expect(isOpen()).toBe(false);
  });

  it("limits the date step to the days the limits fall on in the form's zone", async () => {
    // 7:00 PM on December 10 and on December 24 in New York.
    const limits = { minimumDate: new Date("2026-12-11T00:00:00Z"), maximumDate: new Date("2026-12-25T00:00:00Z") };
    await render(<DatePicker testID="when" value={value} mode="datetime" timeZoneName={zone} {...limits} />);
    await fireEvent.press(screen.getByTestId("when"));
    const range = mockDialog?.mode === "date" ? mockDialog.selectableDates : undefined;
    const days = [range?.start, range?.end].map((d) => [d?.getMonth(), d?.getDate()]);
    expect(days).toEqual([
      [11, 10],
      [11, 24],
    ]);
    await pickDay("2026-12-20");
    expect(mockDialog).toMatchObject({ mode: "time" });
    expect(mockDialog).not.toHaveProperty("selectableDates");
  });

  it("names its button when two could show the same value", async () => {
    await render(<DatePicker testID="from" accessibilityLabel="From" value={value} mode="date" timeZoneName={zone} />);
    expect(screen.getByTestId("from").props.accessibilityLabel).toMatch(/^From, .*Dec 17, 2026/);
  });

  it.each(["light", "dark"] as const)("draws the dialog in the app's own colors in %s", async (scheme) => {
    const mode = jest.spyOn(ReactNative, "useColorScheme").mockReturnValue(scheme);
    await render(<DatePicker testID="when" value={value} mode="date" timeZoneName={zone} />);
    await fireEvent.press(screen.getByTestId("when"));
    expect(mockHost).toMatchObject({
      colorScheme: scheme,
      colorOverrides: { primary: palette[scheme].clayText, surfaceContainerHigh: palette[scheme].card },
    });
    mode.mockRestore();
  });
});

// The iPhone's picker answers a moment that shows the choice in the zone the form passes. Each form
// below turns that moment into what it saves; the same choice here has to save the same value.
describe("what a form saves", () => {
  beforeEach(() => {
    mockDialog = null;
  });

  async function open(props: { value: Date; mode: "date" | "time" | "datetime"; timeZoneName?: string }) {
    const picked: Date[] = [];
    await render(<DatePicker testID="when" {...props} onValueChange={(_event, date) => picked.push(date)} />);
    await fireEvent.press(screen.getByTestId("when"));
    return picked;
  }

  // Zones far enough apart that this phone, wherever it is, is outside at least three of them.
  it.each([
    ["America/Chicago", "2026-07-11T14:15:00.000Z"],
    ["Asia/Tokyo", "2026-07-11T00:15:00.000Z"],
    ["Pacific/Pago_Pago", "2026-07-11T20:15:00.000Z"],
    ["Pacific/Kiritimati", "2026-07-10T19:15:00.000Z"],
  ])("saves an event's start in the event's zone, %s", async (eventZone, moment) => {
    // The event form's own conversion.
    let start = "2026-07-04T18:00";
    const form = () => ({ value: new Date(localToUTCISO(start, eventZone)), mode: "datetime" as const, timeZoneName: eventZone });
    const save = (date: Date) => (start = isoToLocalInput(date.toISOString(), eventZone));
    await render(<DatePicker testID="when" {...form()} onValueChange={(_event, date) => save(date)} />);
    await fireEvent.press(screen.getByTestId("when"));
    expect(mockDialog?.initialDate).toBe("2026-07-04T00:00:00.000Z");
    await pickDay("2026-07-11");
    const clock = new Date(mockDialog!.initialDate!);
    expect([clock.getHours(), clock.getMinutes()]).toEqual([18, 0]);
    await pickTime(9, 15);
    expect(start).toBe("2026-07-11T09:15");
    expect(localToUTCISO(start, eventZone)).toBe(moment);
  });

  it("saves a supper's moment in the church's zone", async () => {
    const picked = await open({ value: new Date("2026-12-18T00:00:00Z"), mode: "datetime", timeZoneName: zone });
    await pickDay("2026-12-31");
    await pickTime(19, 0);
    expect(picked.map((date) => date.toISOString())).toEqual(["2027-01-01T00:00:00.000Z"]);
  });

  it("saves a day and a time kept in UTC as the ones chosen", async () => {
    const day = await open({ value: new Date("2026-12-17T00:00:00Z"), mode: "date", timeZoneName: "UTC" });
    expect(mockDialog?.initialDate).toBe("2026-12-17T00:00:00.000Z");
    await pickDay("2026-12-31");
    expect(day.at(-1)?.toISOString().slice(0, 10)).toBe("2026-12-31");
    const time = await open({ value: new Date("2000-01-01T18:00:00Z"), mode: "time", timeZoneName: "UTC" });
    await pickTime(7, 45);
    expect(time.at(-1)?.toISOString().slice(11, 16)).toBe("07:45");
  });

  it("saves a lesson's or a fund's plain day as the one chosen", async () => {
    const picked = await open({ value: keyDate("2026-12-17", new Date()), mode: "date" });
    expect(mockDialog?.initialDate).toBe("2026-12-17T00:00:00.000Z");
    await pickDay("2027-01-01");
    expect(dateKey(picked.at(-1)!)).toBe("2027-01-01");
  });
});
