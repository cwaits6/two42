import { createClient } from "@/lib/supabase/client";
import { mintSignedUrls } from "@/lib/storage/upload";
import { fetchAll } from "@/lib/supabase/fetchAll";
import type { FamilyCandidate, FamilyRow, FamilySide, VisibleFamilyLink } from "./links";

/** The answer of a read, or `error` for the caller to log. */
export type FamilyRead<T> = { data: T; error: null } | { data: null; error: { code?: string } };

/** A write that failed carries the database's code; `gone` is a request there was nothing left of to answer. */
export type FamilyWrite = { ok: true } | { ok: false; error?: { code?: string }; gone?: boolean };

async function withPhotos<T extends { avatar_url: string | null }>(rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const signed = await mintSignedUrls(rows.map((row) => row.avatar_url));
  return rows.map((row, i) => ({ ...row, avatar_url: signed[i] }));
}

async function people<T extends { avatar_url: string | null }>(
  read: PromiseLike<{ data: unknown; error: { code?: string } | null }>,
): Promise<FamilyRead<T[]>> {
  const { data, error } = await read;
  if (error) return { data: null, error };
  return { data: await withPhotos((data ?? []) as T[]), error: null };
}

export const readMyFamily = () => people<FamilyRow>(createClient().rpc("my_family"));

export const readPersonFamily = (profileId: string) =>
  people<FamilyRow>(createClient().rpc("admin_person_family", { _profile_id: profileId }));

export const searchFamily = (query: string) =>
  people<FamilyCandidate>(createClient().rpc("family_link_search", { _query: query }));

export const searchFamilyFor = (profileId: string, query: string) =>
  people<FamilyCandidate>(createClient().rpc("admin_family_link_search", { _profile_id: profileId, _query: query }));

export const suggestFamily = () => people<FamilyCandidate>(createClient().rpc("family_link_suggestions"));

export async function readVisibleFamilyLinks(): Promise<FamilyRead<VisibleFamilyLink[]>> {
  const supabase = createClient();
  const { data, error } = await fetchAll((from, to) =>
    supabase.rpc("visible_family_links").order("parent_id").order("child_id").range(from, to),
  );
  if (error) return { data: null, error };
  return { data: (data ?? []) as VisibleFamilyLink[], error: null };
}

const written = ({ error }: { error: { code?: string } | null }): FamilyWrite =>
  error ? { ok: false, error } : { ok: true };

const answered = ({ data, error }: { data: boolean | null; error: { code?: string } | null }): FamilyWrite =>
  error ? { ok: false, error } : data ? { ok: true } : { ok: false, gone: true };

export const askFamily = async (personId: string, askedIs: FamilySide) =>
  written(await createClient().rpc("family_link_ask", { _person_id: personId, _asked_is: askedIs }));

/** For a person the setup search named; `lastName` is the one it searched for. */
export const askFamilyInSetup = async (personId: string, askedIs: FamilySide, lastName: string) =>
  written(
    await createClient().rpc("family_link_ask_in_setup", {
      _person_id: personId,
      _asked_is: askedIs,
      _last_name: lastName,
    }),
  );

export const addFamilyFor = async (profileId: string, personId: string, askedIs: FamilySide) =>
  written(
    await createClient().rpc("admin_family_link_add", {
      _profile_id: profileId,
      _person_id: personId,
      _asked_is: askedIs,
    }),
  );

export const acceptFamily = async (requestId: string) =>
  answered(await createClient().rpc("family_link_accept", { _request_id: requestId }));

export const declineFamily = async (requestId: string) =>
  answered(await createClient().rpc("family_link_decline", { _request_id: requestId }));

export const cancelFamily = async (requestId: string) =>
  written(await createClient().rpc("family_link_cancel", { _request_id: requestId }));

export const removeFamily = async (linkId: string) =>
  written(await createClient().rpc("family_link_remove", { _link_id: linkId }));
