"use client";

import { useId } from "react";
import { Minus, Plus } from "lucide-react";

interface StepperProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  /** The highest value + reaches; left out, there is none. */
  max?: number;
  /** Told of a press on + at `max`, to say why it stays. */
  onLimit?: () => void;
  disabled?: boolean;
  /** The id of text about the value, such as an error. */
  describedBy?: string;
}

const BUTTON =
  "flex size-12 shrink-0 items-center justify-center rounded-full border border-border bg-background text-brand-primary-text transition-colors hover:bg-muted disabled:opacity-60 aria-disabled:opacity-60";

/**
 * A small number set with − and +, never typed. At an end the button stays
 * focusable: a press at the top is answered by `onLimit`, and focus isn't lost.
 */
export function Stepper({ label, value, onChange, min = 0, max, onLimit, disabled, describedBy }: StepperProps) {
  const labelId = useId();
  const atMin = value <= min;
  const atMax = max !== undefined && value >= max;
  return (
    <div role="group" aria-labelledby={labelId} aria-describedby={describedBy} className="flex min-h-12 items-center justify-between gap-3">
      <span id={labelId} className="min-w-0 text-base text-foreground">
        {label}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          aria-disabled={atMin}
          disabled={disabled}
          onClick={() => !atMin && onChange(value - 1)}
          className={BUTTON}
        >
          <Minus className="size-5" aria-hidden="true" />
        </button>
        <output aria-live="polite" className="min-w-8 text-center text-xl font-semibold text-foreground tabular-nums">
          {value}
        </output>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          aria-disabled={atMax}
          disabled={disabled}
          onClick={() => (atMax ? onLimit?.() : onChange(value + 1))}
          className={BUTTON}
        >
          <Plus className="size-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
