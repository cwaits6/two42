"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setBlocked } from "@/components/moderation/blocks";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { BlockedPerson } from "@/lib/moderation/blockedPeople";
import { displayName, hasName } from "@/lib/names";
import { BLOCK_EXCEPTIONS } from "@/lib/reports/copy";

const UNSEEN = "A member";

/** The people the viewer blocked, each with Unblock. `people` is null when they couldn't be read. */
export function BlockedPeopleCard({ people }: { people: BlockedPerson[] | null }) {
  const router = useRouter();
  const [unblocked, setUnblocked] = useState<ReadonlySet<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  // A refreshed list is the server's word, so someone blocked again elsewhere shows.
  const [listed, setListed] = useState(people);
  if (listed !== people) {
    setListed(people);
    setUnblocked(new Set());
  }
  const shown = people?.filter((p) => !unblocked.has(p.id)) ?? null;

  async function unblock(person: BlockedPerson, name: string) {
    setBusyId(person.id);
    const ok = await setBlocked(person.id, false);
    setBusyId(null);
    if (!ok) return;
    setUnblocked((ids) => new Set(ids).add(person.id));
    toast.success(`Unblocked ${name}.`);
    router.refresh();
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <h2 className="mb-2 text-2xl">Blocked people</h2>
        <p className="mb-5 text-base text-muted-foreground">
          Their prayer requests and comments are hidden from you. {BLOCK_EXCEPTIONS} They aren’t told.
        </p>
        {shown === null ? (
          <p className="text-base text-muted-foreground">Couldn’t load the people you blocked.</p>
        ) : shown.length === 0 ? (
          <p className="text-base text-muted-foreground">You haven’t blocked anyone.</p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Blocked people">
            {shown.map((person) => {
              const name = person.person && hasName(person.person) ? displayName(person.person) : UNSEEN;
              return (
                <li key={person.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="text-lg text-foreground">{name}</span>
                  <Button variant="outline" disabled={busyId !== null} onClick={() => unblock(person, name)}>
                    Unblock
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
