import { FAMILY_HEADING, type FamilyMemberLine } from "@/shared/familyLinks";
import { displayName } from "@/shared/names";
import { Row, RowGroup } from "@/ui/Row";

/**
 * Someone's parents and children in other households, on their directory
 * entry. A name the viewer has no entry for shows without opening anything.
 */
export function FamilySection({
  relatives,
  onOpen,
}: {
  relatives: readonly FamilyMemberLine[];
  /** What a name opens, or undefined when there is no entry to open. */
  onOpen?: (personId: string) => (() => void) | undefined;
}) {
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
