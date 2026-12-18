import { formatAnniversary } from "@/components/directory/utils";
import { formatPhone } from "@/lib/sanitize";
import type { FamilyUnit, Profile } from "@/lib/types";

const NONE = "None";

function address(family: FamilyUnit): string[] {
  const cityState = [family.city, family.state].filter(Boolean).join(", ");
  return [family.address_line1, family.address_line2, [cityState, family.postal_code].filter(Boolean).join(" ")].filter(
    (line): line is string => Boolean(line),
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-4">
      <dt className="text-base text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-base font-medium sm:col-span-2">{children}</dd>
    </div>
  );
}

/** The household's details for someone who can't change them: no fields, nothing to save. */
export function HouseholdDetails({
  family,
  phoneOwner,
  ownerIsViewer,
}: {
  family: FamilyUnit;
  /** The spouse whose mobile is the household phone, when it isn't a shared home phone. */
  phoneOwner: Pick<Profile, "first_name" | "preferred_name" | "phone_mobile"> | null;
  ownerIsViewer: boolean;
}) {
  const lines = address(family);
  const pointsAtSpouse = Boolean(family.phone_profile_id);
  const phone = formatPhone(pointsAtSpouse ? phoneOwner?.phone_mobile : family.phone_home);
  const whose = !pointsAtSpouse
    ? "Shared home phone"
    : ownerIsViewer
      ? "Your mobile"
      : `${phoneOwner?.preferred_name || phoneOwner?.first_name || "Spouse"}'s mobile`;

  return (
    <div className="space-y-4">
      <p className="text-base text-muted-foreground">
        Only the primary or spouse of your household can change these details.
      </p>
      <dl className="space-y-4">
        <Detail label="Household name">{family.family_name}</Detail>
        <Detail label="Address">
          {lines.length > 0 ? lines.map((line) => <span key={line} className="block">{line}</span>) : NONE}
        </Detail>
        <Detail label="Household phone">
          {phone ? (
            <>
              <span className="block">{phone}</span>
              <span className="block font-normal text-muted-foreground">{whose}</span>
            </>
          ) : (
            NONE
          )}
        </Detail>
        <Detail label="Anniversary">
          {family.anniversary_month && family.anniversary_day
            ? formatAnniversary(family.anniversary_month, family.anniversary_day, family.anniversary_year)
            : NONE}
        </Detail>
      </dl>
    </div>
  );
}
