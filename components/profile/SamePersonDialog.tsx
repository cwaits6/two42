"use client";

import { useState, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  listingChoice,
  samePersonBody,
  samePersonTitle,
  type HouseholdListing,
} from "@/lib/households/samePerson";

/**
 * Asks a church admin whether the member they are putting in a household is
 * someone it already lists. Nothing is saved until they answer, and it can't
 * be closed while their answer saves.
 */
export function SamePersonDialog({
  open,
  member,
  householdName,
  matches,
  saving,
  onSame,
  onDifferent,
  onCancel,
  finalFocus,
}: {
  open: boolean;
  member: { first_name: string | null; preferred_name: string | null };
  householdName: string;
  matches: HouseholdListing[];
  saving: boolean;
  onSame: (listingId: string) => void;
  onDifferent: () => void;
  onCancel: () => void;
  finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"];
}) {
  const [picked, setPicked] = useState(matches.length === 1 ? matches[0].id : null);
  const title = samePersonTitle(member);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onCancel()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{samePersonBody(matches, householdName)}</DialogDescription>
        </DialogHeader>
        {matches.length > 1 && (
          <fieldset disabled={saving}>
            <legend className="sr-only">{title}</legend>
            {matches.map((listing) => (
              <label key={listing.id} className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-base">
                <input
                  type="radio"
                  name="same-person"
                  value={listing.id}
                  checked={picked === listing.id}
                  onChange={() => setPicked(listing.id)}
                  className="h-5 w-5 shrink-0 accent-brand-primary"
                />
                <span className="min-w-0 flex-1 font-medium">{listingChoice(listing)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" variant="outline" onClick={onDifferent} disabled={saving}>
            Different person
          </Button>
          <Button type="button" onClick={() => picked && onSame(picked)} disabled={saving || !picked}>
            Same person
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
