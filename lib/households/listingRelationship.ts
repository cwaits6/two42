/**
 * The relationship a person takes from their household's listing when an invitation puts them in it.
 * Never Primary, which gives the right to change the household and which nobody chose for them.
 */
export function listingRelationship(listing: { relationship: string } | null): string {
  return listing && listing.relationship !== "primary" ? listing.relationship : "other";
}
