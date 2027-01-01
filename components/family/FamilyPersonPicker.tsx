"use client";

import { useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NO_MATCH,
  SEARCH_FAILED,
  SEARCH_MIN,
  SEARCHING,
  SUGGESTIONS_HEADING,
  type FamilyCandidate,
} from "@/lib/family/links";
import type { FamilyRead } from "@/lib/family/reads";
import { logError } from "@/lib/log";
import { displayName, initials, type NameParts } from "@/lib/names";

const SEARCH_DELAY_MS = 300;

export function FamilyAvatar({ person }: { person: NameParts & { avatar_url: string | null } }) {
  return (
    <Avatar className="h-12 w-12 shrink-0">
      {person.avatar_url && <AvatarImage src={person.avatar_url} alt="" />}
      <AvatarFallback className="bg-brand-primary text-base text-white">{initials(person)}</AvatarFallback>
    </Avatar>
  );
}

function PersonRows({
  label,
  people,
  onChoose,
}: {
  label: string;
  people: FamilyCandidate[];
  onChoose: (person: FamilyCandidate) => void;
}) {
  return (
    <ul aria-label={label} className="space-y-2">
      {people.map((person) => (
        <li key={person.id}>
          <button
            type="button"
            onClick={() => onChoose(person)}
            className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-brand-warm focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <FamilyAvatar person={person} />
            <span className="min-w-0 break-words text-base font-medium">{displayName(person)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type Results = { query: string; people: FamilyCandidate[] | null };

/** A name field with the people it finds under it, or the one chosen from them. */
export function FamilyPersonPicker({
  value,
  onChange,
  search,
  suggest,
  error,
}: {
  value: FamilyCandidate | null;
  onChange: (person: FamilyCandidate | null) => void;
  search: (query: string) => Promise<FamilyRead<FamilyCandidate[]>>;
  /** People to offer before anything is typed; left out where there are none. */
  suggest?: () => Promise<FamilyRead<FamilyCandidate[]>>;
  /** Why the chosen person can't be asked. */
  error: string | null;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const [suggested, setSuggested] = useState<FamilyCandidate[]>([]);
  const [changed, setChanged] = useState(false);
  const wanted = query.trim();
  const searching = wanted.length >= SEARCH_MIN;

  // Read once as the dialog opens. A failure shows nothing: the person can type.
  useEffect(() => {
    let current = true;
    suggest?.().then(({ data, error }) => {
      if (error) logError("Failed to load the family suggestions", error);
      if (current && data) setSuggested(data);
    });
    return () => {
      current = false;
    };
  }, [suggest]);

  useEffect(() => {
    if (!searching) return;
    let current = true;
    const timer = setTimeout(async () => {
      const { data, error } = await search(wanted);
      if (error) logError("Failed to search for family", error);
      if (current) setResults({ query: wanted, people: data });
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [searching, wanted, search]);

  if (value) {
    return (
      <div className="space-y-2">
        <p className="text-base font-medium">Person</p>
        <div className="flex min-h-14 items-center gap-3 rounded-lg border border-border bg-brand-warm px-3 py-2">
          <FamilyAvatar person={value} />
          <span className="min-w-0 flex-1 break-words text-base font-medium">{displayName(value)}</span>
          {/* Takes the focus of the row that was chosen, which is gone. */}
          <Button
            type="button"
            variant="link"
            autoFocus
            onClick={() => {
              setChanged(true);
              onChange(null);
            }}
          >
            Change
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-base text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  }

  const found = searching && results?.query === wanted ? results : null;
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="family-person" className="text-base">
          Person
        </Label>
        <Input
          id="family-person"
          type="search"
          autoComplete="off"
          autoFocus={changed}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-12 text-base"
        />
      </div>
      {!query && suggested.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">{SUGGESTIONS_HEADING}</h3>
          <PersonRows label={SUGGESTIONS_HEADING} people={suggested} onChoose={onChange} />
        </div>
      )}
      {searching && (
        <div>
          <p role="status" className="text-base text-muted-foreground empty:hidden">
            {!found ? SEARCHING : found.people?.length === 0 ? NO_MATCH : null}
          </p>
          {found && !found.people && (
            <p role="alert" className="text-base text-destructive">
              {SEARCH_FAILED}
            </p>
          )}
          {found?.people && found.people.length > 0 && (
            <PersonRows label="People found" people={found.people} onChoose={onChange} />
          )}
        </div>
      )}
    </div>
  );
}
