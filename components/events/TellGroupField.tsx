"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TELL_GROUP_LABEL } from "@/lib/events/tellGroup";

export function TellGroupField({
  checked,
  disabled,
  help,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  help: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch
        id="tell_group"
        // 48 px target; the margin lines its track up with the 44 px switches above.
        className="-mx-0.5 h-12 min-w-12"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-describedby="tell_group-help"
      />
      <div>
        <Label htmlFor="tell_group" className="min-h-12 text-lg">{TELL_GROUP_LABEL}</Label>
        {/* Full contrast while it says why the switch can't be used. */}
        <p id="tell_group-help" className={disabled ? "text-base text-foreground" : "text-base text-muted-foreground"}>
          {help}
        </p>
      </div>
    </div>
  );
}
