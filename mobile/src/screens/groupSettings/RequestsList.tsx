import { Redirect, Stack, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { JoinRequest } from "@/data/peopleBackend";
import { managesMembers } from "@/data/peopleBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { formatInZone } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice, type NoticeMessage } from "./Notice";
import { rosterChanged } from "./peopleChanges";

const ROUTE = "/g/[groupId]/settings/requests";

/** "Requested Nov 4, 2026", in the church's time zone. */
export function requestedOn(createdAt: string, zone: string): string {
  return `Requested ${formatInZone(createdAt, zone, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** Requests to join the group, each approved or declined in place through the web's own RPC. */
export function RequestsList() {
  const { viewer, group } = useGroup();
  const allowed = managesMembers(group);
  const { state, reload, refresh, refreshing, updateData } = useLoad(
    () => backend.joinRequests(viewer, group.groupId),
    [group.groupId],
    ROUTE,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  async function review(request: JoinRequest, approve: boolean) {
    if (busyId) return;
    setBusyId(request.id);
    setNotice(null);
    let result;
    try {
      result = await backend.reviewJoinRequest(request.id, approve);
    } catch {
      result = { ok: false as const, message: failureMessage("update the request", "network"), gone: false };
    } finally {
      setBusyId(null);
    }
    if (result.ok || result.gone) {
      updateData((held) => ({ ...held, requests: held.requests.filter((r) => r.id !== request.id) }));
    }
    if (result.ok && approve) rosterChanged();
    setNotice(
      result.ok
        ? { ok: true, message: approve ? `${displayName(request)} joined ${group.name}.` : "Request declined." }
        : { ok: false, message: result.message },
    );
  }

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const read = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={{ title: "Requests" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          {`Requests to join ${group.name}.`}
        </Text>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the requests" /> : null}
        {state.status === "failed" ? <Failed what="the requests" reference={state.reference} onRetry={reload} /> : null}
        {read && read.requests.length === 0 ? <Empty message={read.emptyText} /> : null}
        {read?.requests.map((request) => {
          const name = displayName(request);
          return (
            <Card key={request.id} testID={`request-${request.id}`}>
              <View style={styles.text}>
                <Text variant="heading">{name}</Text>
                {request.email ? (
                  <Text variant="body" color={colors.muted} selectable>
                    {request.email}
                  </Text>
                ) : null}
                <Text variant="callout" color={colors.muted}>
                  {requestedOn(request.created_at, viewer.timeZone)}
                </Text>
              </View>
              <AdaptiveRow style={styles.actions}>
                <Button
                  label="Approve"
                  accessibilityLabel={`Approve ${name}`}
                  busy={busyId === request.id}
                  disabled={busyId !== null}
                  onPress={() => void review(request, true)}
                  style={styles.action}
                  testID={`approve-${request.id}`}
                />
                <Button
                  kind="danger"
                  label="Decline"
                  accessibilityLabel={`Decline ${name}`}
                  disabled={busyId !== null}
                  onPress={() => void review(request, false)}
                  style={styles.action}
                  testID={`decline-${request.id}`}
                />
              </AdaptiveRow>
            </Card>
          );
        })}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  text: { gap: space.xs },
  actions: { gap: space.sm, marginTop: space.md },
  action: adaptiveText,
});
