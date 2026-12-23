"use client";

import { useId, useState } from "react";
import { Check } from "lucide-react";
import { Stepper } from "@/components/ui/stepper";
import {
  asksAboutChildcare,
  asksForOthers,
  othersLimitLine,
  type AnswerCounts as Counts,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import { LOWER_ONLY_HELP } from "@/lib/events/spots";
import { cn } from "@/lib/utils";

interface AnswerCountsProps {
  settings: HeadCountSettings;
  counts: Counts;
  errors: { others?: string; childcare?: string };
  onChange: (counts: Counts) => void;
  disabled: boolean;
  /** Set once replies have closed: no number goes above its own here. */
  ceiling?: Counts | null;
}

/** What a Going answer is asked for: others coming, and how many kids need childcare. */
export function AnswerCounts({ settings, counts, errors, onChange, disabled, ceiling = null }: AnswerCountsProps) {
  const id = useId();
  const [limitPressed, setLimitPressed] = useState(false);
  const change = (next: Partial<Counts>) => {
    setLimitPressed(false);
    onChange({ ...counts, ...next });
  };
  const othersError = errors.others ?? (limitPressed ? othersLimitLine(settings.others_limit) : undefined);
  const helpId = ceiling ? `${id}-closed` : undefined;
  const othersErrorId = othersError ? `${id}-others` : helpId;
  const childcareErrorId = errors.childcare ? `${id}-childcare` : helpId;
  // At a closed date's number the line below already says why it stays.
  const othersMax = (key: "others_adults" | "others_kids", other: number) => {
    const most = settings.others_limit - other;
    const isCapped = !!ceiling && ceiling[key] <= most;
    return { max: isCapped ? ceiling[key] : most, onLimit: isCapped ? undefined : () => setLimitPressed(true) };
  };
  const needsChildcare = counts.childcare_kids > 0;

  return (
    <div className="mt-4 divide-y divide-border rounded-xl bg-card px-4 text-foreground">
      {asksForOthers(settings) && (
        <fieldset data-wrong={errors.others ? true : undefined} className="py-4">
          <legend className="float-left mb-2 w-full text-base font-semibold">Others coming</legend>
          <div className="clear-both space-y-2">
            <Stepper
              label="Adults"
              value={counts.others_adults}
              onChange={(others_adults) => change({ others_adults })}
              {...othersMax("others_adults", counts.others_kids)}
              disabled={disabled}
              describedBy={othersErrorId}
            />
            <Stepper
              label="Kids"
              value={counts.others_kids}
              onChange={(others_kids) => change({ others_kids })}
              {...othersMax("others_kids", counts.others_adults)}
              disabled={disabled}
              describedBy={othersErrorId}
            />
          </div>
          {othersError && (
            <p id={othersErrorId} role="alert" className="mt-2 text-base text-destructive">
              {othersError}
            </p>
          )}
        </fieldset>
      )}
      {asksAboutChildcare(settings) && (
        <div className="space-y-3 py-4">
          <div role="group" aria-labelledby={`${id}-need`} className="space-y-2">
            <p id={`${id}-need`} className="text-base font-semibold">
              Need childcare?
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[true, false].map((need) => {
                const chosen = need === needsChildcare;
                return (
                  <button
                    key={String(need)}
                    type="button"
                    aria-pressed={chosen}
                    disabled={disabled || (need && ceiling?.childcare_kids === 0)}
                    aria-describedby={helpId}
                    onClick={() => !chosen && change({ childcare_kids: need ? 1 : 0 })}
                    className={cn(
                      "inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg border px-3 text-base font-semibold transition-colors disabled:opacity-60",
                      chosen
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-foreground hover:bg-muted",
                    )}
                  >
                    {chosen && <Check className="size-5 shrink-0" aria-hidden="true" />}
                    {need ? "Yes" : "No"}
                  </button>
                );
              })}
            </div>
          </div>
          {needsChildcare && (
            <div data-wrong={errors.childcare ? true : undefined}>
              <Stepper
                label="How many kids?"
                value={counts.childcare_kids}
                onChange={(childcare_kids) => change({ childcare_kids })}
                min={1}
                max={ceiling?.childcare_kids}
                disabled={disabled}
                describedBy={childcareErrorId}
              />
            </div>
          )}
          {errors.childcare && (
            <p id={childcareErrorId} role="alert" className="text-base text-destructive">
              {errors.childcare}
            </p>
          )}
        </div>
      )}
      {ceiling && (
        <p id={helpId} className="py-4 text-base text-muted-foreground">
          {LOWER_ONLY_HELP}
        </p>
      )}
    </div>
  );
}
