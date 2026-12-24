"use client";

import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  NOBODY_TO_TELL,
  NOTE_LABEL,
  NOTE_TOO_LONG,
  noteTooLong,
  TELL_HELP_OFF,
  TELL_HELP_ON,
  TELL_LABEL,
  type TellCheck,
  type TellChoice,
} from "@/lib/events/tell";

/** The choice to tell people, with a note, inside the question about an action; null `check` is still being read. */
export function TellPeople({
  check,
  choice,
  onChange,
}: {
  check: TellCheck | null;
  choice: TellChoice;
  onChange: (choice: TellChoice) => void;
}) {
  const id = useId();
  if (check === "none") return null;
  if (check === "nobody") return <p className="text-base text-foreground">{NOBODY_TO_TELL}</p>;
  if (check === null) {
    return (
      <div role="status" className="h-24 animate-pulse rounded-xl bg-muted">
        <span className="sr-only">Loading</span>
      </div>
    );
  }
  const isTooLong = noteTooLong(choice);
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Switch
          id={`${id}-tell`}
          className="h-12 min-w-12"
          checked={choice.isOn}
          onCheckedChange={(isOn) => onChange({ ...choice, isOn })}
          aria-describedby={`${id}-help`}
        />
        <div className="min-w-0">
          <Label htmlFor={`${id}-tell`} className="min-h-12 text-lg leading-snug">
            {TELL_LABEL}
          </Label>
          <p id={`${id}-help`} className="text-base text-muted-foreground">
            {choice.isOn ? TELL_HELP_ON : TELL_HELP_OFF}
          </p>
        </div>
      </div>
      {choice.isOn && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-note`} className="text-lg">
            {NOTE_LABEL}
          </Label>
          <Textarea
            id={`${id}-note`}
            rows={3}
            className="max-h-60 text-lg"
            value={choice.note}
            onChange={(e) => onChange({ ...choice, note: e.target.value })}
            aria-invalid={isTooLong}
            aria-describedby={isTooLong ? `${id}-error` : undefined}
          />
          {isTooLong && (
            <p id={`${id}-error`} role="alert" className="text-base text-destructive">
              {NOTE_TOO_LONG}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
