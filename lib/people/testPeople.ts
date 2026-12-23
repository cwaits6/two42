import type { HiddenPerson } from "@/lib/people/hiddenPeople";

/** A row of hidden_group_people() for unit tests. */
export function hiddenPerson(id: string, over: Partial<HiddenPerson> = {}): HiddenPerson {
  return {
    id,
    first_name: "Hana",
    last_name: "Hidden",
    preferred_name: null,
    suffix: null,
    avatar_url: null,
    has_login: true,
    group_ids: ["g1"],
    ...over,
  };
}
