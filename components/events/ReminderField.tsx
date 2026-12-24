"use client";

import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { REMINDER_ITEMS, reminderLabel, REPLY_BY_REMINDER_HELP } from "@/lib/events/reminders";

interface ReminderFieldProps {
  /** Days before the event, 0 for none. */
  value: number;
  onChange: (days: number) => void;
  /** The group's leader turned event reminders off; the choice is kept for when they're back on. */
  groupOff: boolean;
  /** The date takes answers until a reply-by date, which is what the same choice then counts back from for them. */
  hasReplyBy: boolean;
}

const HELP_ID = "reminder_days_before-help";

export function ReminderField({ value, onChange, groupOff, hasReplyBy }: ReminderFieldProps) {
  const help = groupOff
    ? "Event reminders are off for this group."
    : hasReplyBy && value > 0
      ? REPLY_BY_REMINDER_HELP
      : null;
  return (
    <div className="space-y-2">
      <Label htmlFor="reminder_days_before" className="text-lg">Send a reminder</Label>
      <Select
        items={REMINDER_ITEMS}
        value={String(value)}
        onValueChange={(next) => onChange(Number(next ?? value))}
      >
        <SelectTrigger
          id="reminder_days_before"
          className="w-full text-lg"
          aria-describedby={help ? HELP_ID : undefined}
        >
          <SelectValue>{reminderLabel(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {REMINDER_ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {help && (
        <p id={HELP_ID} className="text-base text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}
