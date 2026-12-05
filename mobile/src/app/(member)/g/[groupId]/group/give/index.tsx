import { Stack } from "expo-router";
import { useState } from "react";

import type { GiveFund } from "@/data/giving";
import { useGroup } from "@/member/GroupContext";
import { GiveFundCard } from "@/screens/GiveFundCard";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

/** One fund open at a time, the first to begin with, so paying is two taps from the Group tab. */
function FundList({ funds }: { funds: GiveFund[] }) {
  const [openId, setOpenId] = useState<string | null>(funds[0]?.id ?? null);
  return funds.map((fund) => (
    <GiveFundCard
      key={fund.id}
      fund={fund}
      open={fund.id === openId}
      onToggle={() => setOpenId(fund.id === openId ? null : fund.id)}
    />
  ));
}

export default function Give() {
  const { viewer, group } = useGroup();
  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.give(viewer, group),
    [group.groupId],
    "/g/[groupId]/group/give",
  );

  return (
    <>
      <Stack.Screen options={{ title: "Give" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading label="Loading funds" /> : null}
        {state.status === "failed" ? <Failed what="funds" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && state.data.funds.length === 0 ? <Empty message="No funds yet." /> : null}
        {state.status === "ready" && state.data.funds.length > 0 ? <FundList funds={state.data.funds} /> : null}
        {state.status === "ready" && state.data.canAdd ? (
          <RowGroup>
            <Row
              icon="gearshape"
              label="Manage funds"
              detail="On the web"
              onPress={() => openWeb(`/g/${group.groupId}/give`)}
              testID="give-manage"
            />
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
