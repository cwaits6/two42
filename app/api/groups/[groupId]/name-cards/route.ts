import { PRINT_FAILED, chosenGroups, onEveryRoster, refuseIfLeft } from "@/lib/directory/print/chosenGroups";
import { buildNameCards, type NameCardPerson } from "@/lib/directory/print/nameCards";
import { readGroupPeople, readListedPeople } from "@/lib/directory/groupDirectoryRead";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { mintSignedUrls } from "@/lib/storage/read";

const failed = (status: number) => new Response(PRINT_FAILED, { status });

/**
 * The name cards of everyone in the chosen groups, people hidden from the directory included, by
 * name and photo only. Every read goes through the request client. Any part that cannot be read
 * fails them all: cards with people missing would look complete.
 */
export async function GET(request: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  const chosen = await chosenGroups(request, groupId, "name-cards");
  if ("refusal" in chosen) return chosen.refusal;

  const read = await readGroupPeople({ groupIds: chosen.groups.map((g) => g.id), caller: "name-cards", columns: "name-and-photo" });
  if (!read) return failed(500);
  if (!onEveryRoster(read.rosters, chosen.viewerId)) return failed(409);

  const hidden = await readHiddenPeople();
  if (!hidden) return failed(500);

  // Someone who stopped hiding between the two reads is in neither. Whoever is still missing after
  // this one is pending, and gets no card.
  const found = new Set([...read.people, ...hidden].map((p) => p.id));
  const missing = [...new Set([...read.rosters.values()].flat())].filter((id) => !found.has(id));
  const late = await readListedPeople({ ids: missing, caller: "name-cards", columns: "name-and-photo" });
  if (!late) return failed(500);

  const left = await refuseIfLeft(chosen, "name-cards");
  if (left) return left;

  const people: NameCardPerson[] = [...read.people, ...hidden, ...late];
  const cards = buildNameCards({ groups: chosen.groups, rosters: read.rosters, people });
  // Photos leave as signed links; one that can't be signed prints as initials.
  const signed = await mintSignedUrls(cards.map((card) => card.photo));
  return Response.json(
    { cards: cards.map((card, i) => ({ ...card, photo: signed[i] })) },
    { status: 200, headers: { "Cache-Control": "private, no-store" } },
  );
}
