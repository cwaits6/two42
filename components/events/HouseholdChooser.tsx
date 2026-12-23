import { Check } from "lucide-react";
import { householdOrder, type HouseholdPerson } from "@/lib/events/householdReply";
import { displayName } from "@/lib/names";
import { cn } from "@/lib/utils";

export const CHOOSE_WHO = "Choose who this reply is for.";

interface HouseholdChooserProps {
  people: readonly HouseholdPerson[];
  userId: string;
  chosenIds: readonly string[];
  onToggle: (personId: string) => void;
  disabled: boolean;
}

/** Who a reply on the event's page is for, on its Clay card. */
export function HouseholdChooser({ people, userId, chosenIds, onToggle, disabled }: HouseholdChooserProps) {
  return (
    <fieldset className="mb-4">
      <legend className="mb-2 text-base font-semibold text-white">Who is this reply for?</legend>
      <div className="space-y-2">
        {householdOrder(people, userId).map((person) => {
          const chosen = chosenIds.includes(person.id);
          return (
            <button
              key={person.id}
              type="button"
              role="checkbox"
              aria-checked={chosen}
              disabled={disabled}
              onClick={() => onToggle(person.id)}
              className={cn(
                "flex min-h-12 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-base text-white transition-colors hover:bg-primary-foreground/15 disabled:opacity-60",
                chosen ? "border-white font-semibold" : "border-white/60",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-md border",
                  chosen ? "border-brand-accent bg-brand-accent text-accent-foreground" : "border-white",
                )}
              >
                {chosen && <Check className="size-4" />}
              </span>
              <span className="min-w-0 break-words">{person.id === userId ? "You" : displayName(person)}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
