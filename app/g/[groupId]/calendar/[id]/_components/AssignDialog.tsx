"use client";

import { useEffect, useId, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { assignItem, loadAssignChoices, type ItemDate } from "@/lib/events/itemActions";
import { ITEMS_COPY, searchAssignChoices, type AssignChoice, type EventItem } from "@/lib/events/items";
import { displayName } from "@/lib/names";

interface AssignDialogProps {
  subject: ItemDate;
  item: EventItem;
  onClose: () => void;
  /** After each try; `saved` closes the form. */
  onSettled: (saved: boolean) => void;
}

/** A host puts a member of the group on an item, in that member's own name. */
export function AssignDialog({ subject, item, onClose, onSettled }: AssignDialogProps) {
  const id = useId();
  const { eventId, date } = subject;
  const [people, setPeople] = useState<AssignChoice[] | "failed" | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void loadAssignChoices({ eventId, date }, item.id).then((loaded) => {
      if (current) setPeople(loaded ?? "failed");
    });
    return () => {
      current = false;
    };
  }, [eventId, date, item.id]);

  const assign = async (person: AssignChoice) => {
    if (saving) return;
    setSaving(true);
    setFailure(null);
    const result = await assignItem(item.id, date, person.id);
    setSaving(false);
    setFailure(result.failure);
    onSettled(result.failure === null);
  };

  const found = Array.isArray(people) ? searchAssignChoices(people, query) : [];

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{ITEMS_COPY.assign}</DialogTitle>
          <DialogDescription className="break-words">{item.name}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor={`${id}-search`}>{ITEMS_COPY.search}</Label>
          <Input
            id={`${id}-search`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
        </div>

        <div role="alert">
          {people === "failed" && <p className="font-semibold text-destructive">{ITEMS_COPY.loadFailed}</p>}
          {failure && <p className="font-semibold text-destructive">{failure}</p>}
        </div>

        <div aria-live="polite" aria-busy={people === null}>
          {Array.isArray(people) && found.length === 0 && <p className="text-muted-foreground">{ITEMS_COPY.noneFound}</p>}
          {found.length > 0 && (
            <ul className="-mx-1 max-h-72 space-y-1 overflow-y-auto px-1 py-1">
              {found.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => assign(person)}
                    disabled={saving}
                    aria-describedby={person.has_login ? undefined : `${id}-${person.id}`}
                    className="flex min-h-12 w-full cursor-pointer items-center rounded-lg border border-border bg-card px-3 py-2 text-left font-medium break-words text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {displayName(person)}
                  </button>
                  {!person.has_login && (
                    <p id={`${id}-${person.id}`} className="px-3 pt-1 text-muted-foreground">
                      {ITEMS_COPY.noAccount}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
