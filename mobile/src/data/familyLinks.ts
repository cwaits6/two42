import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import type { FamilyCandidate, FamilyRow, VisibleFamilyLink } from "@/shared/familyLinks";
import { fetchAll } from "@/shared/fetchAll";

import { ReadError } from "./backend";
import type { FamilyBackend, FamilyWrite } from "./familyBackend";

const ROUTE = "/profile/family";

/**
 * Family links and their requests. The tables are closed to every client: each
 * call is a function that works out who is asking and answers only what that
 * person may know.
 */
export function createSupabaseFamily(client: SupabaseClient): FamilyBackend {
  async function rows<T>(name: string, args?: Record<string, string>): Promise<T[]> {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new ReadError(logError("Family read failed", error, { route: ROUTE, step: name }));
    return (data ?? []) as T[];
  }

  async function write(name: string, args: Record<string, string>): Promise<FamilyWrite> {
    const { error } = await client.rpc(name, args);
    if (!error) return { ok: true };
    logError("Family save failed", error, { route: ROUTE, step: name });
    return { ok: false, code: error.code };
  }

  /** Accept and Decline say false when the request is no longer there to answer. */
  async function answer(name: string, requestId: string): Promise<FamilyWrite> {
    const { data, error } = await client.rpc(name, { _request_id: requestId });
    if (error) {
      logError("Family answer failed", error, { route: ROUTE, step: name });
      return { ok: false, code: error.code };
    }
    return data === true ? { ok: true } : { ok: false, gone: true };
  }

  return {
    async visibleFamilyLinks() {
      const { data, error } = await fetchAll((from, to) =>
        client.rpc("visible_family_links").order("parent_id").order("child_id").range(from, to),
      );
      if (error) throw new ReadError(logError("Family read failed", error, { route: ROUTE, step: "visible_family_links" }));
      return (data ?? []) as VisibleFamilyLink[];
    },
    myFamily: () => rows<FamilyRow>("my_family"),
    searchFamily: (query) => rows<FamilyCandidate>("family_link_search", { _query: query }),
    suggestFamily: () => rows<FamilyCandidate>("family_link_suggestions"),
    askFamily: (personId, askedIs) => write("family_link_ask", { _person_id: personId, _asked_is: askedIs }),
    acceptFamily: (requestId) => answer("family_link_accept", requestId),
    declineFamily: (requestId) => answer("family_link_decline", requestId),
    cancelFamily: (requestId) => write("family_link_cancel", { _request_id: requestId }),
    removeFamily: (linkId) => write("family_link_remove", { _link_id: linkId }),
    memberFamily: (memberId) => rows<FamilyRow>("admin_person_family", { _profile_id: memberId }),
    searchMemberFamily: (memberId, query) =>
      rows<FamilyCandidate>("admin_family_link_search", { _profile_id: memberId, _query: query }),
    addMemberFamily: (memberId, personId, askedIs) =>
      write("admin_family_link_add", { _profile_id: memberId, _person_id: personId, _asked_is: askedIs }),
  };
}
