import Link from "next/link";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { roleChangeLine, type RoleChangeRow } from "@/lib/admin/roleChanges";
import { displayName } from "@/lib/names";
import { PAGE_SIZE } from "@/lib/supabase/fetchAll";
import { readList } from "@/lib/supabase/readList";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";

export const ROLE_CHANGES_PAGE = 50;
// Ids in one `in` filter: they travel in the address, which has a length limit.
const IDS_PER_READ = 200;

/** How many rows the address asks for: a multiple of the page size. */
export function shownCount(raw: string | string[] | undefined): number {
  const asked = Number(typeof raw === "string" ? raw : NaN);
  if (!Number.isSafeInteger(asked) || asked < ROLE_CHANGES_PAGE) return ROLE_CHANGES_PAGE;
  return Math.ceil(asked / ROLE_CHANGES_PAGE) * ROLE_CHANGES_PAGE;
}

function inBatches<T>(items: T[]): T[][] {
  const batches: T[][] = [];
  for (let from = 0; from < items.length; from += IDS_PER_READ) batches.push(items.slice(from, from + IDS_PER_READ));
  return batches;
}

/** The filter for the rows that sort after `row` in the list's order. */
function olderThan(row: Pick<RoleChangeRow, "id" | "created_at">): string {
  return `created_at.lt."${row.created_at}",and(created_at.eq."${row.created_at}",id.lt.${row.id})`;
}

/**
 * The church's role changes, newest first. Read as the church admin: the
 * table's policy returns rows to church admins only and only their church's,
 * so the read needs no filter and no service client.
 */
export async function RoleChangesList({ shown }: { shown: number }) {
  const supabase = await createClient();
  // One more than shown, to know whether there is more to show. A read
  // returns at most PAGE_SIZE rows, so a longer list is read in windows; a
  // window that comes back short is the end of the list. Each window starts
  // after the last row read, not at an offset, which a change recorded
  // between two reads would shift.
  const rows: RoleChangeRow[] = [];
  for (let full = true; full && rows.length <= shown; ) {
    const want = Math.min(PAGE_SIZE, shown + 1 - rows.length);
    const last = rows.at(-1);
    const all = supabase
      .from("role_changes")
      .select("id, change, permission, profile_id, team_name, actor_id, group_id, created_at");
    const batch: RoleChangeRow[] | null = readList(
      await (last ? all.or(olderThan(last)) : all)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(want),
      "role changes",
    );
    if (!batch) return <ErrorState thing="the role changes" />;
    full = batch.length === want;
    rows.push(...batch);
  }
  if (rows.length === 0) return <EmptyState icon={History} message="No role changes yet." />;

  const listed = rows.slice(0, shown);
  const personIds = [...new Set(listed.flatMap((row) => [row.profile_id, row.actor_id].filter((id) => id !== null)))];
  const groupIds = [...new Set(listed.map((row) => row.group_id))];
  const [peopleReads, groupsReads, timeZone] = await Promise.all([
    Promise.all(
      inBatches(personIds).map((ids) =>
        supabase.from("profiles").select("id, first_name, last_name, preferred_name, suffix").in("id", ids),
      ),
    ),
    Promise.all(inBatches(groupIds).map((ids) => supabase.from("groups").select("id, name").in("id", ids))),
    getOrgTimeZone(),
  ]);
  const peopleBatches = peopleReads.map((read) => readList(read, "role change names"));
  const groupsBatches = groupsReads.map((read) => readList(read, "role change groups"));
  if (peopleBatches.includes(null) || groupsBatches.includes(null)) return <ErrorState thing="the role changes" />;
  const people = peopleBatches.flatMap((batch) => batch ?? []);
  const groups = groupsBatches.flatMap((batch) => batch ?? []);

  const personNames = new Map(people.map((person) => [person.id, displayName(person)]));
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));

  return (
    <>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {listed.map((row) => {
          const line = roleChangeLine(row, personNames, groupNames, timeZone);
          return (
            <li key={line.id} className="px-5 py-4">
              <p className="text-lg text-foreground">{line.text}</p>
              <p className="mt-1 text-base text-muted-foreground">{line.detail}</p>
            </li>
          );
        })}
      </ul>
      {rows.length > shown && (
        <Button
          size="lg"
          variant="outline"
          className="mt-6 w-full text-lg sm:w-auto"
          nativeButton={false}
          render={<Link href={`/admin/settings/role-changes?shown=${shown + ROLE_CHANGES_PAGE}`} scroll={false} />}
        >
          Show more
        </Button>
      )}
    </>
  );
}
