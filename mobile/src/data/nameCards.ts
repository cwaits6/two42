import type { SupabaseClient } from "@supabase/supabase-js";

import type { NameCard } from "@/shared/nameCards";

import { printRead, type PrintReadFailure } from "./printRead";

export type NameCardsRead = { ok: true; cards: NameCard[] } | PrintReadFailure;

/**
 * The web app's name cards of the checked groups, already in order and with their photos signed, so
 * the phone prints the cards the web prints.
 */
export async function nameCards(client: SupabaseClient, groupId: string, groupIds: string[]): Promise<NameCardsRead> {
  const read = await printRead(client, {
    kind: "name-cards",
    groupId,
    groupIds,
    parse: (body) => {
      const { cards } = body as { cards?: NameCard[] };
      return Array.isArray(cards) ? cards : null;
    },
    refused: { message: "Name cards refused", step: "name_cards" },
  });
  return read.ok ? { ok: true, cards: read.value } : read;
}
