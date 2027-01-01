import { randomUUID } from "expo-crypto";
import { createContext, useContext, useState, type ReactNode } from "react";

import type { HouseholdMatch, SetupFamily } from "@/data/setupWrites";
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
import { questionHouseholds, type FamilyChoices, type QuestionHousehold } from "@/shared/familyLinks";
import type { JoinRelationship } from "@/shared/household";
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

export type SetupHousehold = {
  id: string;
  name: string | null;
  added: boolean;
  /** Found and joined here, so it asks how they are related. It isn't stored until Finish setup. */
  joined: boolean;
  /** Null until chosen, and for a household they didn't join here. */
  relationship: JoinRelationship | null;
};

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
  setHousehold: (household: SetupHousehold | null) => void;
  /** A finish stored the join, or may have. The people entered belong to it, so it can't change here while this is set. */
  joinStored: boolean;
  setJoinStored: (stored: boolean) => void;
  /** Null until the member searches under their current last name. */
  matches: HouseholdMatch[] | null;
  /** `surname` is the one the search was sent with. */
  setMatches: (surname: string, matches: HouseholdMatch[]) => void;
  /** Whom the family question lists: nobody unless the member added their own household beside ones two42 found. */
  familyHouseholds: QuestionHousehold[];
  familyChoices: FamilyChoices;
  setFamilyChoices: (choices: FamilyChoices) => void;
  /** The requests Finish setup sends, one for each person chosen. */
  family: SetupFamily;
  people: PendingPerson[];
  addPerson: (draft: PersonDraft, relationship: SetupRelationship) => void;
  removePerson: (key: string) => void;
  /** Drops everyone entered, and the anniversary that goes with a spouse. */
  clearPeople: () => void;
  /** Keys of the people a finish already stored. */
  stored: ReadonlySet<string>;
  markStored: (keys: string[]) => void;
  anniversary: DateParts;
  setAnniversary: (anniversary: DateParts) => void;
};

const NO_DATE: DateParts = { month: "", day: "", year: "" };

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
    start.profile.family_id ? { id: start.profile.family_id, name: start.householdName, added: false, joined: false, relationship: null } : null,
  );
  const [joinStored, setJoinStored] = useState(false);
  const [found, setFound] = useState<{ surname: string; matches: HouseholdMatch[] } | null>(null);
  const [familyChoices, setFamilyChoices] = useState<FamilyChoices>({});
  const [people, setPeople] = useState<PendingPerson[]>([]);
  const [stored, setStored] = useState<ReadonlySet<string>>(new Set());
  const [anniversary, setAnniversary] = useState<DateParts>(NO_DATE);

  // Kept apart from `matches`, which a changed last name clears: the question stays about the people it listed.
  const asksAboutFamily = household?.added && found !== null;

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
    joinStored,
    setJoinStored,
    // Matches belong to the last name they were found under, so a search that
    // answers after the name changed is never offered.
    matches: found && found.surname === setupSurname(fields.last_name) ? found.matches : null,
    setMatches: (surname, matches) => setFound({ surname, matches }),
    familyHouseholds: asksAboutFamily ? questionHouseholds(found.matches) : [],
    familyChoices,
    setFamilyChoices,
    family: {
      lastName: found?.surname ?? "",
      asks: asksAboutFamily ? Object.entries(familyChoices).map(([personId, is]) => ({ personId, is })) : [],
    },
    people,
    addPerson: (draft, relationship) => {
      // Made once per listed person and sent with every save, so a repeated save can't add them twice.
      const key = randomUUID();
      setPeople((current) => [...current, pendingPerson(draft, relationship, key)]);
    },
    removePerson: (key) => setPeople((current) => current.filter((person) => person.key !== key)),
    clearPeople: () => {
      setPeople([]);
      setAnniversary(NO_DATE);
    },
    stored,
    markStored: (keys) => setStored((current) => new Set([...current, ...keys])),
    anniversary,
    setAnniversary,
  };
  return <SetupContext.Provider value={value}>{children}</SetupContext.Provider>;
}
