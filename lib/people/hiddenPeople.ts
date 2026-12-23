import type { NameParts } from "@/lib/names";
import type { DirectoryProfile } from "@/lib/types";

/**
 * Someone hidden from the directory who shares a group with the viewer, from
 * hidden_group_people(): the name and photo, whether they have an account, and
 * the groups the two share. The database releases nothing else of them.
 */
export interface HiddenPerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
  has_login: boolean;
  group_ids: string[];
}

/** A hidden person where a readable person would be, with nothing for what stays private. */
export type NamedPerson = Omit<HiddenPerson, "group_ids"> & {
  /** Someone pending is never among them. */
  role: "member";
  title: null;
  family_id: null;
  relationship: null;
};

export type HiddenById = ReadonlyMap<string, HiddenPerson>;

export const NO_HIDDEN_PEOPLE: HiddenById = new Map();

export function hiddenById(people: readonly HiddenPerson[]): HiddenById {
  return new Map(people.map((p) => [p.id, p]));
}

/** The ones in this group with the viewer. */
export function inGroup(people: readonly HiddenPerson[], groupId: string): HiddenPerson[] {
  return people.filter((p) => p.group_ids.includes(groupId));
}

export function namedPerson(p: HiddenPerson): NamedPerson {
  return {
    id: p.id,
    first_name: p.first_name,
    last_name: p.last_name,
    preferred_name: p.preferred_name,
    suffix: p.suffix,
    avatar_url: p.avatar_url,
    has_login: p.has_login,
    role: "member",
    title: null,
    family_id: null,
    relationship: null,
  };
}

/**
 * The person as read, or their name and photo when the read gave nothing
 * because they are hidden. Someone the viewer can read keeps their own row.
 */
export function fillPerson<T>(
  person: T | null | undefined,
  id: string | null | undefined,
  hidden: NamedPerson extends T ? HiddenById : never,
): T | null {
  if (person) return person;
  const found = id ? hidden.get(id) : undefined;
  return found ? (namedPerson(found) as T) : null;
}

/** Rows that embed a person as `profiles`, each with the hidden ones filled in. */
export function fillProfiles<R extends { profile_id: string; profiles: object | null }>(
  rows: readonly R[],
  hidden: NamedPerson extends NonNullable<R["profiles"]> ? HiddenById : never,
): R[] {
  return rows.map((row) =>
    row.profiles ? row : { ...row, profiles: fillPerson<object>(null, row.profile_id, hidden) },
  );
}

/** A name lookup's rows, with the hidden people among `ids` it left out. */
export function fillPeople<T extends NameParts & { id: string }>(
  rows: readonly T[],
  ids: Iterable<string>,
  hidden: NamedPerson extends T ? HiddenById : never,
): T[] {
  const read = new Set(rows.map((r) => r.id));
  const missing = [...new Set(ids)].filter((id) => !read.has(id));
  return [...rows, ...missing.flatMap((id) => fillPerson<T>(null, id, hidden) ?? [])];
}

/**
 * A hidden person as the directory lists them: every other field empty,
 * whatever the viewer could read, so church admins and the household get the
 * same row and page as the rest of the group.
 */
export function hiddenDirectoryRow(p: HiddenPerson): DirectoryProfile {
  return {
    ...namedPerson(p),
    hidden: true,
    relationship: "primary",
    bio: null,
    email: null,
    phone_mobile: null,
    phone_home: null,
    phone_work: null,
    address_line1: null,
    address_line2: null,
    city: null,
    state: null,
    postal_code: null,
    birth_month: null,
    birth_day: null,
    birth_year: null,
    occupation: null,
    employer: null,
    groups: [],
    created_at: "",
    gender: null,
  };
}
