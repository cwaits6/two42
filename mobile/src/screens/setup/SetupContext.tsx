import { randomUUID } from "expo-crypto";
import { createContext, useContext, useState, type ReactNode } from "react";

import type { HouseholdMatch } from "@/data/setupWrites";
import type { OwnProfile, Viewer } from "@/data/types";
import { profileLocks, type ProfileLocks } from "@/screens/profileForm";
import {
  pendingPerson,
  setupFields,
  setupSurname,
  type PendingPerson,
  type PersonDraft,
  type SetupFields,
  type SetupRelationship,
} from "@/screens/setupForm";
import type { DateParts } from "@/shared/birthday";
import type { ProfileRecords } from "@/shared/recordsTypes";

/** What setup starts from: the member's profile as stored, and the household it is already in. */
export type SetupStart = {
  viewer: Viewer;
  profile: OwnProfile;
  /** The sign-in address, never the one on the profile. */
  email: string;
  householdName: string | null;
  records: ProfileRecords | null;
};

export type SetupHousehold = { id: string; name: string | null; added: boolean };

/**
 * The draft every step edits. Nothing is stored until Finish setup, apart
 * from the photo and a household the member adds, so a member who leaves
 * part-way starts again from their stored profile.
 */
export type Setup = {
  viewer: Viewer;
  profile: OwnProfile;
  email: string;
  locks: ProfileLocks;
  fields: SetupFields;
  change: (fields: Partial<SetupFields>) => void;
  photo: string | null;
  setPhoto: (stored: string | null) => void;
  household: SetupHousehold | null;
  setHousehold: (household: SetupHousehold) => void;
  /** Null until the member searches under their current last name. */
  matches: HouseholdMatch[] | null;
  /** `surname` is the one the search was sent with. */
  setMatches: (surname: string, matches: HouseholdMatch[]) => void;
  people: PendingPerson[];
  addPerson: (draft: PersonDraft, relationship: SetupRelationship) => void;
  removePerson: (key: string) => void;
  /** Keys of the people a finish already stored. */
  stored: ReadonlySet<string>;
  markStored: (keys: string[]) => void;
  anniversary: DateParts;
  setAnniversary: (anniversary: DateParts) => void;
};

const SetupContext = createContext<Setup | null>(null);

export function useSetup(): Setup {
  const setup = useContext(SetupContext);
  if (!setup) throw new Error("useSetup outside setup");
  return setup;
}

export function SetupProvider({ start, children }: { start: SetupStart; children: ReactNode }) {
  const [fields, setFields] = useState<SetupFields>(() => setupFields(start.profile));
  const [photo, setPhoto] = useState<string | null>(start.profile.avatar_url);
  const [household, setHousehold] = useState<SetupHousehold | null>(
    start.profile.family_id ? { id: start.profile.family_id, name: start.householdName, added: false } : null,
  );
  const [found, setFound] = useState<{ surname: string; matches: HouseholdMatch[] } | null>(null);
  const [people, setPeople] = useState<PendingPerson[]>([]);
  const [stored, setStored] = useState<ReadonlySet<string>>(new Set());
  const [anniversary, setAnniversary] = useState<DateParts>({ month: "", day: "", year: "" });

  const value: Setup = {
    viewer: start.viewer,
    profile: start.profile,
    email: start.email,
    locks: profileLocks(start.records),
    fields,
    change: (changed) => setFields((current) => ({ ...current, ...changed })),
    photo,
    setPhoto,
    household,
    setHousehold,
    // Matches belong to the last name they were found under, so a search that
    // answers after the name changed is never offered.
    matches: found && found.surname === setupSurname(fields.last_name) ? found.matches : null,
    setMatches: (surname, matches) => setFound({ surname, matches }),
    people,
    addPerson: (draft, relationship) => {
      // Made once per listed person and sent with every save, so a repeated save can't add them twice.
      const key = randomUUID();
      setPeople((current) => [...current, pendingPerson(draft, relationship, key)]);
    },
    removePerson: (key) => setPeople((current) => current.filter((person) => person.key !== key)),
    stored,
    markStored: (keys) => setStored((current) => new Set([...current, ...keys])),
    anniversary,
    setAnniversary,
  };
  return <SetupContext.Provider value={value}>{children}</SetupContext.Provider>;
}
