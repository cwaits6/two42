import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RsvpStatus } from "@/lib/types";

export const RSVP_OPTIONS: { value: RsvpStatus; label: string }[] = [
  { value: "yes", label: "Going" },
  { value: "maybe", label: "Maybe" },
  { value: "no", label: "Can't go" },
];

/** `primary` sits on a Clay fill (the event card); `default` on a light card; `quiet` on a light card that keeps its Clay for something else. */
export type ReplyTone = "default" | "primary" | "quiet";

export const REPLY_TONES = {
  default: {
    chosen: "border-primary bg-primary text-primary-foreground",
    open: "border-border bg-card text-foreground hover:bg-muted",
    error: "text-destructive",
  },
  primary: {
    chosen: "border-brand-accent bg-brand-accent text-accent-foreground",
    open: "border-white/60 bg-transparent text-white hover:bg-primary-foreground/15",
    error: "font-semibold text-white",
  },
  quiet: {
    chosen: "border-brand-primary-text bg-brand-warm text-brand-primary-text",
    open: "border-border bg-card text-foreground hover:bg-muted",
    error: "text-destructive",
  },
} as const;

interface ReplyButtonsProps {
  /** The answer shown as chosen, or none. */
  shown: RsvpStatus | null;
  onChoose: (status: RsvpStatus) => void;
  disabled: boolean;
  /** Answers that can't be picked now, while the others can. */
  off?: readonly RsvpStatus[];
  error: string | null;
  tone: ReplyTone;
  /** The id of text that says why the buttons are off. */
  describedBy?: string;
}

/** Going, Maybe and Can't go. The chosen reply carries a check and aria-pressed, never color alone. */
export function ReplyButtons({ shown, onChoose, disabled, off = [], error, tone, describedBy }: ReplyButtonsProps) {
  const styles = REPLY_TONES[tone];
  return (
    <div>
      <div role="group" aria-label="Your reply" aria-describedby={describedBy} className="grid grid-cols-3 gap-2">
        {RSVP_OPTIONS.map((option) => {
          const chosen = shown === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChoose(option.value)}
              disabled={disabled || off.includes(option.value)}
              aria-pressed={chosen}
              className={cn(
                "inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg border px-3 text-base font-semibold whitespace-nowrap transition-colors disabled:opacity-60",
                chosen ? styles.chosen : styles.open,
              )}
            >
              {chosen && <Check className="h-5 w-5 shrink-0" aria-hidden="true" />}
              {option.label}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className={cn("mt-2 text-base", styles.error)}>
          {error}
        </p>
      )}
    </div>
  );
}
