"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, Search, UserPlus } from "lucide-react";
import {
  EMPTY_WITHOUT_ACCOUNT_DRAFT,
  InviteToTwo42Checkbox,
  MemberWithoutAccountFields,
  useFocusFirstInvalid,
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/components/directory/roster/MemberWithoutAccountFields";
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
  /**
   * Offers Add someone new: add a person who does not use two42 to the group
   * and the team and put them on this date. `onAdd` resolves to messages for
   * the fields when they were not added, or null once the caller has taken over.
   */
  addNew?: {
    groupName: string;
    onAdd: (draft: WithoutAccountDraft, invite: boolean) => Promise<WithoutAccountErrors | null>;
  };
}

const NEW_ID = "assign-new";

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
  addNew,
}: AssignDialogProps) {
  const [adding, setAdding] = useState(false);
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
            {adding && addNew ? (
              <>
                For someone who does not use two42. We add them to {addNew.groupName} and {teamName}, and put
                them on this date.
              </>
            ) : (
              <>
                Choose someone on {teamName}. We send them an email about the date if they have an email
                address and serving emails on. Choosing yourself sends no email.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {adding && addNew ? (
          <AddSomeoneNewForm
            busy={busy}
            onAdd={addNew.onAdd}
            onBack={() => setAdding(false)}
          />
        ) : (
          <>
            {members.length === 0 ? (
              <p className="py-4 text-base text-muted-foreground">
                {addNew
                  ? "No one is on this team yet. Add someone new, or add people under Team members first."
                  : "No one is on this team yet. Add people under Team members first."}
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
            {addNew && (
              <Button
                size="lg"
                variant="outline"
                className="shrink-0"
                disabled={busy}
                onClick={() => setAdding(true)}
              >
                <UserPlus aria-hidden="true" />
                Add someone new
              </Button>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface AddSomeoneNewFormProps {
  busy: boolean;
  onAdd: (draft: WithoutAccountDraft, invite: boolean) => Promise<WithoutAccountErrors | null>;
  onBack: () => void;
}

function AddSomeoneNewForm({ busy, onAdd, onBack }: AddSomeoneNewFormProps) {
  const [draft, setDraft] = useState<WithoutAccountDraft>(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [invite, setInvite] = useState(true);
  const focusFirstInvalid = useFocusFirstInvalid(NEW_ID);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validateWithoutAccountDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstInvalid(found);
      return;
    }
    const refused = await onAdd(draft, invite && draft.email.trim() !== "");
    if (refused) {
      setErrors(refused);
      focusFirstInvalid(refused);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="-mx-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1">
      <MemberWithoutAccountFields
        idPrefix={NEW_ID}
        draft={draft}
        errors={errors}
        disabled={busy}
        onChange={(next, field) => {
          setDraft(next);
          setErrors((prev) => withoutFieldError(prev, field));
        }}
      />
      <InviteToTwo42Checkbox
        idPrefix={NEW_ID}
        email={draft.email}
        checked={invite}
        disabled={busy}
        onChange={setInvite}
      />
      <div className="flex shrink-0 flex-col gap-3">
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="lg" variant="outline" disabled={busy} onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back
        </Button>
      </div>
    </form>
  );
}
