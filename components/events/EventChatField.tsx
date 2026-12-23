"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { EVENT_CHAT_HELP, EVENT_CHAT_LABEL, EVENT_CHAT_NEEDS_NAMES, EVENT_CHAT_OFF_HELP } from "@/lib/events/chat";

/** Shows as off, and can't be used, while the group can't see who's coming. */
export function EventChatField({
  checked,
  onChange,
  showsNames,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  showsNames: boolean;
}) {
  const on = checked && showsNames;
  return (
    <div className="flex items-start gap-3">
      <Switch
        id="chat_enabled"
        // 48 px target; the margin lines its track up with the 44 px switch above.
        className="-mx-0.5 h-12 min-w-12"
        checked={on}
        disabled={!showsNames}
        onCheckedChange={onChange}
        aria-describedby="chat_enabled-help"
      />
      <div>
        <Label htmlFor="chat_enabled" className="min-h-12 text-lg">{EVENT_CHAT_LABEL}</Label>
        <div id="chat_enabled-help" className="space-y-1 text-base text-muted-foreground">
          <p>
            {EVENT_CHAT_HELP}
            {on && ` ${EVENT_CHAT_OFF_HELP}`}
          </p>
          {!showsNames && <p className="text-foreground">{EVENT_CHAT_NEEDS_NAMES}</p>}
        </div>
      </div>
    </div>
  );
}
