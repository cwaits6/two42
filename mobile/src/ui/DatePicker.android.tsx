import type { DateTimePickerProps } from "@expo/ui/community/datetime-picker";
import { DatePickerDialog, Host, TimePickerDialog } from "@expo/ui/jetpack-compose";
import { DateTime } from "luxon";
import { useRef, useState } from "react";
import { StyleSheet } from "react-native";

import { useScheme } from "@/theme/useScheme";

import { Button } from "./Button";
import type { DatePickerProps } from "./DatePicker";
import { composeColors } from "./material";

type Mode = NonNullable<DateTimePickerProps["mode"]>;

type Step = "date" | "time";

type Open = { step: Step; id: number };

// Two days, because a zone can move its clocks on any one of them and skip the reading asked for.
const CLOCK_DAYS = [
  [2000, 0, 15],
  [2001, 6, 15],
] as const;

/**
 * A moment on this phone showing the fields of `value` in `zone` that `step` asks about. Noon, and a
 * day with no clock change, keep a reading this phone's own zone skips or repeats out of the dialog.
 */
export function dialogValue(value: Date, step: Step, zone: string | undefined): Date {
  const at = DateTime.fromJSDate(value, { zone });
  if (step === "date") return new Date(at.year, at.month - 1, at.day, 12);
  const days = CLOCK_DAYS.map(([year, month, day]) => new Date(year, month, day, at.hour, at.minute));
  return days.find((d) => d.getHours() === at.hour && d.getMinutes() === at.minute) ?? days[0];
}

/** `value` with the fields `step` asked about replaced by the ones `picked` shows on this phone. */
export function withPicked(value: Date, picked: Date, step: Step, zone: string | undefined): Date {
  const at = DateTime.fromJSDate(value, { zone });
  const fields =
    step === "date"
      ? { year: picked.getFullYear(), month: picked.getMonth() + 1, day: picked.getDate() }
      : { hour: picked.getHours(), minute: picked.getMinutes() };
  // An unchanged reading keeps its moment: in a repeated hour the fields alone cannot say which one it was.
  const same = Object.entries(fields).every(([unit, n]) => at.get(unit as keyof typeof fields) === n);
  return same ? value : at.set(fields).toJSDate();
}

// Material's calendar works in UTC days: it takes and answers midnight UTC of the day it shows.
const toUtcDay = (local: Date) => new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
const fromUtcDay = (day: Date) => new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 12);

export function pickerLabel(value: Date, mode: Mode, zone: string | undefined): string {
  const at = DateTime.fromJSDate(value, zone ? { zone } : undefined);
  if (mode === "time") return at.toLocaleString(DateTime.TIME_SIMPLE);
  return at.toLocaleString(mode === "date" ? DateTime.DATE_MED_WITH_WEEKDAY : DateTime.DATETIME_MED_WITH_WEEKDAY);
}

/**
 * Android's picker is a dialog that opens the moment it is drawn, shows this phone's own clock and
 * has no date-and-time mode. So the form shows the value on a button, the dialog opens on a tap,
 * a date and time are asked one after the other, and each answer is set on the value in the form's zone.
 */
export default function DatePicker({
  value,
  mode = "date",
  timeZoneName,
  minimumDate,
  maximumDate,
  disabled,
  testID,
  accessibilityLabel,
  onValueChange,
}: DatePickerProps) {
  const { scheme, values } = useScheme();
  const [open, setOpen] = useState<Open | null>(null);
  // A dialog can report its dismissal after its choice; only the dialog now open may close the picker.
  const latest = useRef(0);
  const show = (step: Step | null) => {
    latest.current += 1;
    setOpen(step ? { step, id: latest.current } : null);
  };

  const label = pickerLabel(value, mode, timeZoneName);
  const shown = (step: Step) => dialogValue(value, step, timeZoneName);
  // The dialog reads a limit as a day on this phone, so each is shown the day it falls on in the form's zone.
  const limit = (date: Date | undefined) => date && dialogValue(date, "date", timeZoneName);

  const answer = (dialog: Open, picked: Date) => {
    if (dialog.id !== latest.current) return;
    show(dialog.step === "date" && mode === "datetime" ? "time" : null);
    const next = withPicked(value, picked, dialog.step, timeZoneName);
    onValueChange?.({ nativeEvent: { timestamp: next.getTime(), utcOffset: -next.getTimezoneOffset() } }, next);
  };
  const dismiss = (dialog: Open) => {
    if (dialog.id === latest.current) show(null);
  };

  return (
    <>
      <Button
        kind="secondary"
        label={label}
        accessibilityLabel={accessibilityLabel ? `${accessibilityLabel}, ${label}` : label}
        testID={testID}
        disabled={disabled}
        onPress={() => show(mode === "time" ? "time" : "date")}
      />
      {open ? (
        <Host key={open.id} colorScheme={scheme} colorOverrides={composeColors(values)} style={styles.host}>
          {open.step === "date" ? (
            <DatePickerDialog
              initialDate={toUtcDay(shown(open.step)).toISOString()}
              selectableDates={minimumDate || maximumDate ? { start: limit(minimumDate), end: limit(maximumDate) } : undefined}
              onDateSelected={(day) => answer(open, fromUtcDay(day))}
              onDismissRequest={() => dismiss(open)}
            />
          ) : (
            <TimePickerDialog
              initialDate={shown(open.step).toISOString()}
              onDateSelected={(time) => answer(open, time)}
              onDismissRequest={() => dismiss(open)}
            />
          )}
        </Host>
      ) : null}
    </>
  );
}

// The dialog has its own window, so the view that holds it takes no room in the form.
const styles = StyleSheet.create({ host: { position: "absolute" } });
