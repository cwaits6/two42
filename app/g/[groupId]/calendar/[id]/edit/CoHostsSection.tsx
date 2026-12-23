"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Circle, Plus, Search, X } from "lucide-react";
import { toast } from "sonner";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ADD_CO_HOST,
  ADD_FAILED,
  addLabel,
  byLastName,
  CO_HOSTS_HELP,
  CO_HOSTS_LABEL,
  coHostChoices,
  foundMembers,
  moreMembers,
  REMOVE_FAILED,
  removeLabel,
  SEARCH_MEMBERS,
  type CoHost,
  type HostPerson,
} from "@/lib/events/coHosts";
import { logError } from "@/lib/log";
import { fillPeople, hiddenById, inGroup } from "@/lib/people/hiddenPeople";
import { fetchHiddenPeople } from "@/lib/people/hiddenPeopleClient";
import { displayName } from "@/lib/names";
import { STORED_MEMBER_ROLES } from "@/lib/roles";
import { mintSignedUrls } from "@/lib/storage/upload";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { PersonAvatar } from "../_components/PersonAvatar";

const UNIQUE_VIOLATION = "23505";

interface CoHostsSectionProps {
  groupId: string;
  /** The event itself, or the series: never one date of it. */
  eventId: string;
  makerId: string | null;
  /** Null when they couldn't be read. */
  coHosts: CoHost[] | null;
  onChange: (change: (held: CoHost[]) => CoHost[]) => void;
  /** Whether the viewer adds and removes co-hosts; a co-host only sees them. */
  canChange: boolean;
}

/** Adds and removes save at once, apart from the form around this. */
export function CoHostsSection({ groupId, eventId, makerId, coHosts, onChange, canChange }: CoHostsSectionProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [people, setPeople] = useState<HostPerson[] | null>(null);
  const [peopleFailed, setPeopleFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  const loadPeople = async () => {
    setPeopleFailed(false);
    const [{ data, error: membersError }, hidden] = await Promise.all([
      fetchAll((from, to) =>
        supabase
          .from("group_members")
          .select("profiles!inner(id, first_name, last_name, preferred_name, suffix, avatar_url, role)")
          .eq("group_id", groupId)
          .in("profiles.role", STORED_MEMBER_ROLES)
          .order("profile_id")
          .range(from, to),
      ),
      fetchHiddenPeople(),
    ]);
    const error = membersError ?? hidden.error;
    if (error) {
      logError("Failed to load the group's members", error, { route: "/g/[groupId]/calendar/[id]/edit" });
      setPeopleFailed(true);
      return;
    }
    // The to-one embed reads as an array in the inferred type.
    const readable = ((data ?? []) as unknown as { profiles: HostPerson }[]).map((row) => row.profiles);
    const hiddenHere = inGroup(hidden.data ?? [], groupId);
    const rows = fillPeople(
      readable,
      hiddenHere.map((p) => p.id),
      hiddenById(hiddenHere),
    ).sort(byLastName);
    const signed = await mintSignedUrls(rows.map((r) => r.avatar_url));
    setPeople(rows.map((r, i) => ({ ...r, avatar_url: signed[i] })));
  };

  const toggleAdding = () => {
    setQuery("");
    setAdding(!adding);
    if (!adding && !people) void loadPeople();
  };

  /** One write at a time. The tapped row leaves the page, so focus goes back to Add co-host. */
  const write = async (save: () => Promise<boolean>, failed: string, change: (held: CoHost[]) => CoHost[]) => {
    if (busy) return false;
    setBusy(true);
    const saved = await save();
    setBusy(false);
    if (!saved) {
      toast.error(failed);
      return false;
    }
    onChange(change);
    setQuery("");
    toggle.current?.focus({ preventScroll: true });
    router.refresh();
    return true;
  };

  const add = (person: HostPerson) =>
    write(
      async () => {
        const { error } = await supabase
          .from("event_hosts")
          .insert({ event_id: eventId, group_id: groupId, profile_id: person.id });
        if (!error || error.code === UNIQUE_VIOLATION) return true;
        logError("Failed to add a co-host", error, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
        return false;
      },
      ADD_FAILED,
      (held) => [...held.filter((h) => h.id !== person.id), { id: person.id, person }],
    );

  const remove = async (id: string) => {
    const removed = await write(
      async () => {
        const { data, error } = await supabase
          .from("event_hosts")
          .delete()
          .eq("event_id", eventId)
          .eq("profile_id", id)
          .select("profile_id");
        if (!error && data.length > 0) return true;
        logError("Failed to remove a co-host", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
        return false;
      },
      REMOVE_FAILED,
      (held) => held.filter((h) => h.id !== id),
    );
    // The remove may have landed and only its answer been lost.
    if (!removed) router.refresh();
  };

  const choices =
    people && coHosts
      ? coHostChoices(people, [...(makerId ? [makerId] : []), ...coHosts.map((h) => h.id)], query)
      : null;

  return (
    <section aria-labelledby="co-hosts" className="space-y-3">
      <div>
        <h2 id="co-hosts" className="font-sans text-lg font-semibold text-foreground">
          {CO_HOSTS_LABEL}
        </h2>
        <p className="text-base text-muted-foreground">{CO_HOSTS_HELP}</p>
      </div>

      {!coHosts ? (
        <ErrorState thing="the co-hosts" className="py-6" />
      ) : (
        <>
          {coHosts.length > 0 && (
            <ul aria-labelledby="co-hosts" className="divide-y divide-border">
              {coHosts.map(({ id, person }) => (
                <li key={id} className="flex min-h-12 items-center gap-3 py-1.5">
                  <PersonAvatar id={id} person={person} photo={person?.avatar_url ?? null} />
                  <span className="min-w-0 flex-1 break-words text-base font-medium text-foreground">
                    {displayName(person)}
                  </span>
                  {canChange && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      onClick={() => remove(id)}
                      aria-label={removeLabel(person)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canChange && (
            <Button
              ref={toggle}
              type="button"
              variant="outline"
              aria-expanded={adding}
              aria-controls="add-co-host"
              onClick={toggleAdding}
            >
              <Plus aria-hidden="true" />
              {ADD_CO_HOST}
            </Button>
          )}

          {canChange && adding && (
            <div id="add-co-host" className="space-y-3 rounded-2xl border border-border p-4">
              <div className="space-y-2">
                <Label htmlFor="co-host-search" className="text-base">
                  {SEARCH_MEMBERS}
                </Label>
                <div className="relative">
                  <Search
                    className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="co-host-search"
                    type="search"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter here would save the event form around it.
                      if (e.key === "Enter") e.preventDefault();
                    }}
                    className="pl-10 text-base"
                  />
                </div>
              </div>

              <p role="status" className="text-base text-muted-foreground">
                {choices?.empty ?? (choices?.found ? foundMembers(choices.found) : "")}
              </p>
              {peopleFailed ? (
                <ErrorState thing="members" onRetry={loadPeople} className="py-6" />
              ) : !choices ? (
                <LoadingState thing="members" />
              ) : (
                <>
                  {choices.rows.length > 0 && (
                    <ul className="divide-y divide-border">
                      {choices.rows.map((person) => (
                        <li key={person.id}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => add(person)}
                            aria-label={addLabel(person)}
                            className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-1 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                          >
                            <PersonAvatar id={person.id} person={person} photo={person.avatar_url} />
                            <span className="min-w-0 flex-1 break-words text-base font-medium text-foreground">
                              {displayName(person)}
                            </span>
                            <Circle aria-hidden="true" className="h-6 w-6 shrink-0 text-muted-foreground" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {choices.more > 0 && (
                    <p className="text-base text-muted-foreground">{moreMembers(choices.more)}</p>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
