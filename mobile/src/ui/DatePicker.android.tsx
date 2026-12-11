import Picker, { type DateTimePickerProps } from "@expo/ui/community/datetime-picker";
import { DateTime } from "luxon";
import { useRef, useState } from "react";

import { Button } from "./Button";

type Mode = NonNullable<DateTimePickerProps["mode"]>;

/** The moment whose clock reading on this phone is the reading `value` has in `zone`. */
export function wallClock(value: Date, zone: string | undefined): Date {
  return zone ? DateTime.fromJSDate(value, { zone }).setZone("local", { keepLocalTime: true }).toJSDate() : value;
}

/** The moment in `zone` whose clock reading is the one `picked` has on this phone. */
export function fromWallClock(picked: Date, zone: string | undefined): Date {
  return zone ? DateTime.fromJSDate(picked).setZone(zone, { keepLocalTime: true }).toJSDate() : picked;
}

export function pickerLabel(value: Date, mode: Mode, zone: string | undefined): string {
  const at = DateTime.fromJSDate(value, zone ? { zone } : undefined);
  if (mode === "time") return at.toLocaleString(DateTime.TIME_SIMPLE);
  return at.toLocaleString(mode === "date" ? DateTime.DATE_MED_WITH_WEEKDAY : DateTime.DATETIME_MED_WITH_WEEKDAY);
}

/**
 * Android's picker is a dialog that opens the moment it is drawn, shows this phone's own clock and
 * has no date-and-time mode. So the form shows the value on a button, the dialog opens on a tap,
 * a date and time are asked one after the other, and readings are carried to and from the form's zone.
 */
export default function DatePicker({ value, mode = "date", timeZoneName, disabled, testID, onValueChange }: DateTimePickerProps) {
  const [open, setOpen] = useState<{ step: "date" | "time"; id: number } | null>(null);
  // A dialog can report its dismissal after its choice; only the dialog now open may close the picker.
  const latest = useRef(0);
  const show = (step: "date" | "time" | null) => {
    latest.current += 1;
    setOpen(step ? { step, id: latest.current } : null);
  };

  return (
    <>
      <Button
        kind="secondary"
        label={pickerLabel(value, mode, timeZoneName)}
        testID={testID}
        disabled={disabled}
        onPress={() => show(mode === "time" ? "time" : "date")}
      />
      {open ? (
        <Picker
          key={open.step}
          value={wallClock(value, timeZoneName)}
          mode={open.step}
          presentation="dialog"
          onValueChange={(event, picked) => {
            if (open.id !== latest.current) return;
            show(open.step === "date" && mode === "datetime" ? "time" : null);
            onValueChange?.(event, fromWallClock(picked, timeZoneName));
          }}
          onDismiss={() => {
            if (open.id === latest.current) show(null);
          }}
        />
      ) : null}
    </>
  );
}
