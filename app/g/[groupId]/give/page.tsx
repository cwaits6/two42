import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { HandCoins, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { displayName, initials } from "@/lib/names";
import { fundPaused, fundThroughTag } from "@/lib/giving/funds";
import { resolveFundMethods } from "@/lib/giving/methods";
import { givingStewardsCanManage, signStewardAvatars } from "@/lib/giving/server";
import { GiveList, type FundView } from "@/components/giving/GiveList";
import { HiddenFunds, type HiddenFundRow } from "./HiddenFunds";
import { groupPath } from "@/lib/groups/active";
import { requireActiveGroup } from "@/lib/groups/server";
import { can } from "@/lib/groups/permissions";
import type { GivingFund, GivingFundMethod } from "@/lib/types";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { fillPerson, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { groupPageTitle } from "@/lib/pageTitle";
import { todayIn } from "@/lib/serving/dates";
import { readList } from "@/lib/supabase/readList";
import { getOrgTimeZone } from "@/lib/time/orgZone";

export const generateMetadata = groupPageTitle("Give");

type StewardInfo = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  avatar_url: string | null;
};

type FundWithStewards = GivingFund & {
  steward: StewardInfo | null;
  co_steward: StewardInfo | null;
};

function stewardPerson(p: StewardInfo) {
  return { name: displayName(p), initials: initials(p), avatarUrl: p.avatar_url };
}

export default async function GivePage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireActiveGroup(groupId);
  const newFundHref = groupPath(group.id, "/give/new");
  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, org_id")
    .eq("id", user.id)
    .single();
  if (!profile || profile.role === "pending") redirect("/dashboard");
  const canManageGiving = can(group, "giving");

  const today = todayIn(await getOrgTimeZone());

  const [fundRead, stewardsCanManage, hiddenPeople] = await Promise.all([
    supabase
      .from("giving_funds")
      .select(
        `*,
        steward:profiles!giving_funds_steward_id_fkey(id, first_name, last_name, preferred_name, suffix, avatar_url),
        co_steward:profiles!giving_funds_co_steward_id_fkey(id, first_name, last_name, preferred_name, suffix, avatar_url)`
      )
      .eq("group_id", group.id)
      .eq("is_active", true)
      .or(`retire_on.is.null,retire_on.gte.${today}`)
      .order("display_order")
      .order("created_at")
      .then((read) => readList<FundWithStewards>(read, "funds")),
    givingStewardsCanManage(supabase, profile.org_id),
    readHiddenPeople(),
  ]);
  const hidden = hiddenById(hiddenPeople ?? []);
  const fundRows =
    hiddenPeople &&
    (fundRead?.map((f) => ({
      ...f,
      steward: fillPerson(f.steward, f.steward_id, hidden),
      co_steward: fillPerson(f.co_steward, f.co_steward_id, hidden),
    })) ??
      null);

  // Private buckets: exchange steward avatar URLs for signed URLs
  // before they reach GiveList's renders.
  const funds = await signStewardAvatars(fundRows ?? []);
  const canCreate = canManageGiving || stewardsCanManage;

  const methods =
    funds.length > 0
      ? readList<GivingFundMethod>(
          await supabase
            .from("giving_fund_methods")
            .select("*")
            .eq("group_id", group.id)
            .in(
              "fund_id",
              funds.map((f) => f.id)
            ),
          "fund payment methods"
        )
      : [];

  const views: FundView[] = funds.flatMap((fund) => {
    if (!fund.steward || fundPaused(fund)) return [];
    const canManage =
      canManageGiving || (stewardsCanManage && fund.steward_id === user.id);
    const resolved = resolveFundMethods(
      (methods ?? []).filter((m) => m.fund_id === fund.id)
    );
    // A fund nobody can pay yet is only useful to whoever can fix it
    if (resolved.length === 0 && !canManage) return [];

    const stewards = [stewardPerson(fund.steward)];
    let stewardNames = stewards[0].name;
    if (fund.co_steward) {
      stewards.push(stewardPerson(fund.co_steward));
      const first =
        fund.steward.preferred_name?.trim() ||
        fund.steward.first_name?.trim() ||
        stewards[0].name;
      stewardNames = `${first} & ${stewards[1].name}`;
    }

    return [
      {
        id: fund.id,
        name: fund.name,
        description: fund.description,
        tag: fundThroughTag(fund.retire_on),
        stewards,
        stewardNames,
        role: fund.steward_role,
        methods: resolved,
        canManage,
      },
    ];
  });

  // Retired and paused funds never reach the list above, and this is the one way
  // back to them: every one for whoever manages giving, a recipient's own otherwise.
  const shownIds = new Set(views.map((v) => v.id));
  const [allFunds, allMethods] = canManageGiving || stewardsCanManage
    ? await Promise.all([
        supabase
          .from("giving_funds")
          .select(
            "*, steward:profiles!giving_funds_steward_id_fkey(first_name, last_name, preferred_name, suffix)"
          )
          .eq("group_id", group.id)
          .order("is_active", { ascending: false })
          .order("created_at", { ascending: false })
          .then((read) => readList<HiddenFundRow>(read, "funds")),
        supabase
          .from("giving_fund_methods")
          .select("fund_id, method")
          .eq("group_id", group.id)
          .then((read) =>
            readList<Pick<GivingFundMethod, "fund_id" | "method">>(read, "fund payment methods")
          ),
      ])
    : [[], []];
  const hiddenFunds = allFunds
    ?.filter((f) => !shownIds.has(f.id) && (canManageGiving || f.steward_id === user.id))
    .map((f) => ({ ...f, steward: fillPerson(f.steward, f.steward_id, hidden) }));

  const addFund = canCreate && (
    <Button nativeButton={false} render={<Link href={newFundHref} />}>
      <Plus aria-hidden="true" />
      Add fund
    </Button>
  );

  // The empty state carries the button; every other branch, a failed read
  // included, leaves it in the header.
  const showEmpty =
    fundRows !== null &&
    methods !== null &&
    views.length === 0 &&
    hiddenFunds?.length === 0 &&
    allMethods !== null;

  return (
    <PageContainer>
      <PageHeader title="Give" actions={!showEmpty && addFund} />

      {fundRows === null || methods === null ? (
        <ErrorState thing="funds" />
      ) : (
        <>
          {views.length > 0 ? (
            <GiveList funds={views} groupId={group.id} />
          ) : (
            showEmpty && <EmptyState icon={HandCoins} message="No funds yet." action={addFund} />
          )}
          {!hiddenFunds || allMethods === null ? (
            <ErrorState thing="hidden funds" className="mt-10" />
          ) : (
            <HiddenFunds groupId={group.id} funds={hiddenFunds} methods={allMethods} today={today} />
          )}
        </>
      )}
    </PageContainer>
  );
}
