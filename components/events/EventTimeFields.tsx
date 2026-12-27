"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { zoneName } from "@/components/events/eventTimes";
import { copyEnd, withCopyEnd, withCopyStart, type ClockTime, type CopyTimes } from "@/lib/events/copyEvent";

interface EventTimeFieldsProps {
  startTime: string;
  endTime: string;
  onStartTimeChange: (value: string) => void;
  onEndTimeChange: (value: string) => void;
  /** The org's zone: the times are its wall clock, so the form names it. */
  timeZone: string;
  endError?: string;
}

const ZONE_NOTE_ID = "event-time-zone";

/** Start and end, with the org's time zone named beside them. Inputs are named start_time and end_time. */
export function EventTimeFields({
  startTime,
  endTime,
  onStartTimeChange,
  onEndTimeChange,
  timeZone,
  endError,
}: EventTimeFieldsProps) {
  const endInvalid = invalidFieldProps("end_time", endError);
  return (
    <div className="space-y-2">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="start_time" className="text-lg" required>Start time</Label>
          <Input
            id="start_time"
            name="start_time"
            type="datetime-local"
            required
            className="text-lg"
            aria-describedby={ZONE_NOTE_ID}
            value={startTime}
            onChange={(e) => onStartTimeChange(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="end_time" className="text-lg">End time</Label>
          <Input
            id="end_time"
            name="end_time"
            type="datetime-local"
            className="text-lg"
            value={endTime}
            onChange={(e) => onEndTimeChange(e.target.value)}
            {...endInvalid}
            aria-describedby={[ZONE_NOTE_ID, endInvalid["aria-describedby"]].filter(Boolean).join(" ")}
          />
          <FieldError fieldId="end_time" message={endError} />
        </div>
      </div>
      <ZoneNote timeZone={timeZone} />
    </div>
  );
}

function ZoneNote({ timeZone }: { timeZone: string }) {
  return (
    <p id={ZONE_NOTE_ID} className="text-base text-muted-foreground">
      Times are in {zoneName(timeZone)}.
    </p>
  );
}

interface CopyTimeFieldsProps {
  value: CopyTimes;
  onChange: (value: CopyTimes) => void;
  timeZone: string;
  startError?: string;
  endError?: string;
}

/** Start and end of a copy. Each date has a box of its own, because one box for both can't hold a time with no date. */
export function CopyTimeFields({ value, onChange, timeZone, startError, endError }: CopyTimeFieldsProps) {
  return (
    <div className="space-y-4">
      <DateAndTime
        id="start_time"
        label="Start time"
        required
        value={value}
        onChange={(change) => onChange(withCopyStart(value, change))}
        error={startError}
      />
      <DateAndTime
        id="end_time"
        label="End time"
        value={copyEnd(value)}
        onChange={(change) => onChange(withCopyEnd(value, change))}
        error={endError}
      />
      <ZoneNote timeZone={timeZone} />
    </div>
  );
}

function DateAndTime({
  id,
  label,
  required = false,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  required?: boolean;
  value: ClockTime;
  onChange: (change: Partial<ClockTime>) => void;
  error?: string;
}) {
  const invalid = invalidFieldProps(id, error);
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="space-y-2">
      <Label id={`${id}-label`} htmlFor={id} className="text-lg" required={required}>{label}</Label>
      <div className="grid gap-3 md:grid-cols-2">
        {/* Not `required`: the browser's own message would show in place of the form's. */}
        <Input
          id={id}
          type="date"
          aria-label="Date"
          aria-required={required || undefined}
          className="text-lg"
          value={value.date}
          onChange={(e) => onChange({ date: e.target.value })}
          {...invalid}
          aria-describedby={[ZONE_NOTE_ID, invalid["aria-describedby"]].filter(Boolean).join(" ")}
        />
        <Input
          id={`${id}_clock`}
          type="time"
          aria-label="Time"
          required={required}
          className="text-lg"
          value={value.clock}
          onChange={(e) => onChange({ clock: e.target.value })}
          {...invalid}
        />
      </div>
      <FieldError fieldId={id} message={error} />
    </div>
  );
}
