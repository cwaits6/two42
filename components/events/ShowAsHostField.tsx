"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SHOW_AS_HOST_HELP, SHOW_AS_HOST_LABEL } from "@/lib/events/coHosts";

export function ShowAsHostField({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3">
      <Switch
        id="show_maker_as_host"
        // 48 px target; the margin lines its track up with the 44 px switches above.
        className="-mx-0.5 h-12 min-w-12"
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby="show_maker_as_host-help"
      />
      <div>
        <Label htmlFor="show_maker_as_host" className="min-h-12 text-lg">{SHOW_AS_HOST_LABEL}</Label>
        <p id="show_maker_as_host-help" className="text-base text-muted-foreground">{SHOW_AS_HOST_HELP}</p>
      </div>
    </div>
  );
}
