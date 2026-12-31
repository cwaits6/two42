import { Redirect, Stack, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { JoinRequest, NewPersonRequest } from "@/data/peopleBackend";
import { managesMembers } from "@/data/peopleBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { FROM_INVITE_LINK, NEW_PERSON_APPROVAL_NOTE, NEW_TO_TWO42_TAG } from "@/shared/invites";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { formatInZone } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice, type NoticeMessage } from "./Notice";
import { rosterChanged } from "./peopleChanges";
import { Tag } from "./Tag";

const ROUTE = "/g/[groupId]/settings/requests";

/** "Requested Nov 4, 2026", in the church's time zone, ending "· from an invite link" for one that came through a link. */
export function requestedOn(createdAt: string, zone: string, fromInvite = false): string {
  const day = `Requested ${formatInZone(createdAt, zone, { month: "short", day: "numeric", year: "numeric" })}`;
  return fromInvite ? `${day} · ${FROM_INVITE_LINK}` : day;
}

type Waiting = { kind: "member"; request: JoinRequest } | { kind: "new"; request: NewPersonRequest };

/** Requests to join the group, each approved or declined in place through the web's own RPC. */
export function RequestsList() {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const allowed = managesMembers(group);
  const { state, reload, refresh, refreshing, updateData } = useLoad(
    () => backend.joinRequests(viewer, group.groupId),
    [group.groupId],
    ROUTE,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  async function reviewNewPerson(request: NewPersonRequest, approve: boolean) {
    if (busyId) return;
    setBusyId(request.id);
    setNotice(null);
    let result;
    try {
      result = await backend.reviewNewPersonRequest(group.groupId, request.id, approve);
    } catch {
      result = { ok: false as const, message: failureMessage("update the request", "network"), gone: false };
    } finally {
      setBusyId(null);
    }
    if (result.ok || result.gone) {
      updateData((held) => ({ ...held, newPeople: held.newPeople.filter((r) => r.id !== request.id) }));
    }
    if (!result.ok) {
      setNotice({ ok: false, message: result.message });
      return;
    }
    setNotice({
      ok: true,
      message:
        result.outcome === "signup_sent"
          ? `Approved. ${request.name} will get an email to set up their account.`
          : result.outcome === "church_admin"
            ? `Approved. A church admin will confirm ${request.name} next.`
            : "Request declined.",
    });
  }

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
  const waiting: Waiting[] = read
    ? [
        ...read.requests.map((request): Waiting => ({ kind: "member", request })),
        ...read.newPeople.map((request): Waiting => ({ kind: "new", request })),
      ].sort((a, b) => a.request.created_at.localeCompare(b.request.created_at))
    : [];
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
        {read && read.newPeople.length > 0 ? (
          <Text variant="callout" color={colors.muted}>
            {NEW_PERSON_APPROVAL_NOTE}
          </Text>
        ) : null}
        {read && waiting.length === 0 ? <Empty message={read.emptyText} /> : null}
        {waiting.map((item) => {
          const { request } = item;
          const isNew = item.kind === "new";
          const name = item.kind === "new" ? item.request.name : displayName(item.request);
          const decide = (approve: boolean) =>
            item.kind === "new" ? void reviewNewPerson(item.request, approve) : void review(item.request, approve);
          return (
            <Card key={request.id} testID={`request-${request.id}`}>
              <View style={styles.text}>
                <Text variant="heading">{name}</Text>
                {isNew ? <Tag label={NEW_TO_TWO42_TAG} testID={`request-new-${request.id}`} /> : null}
                {request.email ? (
                  <Text variant="body" color={colors.muted} selectable>
                    {request.email}
                  </Text>
                ) : null}
                <Text variant="callout" color={colors.muted}>
                  {requestedOn(request.created_at, viewer.timeZone, isNew || (item.kind === "member" && item.request.from_invite === true))}
                </Text>
              </View>
              <AdaptiveRow style={styles.actions}>
                <Button
                  label="Approve"
                  accessibilityLabel={`Approve ${name}`}
                  busy={busyId === request.id}
                  disabled={busyId !== null}
                  onPress={() => decide(true)}
                  style={styles.action}
                  testID={`approve-${request.id}`}
                />
                <Button
                  kind="danger"
                  label="Decline"
                  accessibilityLabel={`Decline ${name}`}
                  disabled={busyId !== null}
                  onPress={() => decide(false)}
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
