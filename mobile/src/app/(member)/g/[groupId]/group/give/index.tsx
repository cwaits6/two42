import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Platform } from "react-native";

import type { GiveFund } from "@/data/giving";
import { useGroup } from "@/member/GroupContext";
import { useFundWrites } from "@/screens/give/fundSession";
import { HiddenFunds } from "@/screens/give/HiddenFunds";
import { GiveFundCard } from "@/screens/GiveFundCard";
import { Notice } from "@/screens/supperClub/Notice";
import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

/** One fund open at a time, the first to begin with, so paying is two taps from the Group tab. */
function FundList({ funds, onEdit }: { funds: GiveFund[]; onEdit: (id: string) => void }) {
  const [openId, setOpenId] = useState<string | null>(funds[0]?.id ?? null);
  return funds.map((fund) => (
    <GiveFundCard
      key={fund.id}
      fund={fund}
      open={fund.id === openId}
      onToggle={() => setOpenId(fund.id === openId ? null : fund.id)}
      onEdit={fund.canManage ? () => onEdit(fund.id) : undefined}
    />
  ));
}

export default function Give() {
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, refresh, refreshing, reload, reread } = useKeptLoad(
    "give",
    () => backend.give(viewer, group),
    [group.groupId],
    "/g/[groupId]/group/give",
  );
  const notice = useFundWrites(group.groupId, reread);
  const form = `/g/${group.groupId}/group/give/fund`;
  const addFund = () => router.push(form as Href);
  const editFund = (id: string) => router.push({ pathname: form, params: { id } } as Href);
  const read = state.status === "ready" ? state.data : null;
  // The empty state waits for the hidden funds, which may be all the group has.
  const empty = read && read.funds.length === 0 && read.hidden?.length === 0;

  return (
    <>
      <Stack.Screen options={{ title: "Give" }} />
      {read?.canAdd ? (
        Platform.OS === "android" ? (
          <AddFab label="Add fund" onPress={addFund} />
        ) : (
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add fund" onPress={addFund} />
          </Stack.Toolbar>
        )
      ) : null}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading funds" /> : null}
        {state.status === "failed" ? <Failed what="funds" reference={state.reference} onRetry={reload} /> : null}
        {empty ? <Empty message="No funds yet." action={read.canAdd ? { label: "Add fund", onPress: addFund } : undefined} /> : null}
        {read && read.funds.length > 0 ? <FundList funds={read.funds} onEdit={editFund} /> : null}
        {read && read.hidden === null ? <Failed what="hidden funds" reference={read.hiddenReference ?? ""} onRetry={refresh} /> : null}
        {read?.hidden ? <HiddenFunds funds={read.hidden} today={read.today} onOpen={(fund) => editFund(fund.id)} /> : null}
      </Screen>
    </>
  );
}
