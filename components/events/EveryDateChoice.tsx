import { useId, type ReactNode } from "react";
import { Check } from "lucide-react";
import { CHOOSE_WHO } from "@/components/events/HouseholdChooser";
import { REPLY_TONES, type ReplyTone } from "@/components/events/ReplyButtons";
import {
  EVERY_DATE_LABEL,
  EVERY_DATE_LABELS,
  EVERY_DATE_SELECTED,
  everyDateSummary,
  type EveryDateStatus,
} from "@/lib/events/everyDate";
import type { HeldStatuses, HouseholdPerson } from "@/lib/events/householdReply";
import { cn } from "@/lib/utils";

const STATUSES: readonly EveryDateStatus[] = ["yes", "no"];

interface EveryDateChoiceProps {
  shown: EveryDateStatus | null;
  onChoose: (status: EveryDateStatus) => void;
  disabled: boolean;
  /** Nobody is chosen in the household chooser. */
  nobody?: boolean;
  /** Shown here unless the fields show it. */
  error: string | null;
  /** The household's answers for every date, for the summary. */
  statuses: HeldStatuses;
  people: readonly HouseholdPerson[];
  userId: string;
  refusedLines: readonly string[];
  tone: ReplyTone;
  /** The fields that open under Going to every date. */
  children?: ReactNode;
}

/** Going, or Can't go, to every date of a repeating event, and who in the household has said so. */
export function EveryDateChoice({
  shown,
  onChoose,
  disabled,
  nobody = false,
  error,
  statuses,
  people,
  userId,
  refusedLines,
  tone,
  children,
}: EveryDateChoiceProps) {
  const id = useId();
  const styles = REPLY_TONES[tone];
  const text = tone === "primary" ? "text-white" : "text-foreground";
  return (
    <div data-testid="every-date" className={cn("text-base", text)}>
      <p id={`${id}-label`} className="mb-2 font-semibold">
        {EVERY_DATE_LABEL}
      </p>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={nobody ? `${id}-hint` : undefined}
        className={cn("grid gap-2", tone !== "primary" && "sm:grid-cols-2")}
      >
        {STATUSES.map((status) => {
          const chosen = shown === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => onChoose(status)}
              disabled={disabled || nobody}
              aria-pressed={chosen}
              aria-describedby={chosen ? `${id}-selected` : undefined}
              className={cn(
                "inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-base font-semibold transition-colors disabled:opacity-60",
                chosen ? styles.chosen : styles.open,
              )}
            >
              {chosen && <Check className="h-5 w-5 shrink-0" aria-hidden="true" />}
              {EVERY_DATE_LABELS[status]}
            </button>
          );
        })}
      </div>
      <span id={`${id}-selected`} hidden>
        {EVERY_DATE_SELECTED}
      </span>
      {nobody && (
        <p id={`${id}-hint`} className="mt-2 font-semibold">
          {CHOOSE_WHO}
        </p>
      )}
      {error && (
        <p role="alert" className={cn("mt-2", styles.error)}>
          {error}
        </p>
      )}
      {children}
      {/* Always present, so a change after a save is announced. */}
      <div aria-live="polite" data-testid="every-date-summary">
        {refusedLines.map((line) => (
          <p key={line} className="mt-3 break-words font-semibold">
            {line}
          </p>
        ))}
        {everyDateSummary(statuses, userId, people).map((line) => (
          <p key={line} className="mt-3 break-words">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
