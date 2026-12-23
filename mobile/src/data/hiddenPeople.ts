import type { SupabaseClient } from "@supabase/supabase-js";

import { fetchAll } from "@/shared/fetchAll";
import type { NameParts } from "@/shared/names";

import type { DirectoryPerson } from "./types";

/**
 * Someone hidden from the directory who shares a group with the viewer, from
 * hidden_group_people(): the name and photo, whether they have an account, and
 * the groups the two share. The database releases nothing else of them.
 */
export type HiddenPerson = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
  has_login: boolean;
  group_ids: string[];
};

/** A hidden person where a readable person would be, with nothing for what stays private. */
export type NamedPerson = Omit<HiddenPerson, "group_ids"> & { title: null; family_id: null };

export type HiddenById = ReadonlyMap<string, HiddenPerson>;

export const NO_HIDDEN_PEOPLE: HiddenById = new Map();

/** The hidden people in the viewer's groups, the viewer included when hidden. The caller logs an error as its own reads do. */
export function fetchHiddenPeople(client: SupabaseClient): Promise<{ data: HiddenPerson[] | null; error: unknown }> {
  return fetchAll<HiddenPerson, unknown>((from, to) => client.rpc("hidden_group_people").order("id").range(from, to));
}

export function hiddenById(people: readonly HiddenPerson[] | null): HiddenById {
  return new Map((people ?? []).map((p) => [p.id, p]));
}

/** The ones in this group with the viewer. */
export function inGroup(people: readonly HiddenPerson[] | null, groupId: string): HiddenPerson[] {
  return (people ?? []).filter((p) => p.group_ids.includes(groupId));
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
    title: null,
    family_id: null,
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

/** A hidden person as the directory lists them: every other field empty, whatever the viewer could read. */
export function hiddenDirectoryRow(p: HiddenPerson): DirectoryPerson {
  return {
    id: p.id,
    first_name: p.first_name,
    last_name: p.last_name,
    preferred_name: p.preferred_name,
    suffix: p.suffix,
    avatar_url: p.avatar_url,
    has_login: p.has_login,
    hidden: true,
    bio: null,
    gender: null,
    relationship: "primary",
    family_id: null,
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
  };
}
