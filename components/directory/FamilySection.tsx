import { FAMILY_HEADING, type FamilyMemberLine } from "@/lib/family/links";
import { displayName } from "@/lib/names";

/**
 * A person's parents and children in other households, on their entry.
 * `openerFor` answers undefined for someone with no entry to open, whose name is then plain text.
 */
export function FamilySection({
  people,
  openerFor,
}: {
  people: readonly FamilyMemberLine[];
  openerFor?: (personId: string) => (() => void) | undefined;
}) {
  if (people.length === 0) return null;
  return (
    <section aria-label={FAMILY_HEADING} className="border-t border-border pt-3">
      <h3 className="text-xl">{FAMILY_HEADING}</h3>
      <ul>
        {people.map((person) => {
          const open = openerFor?.(person.id);
          return (
            <li key={person.id} className="flex min-h-12 flex-wrap items-center gap-x-3">
              {open ? (
                <button
                  type="button"
                  onClick={open}
                  className="inline-flex min-h-12 items-center text-left text-base font-semibold text-brand-primary-text underline underline-offset-4 hover:text-foreground"
                >
                  {displayName(person)}
                </button>
              ) : (
                <span className="text-base font-semibold text-foreground">{displayName(person)}</span>
              )}
              <span className="text-base text-muted-foreground">{person.label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
