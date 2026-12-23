import { formatBirthdayShort, relLabel } from "@/components/directory/utils";
import { displayName } from "@/lib/names";

/** Someone a household lists without an account, as much as the same-person question needs. */
export interface HouseholdListing {
  id: string;
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  relationship: string;
  birth_month: number | null;
  birth_day: number | null;
  claimed_profile_id: string | null;
}

interface PlacedMember {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
}

/** The columns a HouseholdListing is read with. */
export const LISTING_COLUMNS =
  "id, first_name, last_name, preferred_name, relationship, birth_month, birth_day, claimed_profile_id";

const plain = (name: string | null) => (name ?? "").trim().toLowerCase();

/**
 * The household's listings that may be the member being put in it. None when
 * one of its listings is already theirs, so going back in asks nothing.
 */
export function matchingListings<L extends HouseholdListing>(member: PlacedMember, listings: readonly L[]): L[] {
  if (listings.some((l) => l.claimed_profile_id === member.id)) return [];
  const firstNames = [plain(member.first_name), plain(member.preferred_name)].filter(Boolean);
  return listings.filter(
    (l) =>
      !l.claimed_profile_id &&
      firstNames.includes(plain(l.first_name)) &&
      (!plain(l.last_name) || plain(l.last_name) === plain(member.last_name)),
  );
}

export function samePersonTitle(member: Pick<PlacedMember, "first_name" | "preferred_name">): string {
  return `Is this the same ${member.preferred_name?.trim() || member.first_name?.trim() || ""}?`;
}

export function samePersonBody(matches: readonly HouseholdListing[], householdName: string): string {
  return matches.length === 1
    ? `${displayName(matches[0])} is already listed in the household named ${householdName} without an account. If this is the same person, they show once, with the details on this profile. Nothing is deleted.`
    : `More than one person in the household named ${householdName} has this name and no account. If one is the same person, choose them, and they show once, with the details on this profile. Nothing is deleted.`;
}

/** One listing as a choice, told apart by relationship and birthday. */
export function listingChoice(listing: HouseholdListing): string {
  const birthday =
    listing.birth_month && listing.birth_day ? formatBirthdayShort(listing.birth_month, listing.birth_day) : null;
  return [displayName(listing), relLabel(listing.relationship), birthday].filter(Boolean).join(", ");
}

export function samePersonSaved(firstName: string): string {
  return `Profile saved. ${firstName} is listed once in the household.`;
}
