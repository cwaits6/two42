"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SHOW_ATTENDEES_HELP, SHOW_ATTENDEES_LABEL } from "@/lib/events/attendees";

export function ShowAttendeesField({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3">
      <Switch
        id="show_attendee_list"
        // 48 px target; the margin lines its track up with the 44 px switch above.
        className="-mx-0.5 h-12 min-w-12"
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby="show_attendee_list-help"
      />
      <div>
        <Label htmlFor="show_attendee_list" className="min-h-12 text-lg">{SHOW_ATTENDEES_LABEL}</Label>
        <p id="show_attendee_list-help" className="text-base text-muted-foreground">{SHOW_ATTENDEES_HELP}</p>
      </div>
    </div>
  );
}
