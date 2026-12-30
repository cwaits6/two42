import { FAMILY_HEADING, type FamilyMemberLine } from "@/shared/familyLinks";
import { displayName } from "@/shared/names";
import { Row, RowGroup } from "@/ui/Row";
import { Failed } from "@/ui/States";

/** The family links couldn't be read, which must not look like an entry with none. */
export type FamilyFailure = { reference: string; onRetry: () => void };

/**
 * Someone's parents and children in other households, on their directory
 * entry. A name the viewer has no entry for shows without opening anything.
 */
export function FamilySection({
  relatives,
  failed,
  onOpen,
}: {
  relatives: readonly FamilyMemberLine[];
  failed?: FamilyFailure | null;
  /** What a name opens, or undefined when there is no entry to open. */
  onOpen?: (personId: string) => (() => void) | undefined;
}) {
  if (failed) return <Failed what="the family links" {...failed} />;
  if (relatives.length === 0) return null;
  return (
    <RowGroup title={FAMILY_HEADING}>
      {relatives.map((person) => (
        <Row
          key={person.id}
          label={displayName(person)}
          detail={person.label}
          onPress={onOpen?.(person.id)}
          testID={`family-${person.id}`}
        />
      ))}
    </RowGroup>
  );
}
