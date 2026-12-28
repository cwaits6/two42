import type { SupabaseClient } from "@supabase/supabase-js";

import type { ContactList } from "@/shared/contactList";

import { printRead, type PrintReadFailure } from "./printRead";

export type ContactListRead = { ok: true; list: ContactList } | PrintReadFailure;

/**
 * The web app's contact list of the checked groups, made once from the directory as it is now, so
 * the phone prints the list the web prints.
 */
export async function contactList(
  client: SupabaseClient,
  groupId: string,
  groupIds: string[],
  withPhotos: boolean,
): Promise<ContactListRead> {
  const read = await printRead(client, {
    kind: "contact-list",
    groupId,
    groupIds,
    query: withPhotos ? "" : "&photos=0",
    parse: (body) => {
      const { list } = body as { list?: ContactList };
      return list && Array.isArray(list.entries) ? list : null;
    },
    refused: { message: "Contact list refused", step: "contact_list" },
  });
  return read.ok ? { ok: true, list: read.value } : read;
}
