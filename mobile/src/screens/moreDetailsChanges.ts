import type { OwnProfile, ProfileUpdate } from "@/data/types";
import type { MoreDetailsColumns } from "@/shared/moreDetailsForm";

/** The added details that differ from what is stored. */
export function changedDetails(columns: MoreDetailsColumns, stored: OwnProfile): ProfileUpdate {
  return Object.fromEntries(
    (Object.entries(columns) as [keyof MoreDetailsColumns, unknown][]).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(stored[key] ?? null),
    ),
  ) as ProfileUpdate;
}
