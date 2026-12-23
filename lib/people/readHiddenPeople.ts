import { cache } from "react";
import type { PostgrestError } from "@supabase/supabase-js";
import { logError } from "@/lib/log";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";

/**
 * The hidden people the signed-in person shares a group with, read once per
 * request; null when they couldn't be read. Browser components read them
 * through hiddenPeopleClient.ts.
 */
export const readHiddenPeople = cache(async (): Promise<HiddenPerson[] | null> => {
  const supabase = await createClient();
  const { data, error } = await fetchAll<HiddenPerson, PostgrestError>((from, to) =>
    supabase.rpc("hidden_group_people").order("id").range(from, to),
  );
  if (error) {
    logError("Failed to read the hidden people in the viewer's groups", error);
    return null;
  }
  return data;
});
