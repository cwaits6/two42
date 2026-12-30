import { Suspense } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { LoadingState } from "@/components/states/LoadingState";
import { getWaitingRequestCount } from "@/lib/admin/requestCounts";
import type { FamilySide, WaitingFamilyRequest } from "@/lib/family/links";
import { getPendingJoinRequests } from "@/lib/groups/pendingJoinRequests";
import { PENDING_GROUP_REQUEST_SELECT, toPendingGroupRequest } from "@/lib/groups/requests";
import { pageTitle } from "@/lib/pageTitle";
import type { Database } from "@/lib/supabase/database.types";
import { readList } from "@/lib/supabase/readList";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { RequestsBoard } from "./RequestsBoard";

type FamilyRequestRow = Database["public"]["Functions"]["admin_family_requests_waiting"]["Returns"][number];

export const generateMetadata = () => pageTitle("Requests");

// The layout has already turned away anyone who isn't a church admin, and the
// admin arm of each SELECT policy returns the whole church's requests.
async function Requests() {
  const supabase = await createClient();
  const [accessRead, groupRead, groupsRead, familyRead, waiting, timeZone] = await Promise.all([
    supabase
      .from("access_requests")
      .select("id, name, email, message, created_at, group_id")
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
    supabase
      .from("group_requests")
      .select(PENDING_GROUP_REQUEST_SELECT)
      .eq("status", "pending")
      .order("created_at", { ascending: true }),
    supabase.from("groups").select("id, name").order("name", { ascending: true }),
    supabase.rpc("admin_family_requests_waiting"),
    getWaitingRequestCount(),
    getOrgTimeZone(),
  ]);
  // Without the groups there is nothing to read, and an empty queue would misreport the failure.
  const groups = readList(groupsRead, "groups for the join requests");

  // A request made through an invite link names the group the link admits into.
  const access = readList(accessRead, "access requests")?.map((request) => ({
    ...request,
    groupName: groups?.find((g) => g.id === request.group_id)?.name ?? null,
  }));

  const family = readList<FamilyRequestRow>(familyRead, "family requests")?.map(
    (r): WaitingFamilyRequest => ({
      id: r.id,
      created_at: r.created_at,
      asked_is: r.asked_is as FamilySide,
      asker: {
        first_name: r.asker_first_name,
        last_name: r.asker_last_name,
        preferred_name: r.asker_preferred_name,
        suffix: r.asker_suffix,
      },
      asked: {
        first_name: r.asked_first_name,
        last_name: r.asked_last_name,
        preferred_name: r.asked_preferred_name,
        suffix: r.asked_suffix,
      },
    }),
  );

  return (
    <RequestsBoard
      access={access ?? null}
      group={readList(groupRead, "group requests")?.map(toPendingGroupRequest) ?? null}
      join={groups ? await getPendingJoinRequests(groups) : null}
      family={family ?? null}
      waiting={waiting}
      timeZone={timeZone}
    />
  );
}

export default function RequestsPage() {
  return (
    <PageContainer>
      <PageHeader title="Requests" />
      <Suspense fallback={<LoadingState thing="requests" />}>
        <Requests />
      </Suspense>
    </PageContainer>
  );
}
