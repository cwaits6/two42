import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/client";

/** readHiddenPeople() for the browser; the caller logs an error as its own reads do. */
export function fetchHiddenPeople() {
  const supabase = createClient();
  return fetchAll<HiddenPerson, { code?: string; message: string }>((from, to) =>
    supabase.rpc("hidden_group_people").order("id").range(from, to),
  );
}
