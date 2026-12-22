"use client";

import { Label } from "@/components/ui/label";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { OTHERS_LIMIT_MAX, OTHERS_LIMIT_MIN, type HeadCountSettings } from "@/lib/events/headCounts";

interface HeadCountFieldsProps {
  value: HeadCountSettings;
  onChange: (value: HeadCountSettings) => void;
}

function SettingSwitch({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex min-h-12 items-center gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="text-lg">
        {label}
      </Label>
    </div>
  );
}

/** What an event asks for with a Going answer. Shown while Ask for RSVPs is on, for every date of an event. */
export function HeadCountFields({ value, onChange }: HeadCountFieldsProps) {
  const set = (next: Partial<HeadCountSettings>) => onChange({ ...value, ...next });
  return (
    <div className="space-y-2 rounded-2xl border border-border bg-background p-4">
      <SettingSwitch
        id="ask_head_counts"
        label="Ask for head counts"
        checked={value.ask_head_counts}
        onChange={(ask_head_counts) => set({ ask_head_counts })}
      />
      {value.ask_head_counts && (
        <>
          <SettingSwitch
            id="allow_others"
            label="Allow others coming"
            checked={value.allow_others}
            onChange={(allow_others) => set({ allow_others })}
          />
          {value.allow_others && (
            <Stepper
              label="Others per answer"
              value={value.others_limit}
              onChange={(others_limit) => set({ others_limit })}
              min={OTHERS_LIMIT_MIN}
              max={OTHERS_LIMIT_MAX}
            />
          )}
          <SettingSwitch
            id="ask_childcare"
            label="Ask about childcare"
            checked={value.ask_childcare}
            onChange={(ask_childcare) => set({ ask_childcare })}
          />
        </>
      )}
    </div>
  );
}
