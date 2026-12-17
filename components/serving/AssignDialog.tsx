"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, Search, UserPlus, Users } from "lucide-react";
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
import { Segmented } from "@/components/ui/segmented";
import { matchingName, samePeople, type AssignableMember } from "@/lib/serving/assignable";

export type { AssignableMember };

/** A list longer than this gets a search field. */
const SEARCH_FROM = 8;

type Who = "both" | "one" | "spouse";

interface AssignDialogProps {
  /** The date as the schedule shows it, e.g. "Sun, Nov 8". */
  dateLabel: string;
  teamName: string;
  /** The team's members: the people listed to start with. */
  members: AssignableMember[];
  /**
   * The group's members who are not on the team, for someone who may change
   * the team's roster. Listed only on request or when a search finds them;
   * choosing one adds them to the team as well.
   */
  others?: AssignableMember[];
  groupName?: string;
  /** Who is on the date already, when changing it. */
  currentIds?: string[];
  busy: boolean;
  /** `joinTeam` is the one person chosen when they are not on the team yet. */
  onSave: (profileIds: string[], joinTeam?: AssignableMember) => void;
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

/** The date's people as the dialog's two choices: the person picked, and how much of their couple. */
function startingChoice(members: AssignableMember[], currentIds: string[]): { picked: string | null; who: Who } {
  const first = members.find((m) => m.id === currentIds[0]);
  if (currentIds.length === 2 && first?.spouse?.id === currentIds[1]) return { picked: first.id, who: "both" };
  return { picked: currentIds.length === 1 ? currentIds[0] : null, who: "one" };
}

function matches(people: AssignableMember[], query: string): AssignableMember[] {
  const q = query.trim().toLowerCase();
  return q ? people.filter((m) => m.name.toLowerCase().includes(q)) : people;
}

/**
 * Picks who serves on a date: one of the team's members, a couple on the
 * team, or someone else in the group. Mounted per date by the caller, so the
 * choice starts from that date's people.
 */
export function AssignDialog({
  dateLabel,
  teamName,
  members,
  others = [],
  groupName = "the group",
  currentIds = [],
  busy,
  onSave,
  onClose,
  addNew,
}: AssignDialogProps) {
  const [adding, setAdding] = useState(false);
  const [choice, setChoice] = useState(() => startingChoice(members, currentIds));
  const [showOthers, setShowOthers] = useState(false);
  const [query, setQuery] = useState("");
  const visible = useMemo(() => matches(members, query), [members, query]);
  const searching = query.trim() !== "";
  const visibleOthers = useMemo(
    () => (showOthers || searching ? matches(others, query) : []),
    [others, query, showOthers, searching],
  );

  const { picked, who } = choice;
  const member = members.find((m) => m.id === picked);
  const other = member ? undefined : others.find((m) => m.id === picked);
  const spouse = member?.spouse;
  const chosenIds = !picked
    ? []
    : spouse && who === "both"
      ? [picked, spouse.id]
      : spouse && who === "spouse"
        ? [spouse.id]
        : [picked];

  const pick = (id: string) => {
    const next = members.find((m) => m.id === id);
    // Keeps a chosen person from the group in view once the search is cleared.
    if (!next) setShowOthers(true);
    setChoice({ picked: id, who: next?.spouse ? "both" : "one" });
  };

  const choosePerson = (person: AssignableMember) => {
    setQuery("");
    pick(person.id);
    setAdding(false);
  };

  const row = (m: AssignableMember) => (
    <label key={m.id} className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-base">
      <input
        type="radio"
        name="assign-person"
        value={m.id}
        checked={picked === m.id}
        onChange={() => pick(m.id)}
        className="h-5 w-5 shrink-0 accent-brand-primary"
      />
      <span className="min-w-0 flex-1 font-medium">{m.name}</span>
      {!m.hasLogin && <NoAccountBadge />}
    </label>
  );

  const anyone = members.length > 0 || others.length > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-sm flex-col overflow-y-auto">
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-xl">{dateLabel}</DialogTitle>
          <DialogDescription className="text-base">
            {adding && addNew ? (
              <>
                For someone who does not use two42. We add them to {addNew.groupName} and {teamName}, and put
                them on this date.
              </>
            ) : (
              <>Choose someone on {teamName}. We email them about the date. Choosing yourself sends no email.</>
            )}
          </DialogDescription>
        </DialogHeader>

        {adding && addNew ? (
          <AddSomeoneNewForm
            busy={busy}
            groupName={addNew.groupName}
            people={[...members, ...others]}
            onAdd={addNew.onAdd}
            onUse={choosePerson}
            onBack={() => setAdding(false)}
          />
        ) : (
          <>
            {members.length === 0 && (
              <p className="shrink-0 text-base text-muted-foreground">
                {addNew
                  ? "No one is on this team yet. Add someone new, or add people under Team members first."
                  : "No one is on this team yet. Add people under Team members first."}
              </p>
            )}
            {members.length + others.length > SEARCH_FROM && (
              <div className="relative shrink-0">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder={others.length > 0 ? "Search people" : "Search team members"}
                  aria-label={others.length > 0 ? "Search people" : "Search team members"}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            )}
            {anyone && (
              // The floor of three rows keeps the list on screen when the window is too short for
              // everything; the dialog itself scrolls then.
              <div data-slot="assign-people" className="-mx-1 min-h-36 flex-1 overflow-y-auto px-1">
                {searching && visible.length === 0 && visibleOthers.length === 0 && (
                  <p className="py-4 text-center text-base text-muted-foreground">No one matches your search.</p>
                )}
                <div role="radiogroup" aria-label="Who's serving?">
                  <div className="divide-y divide-border">{visible.map(row)}</div>
                  {visibleOthers.length > 0 && (
                    <>
                      <p className="mt-3 border-b border-border pb-1 text-sm font-semibold text-muted-foreground">
                        Not on {teamName} yet
                      </p>
                      <div className="divide-y divide-border">{visibleOthers.map(row)}</div>
                    </>
                  )}
                </div>
                {others.length > 0 && !showOthers && !searching && (
                  <Button
                    variant="ghost"
                    className="mt-2 min-h-12 w-full justify-start px-0"
                    disabled={busy}
                    onClick={() => setShowOthers(true)}
                  >
                    <Users aria-hidden="true" />
                    Choose from {groupName}
                  </Button>
                )}
              </div>
            )}
            <div className="flex shrink-0 flex-col gap-3">
              {spouse && (
                <div className="space-y-2">
                  <p className="text-base font-semibold">Both or one of them?</p>
                  <Segmented
                    label="Both or one of them?"
                    options={[
                      { value: "both", label: spouse.coupleName },
                      { value: "one", label: `Just ${member.firstName}` },
                      { value: "spouse", label: `Just ${spouse.firstName}` },
                    ]}
                    value={who}
                    onChange={(next: Who) => setChoice({ picked, who: next })}
                    className="w-full *:flex-1"
                  />
                </div>
              )}
              {other && (
                <p className="text-base text-muted-foreground">
                  We add them to {teamName} and put them on this date.
                </p>
              )}
              {anyone && (
                <Button
                  size="lg"
                  disabled={busy || chosenIds.length === 0 || samePeople(chosenIds, currentIds)}
                  onClick={() => onSave(chosenIds, other)}
                >
                  {busy ? "Saving…" : "Save"}
                </Button>
              )}
              {addNew && (
                <Button size="lg" variant="outline" disabled={busy} onClick={() => setAdding(true)}>
                  <UserPlus aria-hidden="true" />
                  Add someone new
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface AddSomeoneNewFormProps {
  busy: boolean;
  groupName: string;
  /** Everyone in the group the viewer could choose instead of adding a second time. */
  people: AssignableMember[];
  onUse: (person: AssignableMember) => void;
  onAdd: (draft: WithoutAccountDraft, invite: boolean) => Promise<WithoutAccountErrors | null>;
  onBack: () => void;
}

function AddSomeoneNewForm({ busy, groupName, people, onUse, onAdd, onBack }: AddSomeoneNewFormProps) {
  const [draft, setDraft] = useState<WithoutAccountDraft>(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [invite, setInvite] = useState(true);
  const focusFirstInvalid = useFocusFirstInvalid(NEW_ID);
  const already = matchingName(people, draft.firstName, draft.lastName);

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
      {already.length > 0 && (
        <div role="status" className="space-y-3 rounded-xl border border-border bg-card p-3">
          {already.map((person) => (
            <div key={person.id} className="space-y-2">
              <p className="text-base">
                {person.name} is already in {groupName}.
              </p>
              <Button type="button" variant="outline" disabled={busy} onClick={() => onUse(person)}>
                Use {person.name} instead
              </Button>
            </div>
          ))}
        </div>
      )}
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
