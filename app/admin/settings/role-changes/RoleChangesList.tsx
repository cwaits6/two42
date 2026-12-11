import Link from "next/link";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { roleChangeLine, type RoleChangeRow } from "@/lib/admin/roleChanges";
import { displayName } from "@/lib/names";
import { readList } from "@/lib/supabase/readList";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";

export const ROLE_CHANGES_PAGE = 50;
// PostgREST returns at most this many rows a read.
const MOST = 1000;

/** How many rows the address asks for: a multiple of the page size, within what one read returns. */
export function shownCount(raw: string | string[] | undefined): number {
  const asked = Number(typeof raw === "string" ? raw : NaN);
  if (!Number.isInteger(asked) || asked < ROLE_CHANGES_PAGE) return ROLE_CHANGES_PAGE;
  return Math.min(Math.ceil(asked / ROLE_CHANGES_PAGE) * ROLE_CHANGES_PAGE, MOST - ROLE_CHANGES_PAGE);
}

/**
 * The church's role changes, newest first. Read as the church admin: the
 * table's policy returns rows to church admins only and only their church's,
 * so the read needs no filter and no service client.
 */
export async function RoleChangesList({ shown }: { shown: number }) {
  const supabase = await createClient();
  // One more than shown, to know whether there is more to show.
  const rows: RoleChangeRow[] | null = readList(
    await supabase
      .from("role_changes")
      .select("id, change, permission, profile_id, actor_id, group_id, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(0, shown),
    "role changes",
  );
  if (!rows) return <ErrorState thing="the role changes" />;
  if (rows.length === 0) return <EmptyState icon={History} message="No role changes yet." />;

  const listed = rows.slice(0, shown);
  const personIds = [...new Set(listed.flatMap((row) => (row.actor_id ? [row.profile_id, row.actor_id] : [row.profile_id])))];
  const groupIds = [...new Set(listed.map((row) => row.group_id))];
  const [peopleRead, groupsRead, timeZone] = await Promise.all([
    supabase.from("profiles").select("id, first_name, last_name, preferred_name, suffix").in("id", personIds),
    supabase.from("groups").select("id, name").in("id", groupIds),
    getOrgTimeZone(),
  ]);
  const people = readList(peopleRead, "role change names");
  const groups = readList(groupsRead, "role change groups");
  if (!people || !groups) return <ErrorState thing="the role changes" />;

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
      {rows.length > shown && shown < MOST - ROLE_CHANGES_PAGE && (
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
