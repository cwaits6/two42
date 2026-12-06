"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { NoAccountBadge } from "@/components/people/NoAccountBadge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export interface AssignableMember {
  id: string;
  name: string;
  hasLogin: boolean;
}

/** A roster longer than this gets a search field. */
const SEARCH_FROM = 8;

interface AssignDialogProps {
  /** The date as the schedule shows it, e.g. "Sun, Nov 8". */
  dateLabel: string;
  teamName: string;
  /** The team's members and nobody else: only they can be put on its dates. */
  members: AssignableMember[];
  /** Who is on the date already, when changing it. */
  currentId?: string | null;
  busy: boolean;
  onSave: (profileId: string) => void;
  onClose: () => void;
}

/**
 * Picks one of the team's members for a date. Mounted per date by the
 * caller, so the choice starts from that date's person.
 */
export function AssignDialog({
  dateLabel,
  teamName,
  members,
  currentId = null,
  busy,
  onSave,
  onClose,
}: AssignDialogProps) {
  const [picked, setPicked] = useState<string | null>(currentId);
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? members.filter((m) => m.name.toLowerCase().includes(q)) : members;
  }, [members, query]);

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-sm flex-col">
        <DialogHeader>
          <DialogTitle className="text-xl">{dateLabel}</DialogTitle>
          <DialogDescription className="text-base">
            Choose someone on {teamName}. We send them an email about the date if they have an email
            address and serving emails on. Choosing yourself sends no email.
          </DialogDescription>
        </DialogHeader>

        {members.length === 0 ? (
          <p className="py-4 text-base text-muted-foreground">
            No one is on this team yet. Add people under Team members first.
          </p>
        ) : (
          <>
            {members.length > SEARCH_FROM && (
              <div className="relative shrink-0">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search team members"
                  aria-label="Search team members"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            )}
            <div
              role="radiogroup"
              aria-label="Who's serving?"
              className="-mx-1 flex-1 divide-y divide-border overflow-y-auto px-1"
            >
              {visible.length === 0 && (
                <p className="py-4 text-center text-base text-muted-foreground">No one matches your search.</p>
              )}
              {visible.map((m) => (
                <label key={m.id} className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-base">
                  <input
                    type="radio"
                    name="assign-person"
                    value={m.id}
                    checked={picked === m.id}
                    onChange={() => setPicked(m.id)}
                    className="h-5 w-5 shrink-0 accent-brand-primary"
                  />
                  <span className="min-w-0 flex-1 font-medium">{m.name}</span>
                  {!m.hasLogin && <NoAccountBadge />}
                </label>
              ))}
            </div>
            <Button
              size="lg"
              className="shrink-0"
              disabled={busy || picked === null || picked === currentId}
              onClick={() => picked && onSave(picked)}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
