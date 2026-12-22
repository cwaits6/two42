import { OTHERS_LIMIT_MAX, OTHERS_LIMIT_MIN, type HeadCountSettings } from "@/shared/headCounts";
import { Stepper } from "@/ui/Stepper";
import { SwitchRow } from "@/ui/SwitchRow";

/** What an event asks for with a Going answer. Shown while Ask for RSVPs is on, for every date of an event. */
export function HeadCountFields({
  value,
  onChange,
  disabled,
}: {
  value: HeadCountSettings;
  onChange: (value: HeadCountSettings) => void;
  disabled: boolean;
}) {
  const set = (next: Partial<HeadCountSettings>) => onChange({ ...value, ...next });
  return (
    <>
      <SwitchRow
        label="Ask for head counts"
        value={value.ask_head_counts}
        onChange={(ask_head_counts) => set({ ask_head_counts })}
        disabled={disabled}
        testID="event-ask-head-counts"
      />
      {value.ask_head_counts ? (
        <>
          <SwitchRow
            label="Allow others coming"
            value={value.allow_others}
            onChange={(allow_others) => set({ allow_others })}
            disabled={disabled}
            testID="event-allow-others"
          />
          {value.allow_others ? (
            <Stepper
              label="Others per answer"
              value={value.others_limit}
              onChange={(others_limit) => set({ others_limit })}
              min={OTHERS_LIMIT_MIN}
              max={OTHERS_LIMIT_MAX}
              disabled={disabled}
              testID="event-others-limit"
            />
          ) : null}
          <SwitchRow
            label="Ask about childcare"
            value={value.ask_childcare}
            onChange={(ask_childcare) => set({ ask_childcare })}
            disabled={disabled}
            testID="event-ask-childcare"
          />
        </>
      ) : null}
    </>
  );
}
