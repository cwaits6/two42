import type { HiddenPerson } from "../hiddenPeople";

type Result = { data: unknown; error: unknown };

/** Someone hidden who shares group g1 with the viewer. */
export const hiddenPerson = (id: string, first: string, last: string, over: Partial<HiddenPerson> = {}): HiddenPerson => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
  avatar_url: `stored/${id}.jpg`,
  has_login: true,
  group_ids: ["g1"],
  ...over,
});

export const HIDDEN_RPC = "hidden_group_people";

/** What a stub client's `rpc("hidden_group_people")` returns: these people a page at a time, or the failed result. */
export function hiddenRpc(hidden: HiddenPerson[] | Result = []) {
  const query = {
    order: () => query,
    range: async (from: number, to: number): Promise<Result> =>
      Array.isArray(hidden) ? { data: hidden.slice(from, to + 1), error: null } : hidden,
  };
  return query;
}
