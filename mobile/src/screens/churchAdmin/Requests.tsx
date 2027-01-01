import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { ChurchRequests } from "@/data/churchAdminBackend";
import type { ReviewResult } from "@/data/peopleBackend";
import { useViewer } from "@/member/MemberContext";
import { familyChanged } from "@/screens/family/familyChanges";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { NETWORK_ERROR } from "@/shared/errorCopy";
import {
  ACCEPT_FAILED,
  answerName,
  DECLINE_FAILED,
  declineForBody,
  declineTitle,
  REQUEST_ACCEPTED,
  REQUEST_DECLINED,
  requestLine,
  REQUESTS_HEADING,
  REQUESTS_HELP,
} from "@/shared/familyLinks";
import { displayName } from "@/shared/names";
import { requestsWaiting, totalWaiting } from "@/shared/requestsWaiting";
import { useLoad } from "@/shared/useLoad";
import { formatInZone } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";

const ROUTE = "/profile/admin/requests";

const day = (createdAt: string, zone: string) => formatInZone(createdAt, zone, { month: "short", day: "numeric", year: "numeric" });

type Row = {
  id: string;
  title: string;
  subtitle: string | null;
  quote: string | null;
  meta: string;
  /** What approving is called here, and each button's own name when the title doesn't make one. */
  approve?: { label: string; name: string; declineName: string };
};

/** One request waiting, with Approve, or what it is called here, and Decline side by side until the text is too large for both. */
function RequestCard({
  row,
  busy,
  disabled,
  onApprove,
  onDecline,
}: {
  row: Row;
  busy: boolean;
  disabled: boolean;
  onApprove: () => void;
  onDecline: () => void;
}) {
  return (
    <Card testID={`request-${row.id}`}>
      <View style={styles.text}>
        <Text variant="heading">{row.title}</Text>
        {row.subtitle ? (
          <Text variant="body" color={colors.muted} selectable>
            {row.subtitle}
          </Text>
        ) : null}
        {row.quote ? <Text variant="body">{`“${row.quote}”`}</Text> : null}
        <Text variant="callout" color={colors.muted}>
          {row.meta}
        </Text>
      </View>
      <AdaptiveRow style={styles.actions}>
        <Button
          label={row.approve?.label ?? "Approve"}
          accessibilityLabel={row.approve?.name ?? `Approve ${row.title}`}
          busy={busy}
          disabled={disabled}
          onPress={onApprove}
          style={adaptiveText}
          testID={`approve-${row.id}`}
        />
        <Button
          kind="danger"
          label="Decline"
          accessibilityLabel={row.approve?.declineName ?? `Decline ${row.title}`}
          disabled={disabled}
          onPress={onDecline}
          style={adaptiveText}
          testID={`decline-${row.id}`}
        />
      </AdaptiveRow>
    </Card>
  );
}

function Kind({ title, about, children }: { title: string; about: string; children: React.ReactNode }) {
  return (
    <View style={styles.kind}>
      <View style={styles.text}>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="callout" color={colors.muted}>
          {about}
        </Text>
      </View>
      {children}
    </View>
  );
}

function confirmDecline(title: string, message: string, decline: () => void) {
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: "Decline request", style: "destructive", onPress: decline },
  ]);
}

function Board() {
  const viewer = useViewer();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.churchRequests(viewer), [viewer.userId], ROUTE);
  // What was decided here since the read; kept apart from it so a pull still shows anything new.
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  async function decide(id: string, write: () => Promise<ReviewResult>, success: string) {
    if (busyId) return;
    setBusyId(id);
    setNotice(null);
    let result: ReviewResult;
    try {
      result = await write();
    } catch {
      result = { ok: false, message: NETWORK_ERROR, gone: false };
    } finally {
      setBusyId(null);
    }
    if (result.ok || result.gone) {
      setDecided((ids) => new Set(ids).add(id));
      // Reads the count again, which the menu and To do show too.
      refresh();
    } else if (result.changed) {
      refresh();
    }
    setNotice(result.ok ? { ok: true, message: success } : { ok: false, message: result.message });
  }

  /** Answers for the member without an account. One already answered leaves the list, as anything decided elsewhere does. */
  const answerFamily = (id: string, accept: boolean) =>
    decide(
      id,
      async () => {
        const result = await (accept ? backend.acceptFamily(id) : backend.declineFamily(id));
        familyChanged();
        return result.ok ? result : { ok: false, message: accept ? ACCEPT_FAILED : DECLINE_FAILED, gone: result.gone === true };
      },
      accept ? REQUEST_ACCEPTED : REQUEST_DECLINED,
    );

  const read: ChurchRequests | null = state.status === "ready" ? state.data : null;
  const undecided = <T extends { id: string }>(rows: T[] | null | undefined) => (rows ? rows.filter((r) => !decided.has(r.id)) : null);
  const access = undecided(read?.access);
  const group = undecided(read?.group);
  const join = undecided(read?.join);
  const family = undecided(read?.family);
  const listed = totalWaiting({ access: access?.length ?? null, group: group?.length ?? null, join: join?.length ?? null, family: family?.length ?? null });
  const readCount = read
    ? totalWaiting({
        access: read.access?.length ?? null,
        group: read.group?.length ?? null,
        join: read.join?.length ?? null,
        family: read.family?.length ?? null,
      })
    : null;
  // A decided row leaves the count while the read still holds it; once read again, the count has dropped it too.
  const total = read && readCount !== null && listed !== null && read.waiting !== null ? read.waiting - (readCount - listed) : null;

  const kinds = [
    { key: "access", count: access?.length ?? null },
    { key: "group", count: group?.length ?? null },
    { key: "join", count: join?.length ?? null },
    { key: "family", count: family?.length ?? null },
  ];
  const shown = kinds.filter((k) => k.count !== 0);
  const busy = (id: string) => busyId === id;
  const joinGroups = join ? [...new Map(join.map((r) => [r.group.id, r.group])).values()] : [];

  return (
    <>
      <Stack.Screen options={{ title: "Requests" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the requests" /> : null}
        {state.status === "failed" ? <Failed what="the requests" reference={state.reference} onRetry={reload} /> : null}
        {read && listed === 0 ? <Empty message={requestsWaiting(0)} /> : null}
        {read && listed !== 0 ? (
          <>
            {total !== null && total > 0 ? (
              <Text variant="bodyStrong" color={colors.muted} accessibilityRole="text">
                {requestsWaiting(total)}
              </Text>
            ) : null}
            {access?.length !== 0 ? (
              <Kind title="Access requests" about="People asking to join the church.">
                {access === null ? (
                  <Failed what="the access requests" reference={read.failed.access ?? ""} onRetry={reload} />
                ) : (
                  access.map((r) => (
                    <RequestCard
                      key={r.id}
                      row={{ id: r.id, title: r.name, subtitle: r.email, quote: r.message, meta: `Requested ${day(r.created_at, viewer.timeZone)}` }}
                      busy={busy(r.id)}
                      disabled={busyId !== null}
                      onApprove={() => void decide(r.id, () => backend.approveAccessRequest(r), "Request approved.")}
                      onDecline={() =>
                        confirmDecline(
                          `Decline ${r.name}'s request?`,
                          r.group_id
                            ? "They won't get an invite, and their email address can't sign up through an invite link afterwards."
                            : "They won't get an invite. They can ask again later.",
                          () => void decide(r.id, () => backend.declineAccessRequest(viewer, r.id), "Request declined."),
                        )
                      }
                    />
                  ))
                )}
              </Kind>
            ) : null}
            {group?.length !== 0 ? (
              <Kind title="Group requests" about="Members asking to start a group.">
                {group === null ? (
                  <Failed what="the group requests" reference={read.failed.group ?? ""} onRetry={reload} />
                ) : (
                  group.map((r) => (
                    <RequestCard
                      key={r.id}
                      row={{
                        id: r.id,
                        title: r.name,
                        subtitle: `Requested by ${displayName(r.requester)}`,
                        quote: null,
                        meta: [r.description, day(r.created_at, viewer.timeZone)].filter(Boolean).join(" · "),
                      }}
                      busy={busy(r.id)}
                      disabled={busyId !== null}
                      onApprove={() =>
                        void decide(r.id, () => backend.approveGroupRequest(r.id), `Group added. ${displayName(r.requester)} leads it.`)
                      }
                      onDecline={() => void decide(r.id, () => backend.declineGroupRequest(viewer, r.id), "Request declined.")}
                    />
                  ))
                )}
              </Kind>
            ) : null}
            {join?.length !== 0 ? (
              <Kind title="Join requests" about="People asking to join a group.">
                {join === null ? (
                  <Failed what="the join requests" reference={read.failed.join ?? ""} onRetry={reload} />
                ) : (
                  joinGroups.map((g) => (
                    <View key={g.id} style={styles.kind}>
                      <Text variant="heading" accessibilityRole="header">
                        {g.name}
                      </Text>
                      {join
                        .filter((r) => r.group.id === g.id)
                        .map((r) => {
                          const name = displayName(r);
                          return (
                            <RequestCard
                              key={r.id}
                              row={{ id: r.id, title: name, subtitle: r.email, quote: null, meta: `Requested ${day(r.created_at, viewer.timeZone)}` }}
                              busy={busy(r.id)}
                              disabled={busyId !== null}
                              onApprove={() => void decide(r.id, () => backend.reviewJoinRequest(r.id, true), `${name} joined ${g.name}.`)}
                              onDecline={() =>
                                confirmDecline(`Decline ${name}'s request to join ${g.name}?`, "They can ask again later.", () =>
                                  void decide(r.id, () => backend.reviewJoinRequest(r.id, false), "Request declined."),
                                )
                              }
                            />
                          );
                        })}
                    </View>
                  ))
                )}
              </Kind>
            ) : null}
            {family?.length !== 0 ? (
              <Kind title={REQUESTS_HEADING} about={REQUESTS_HELP}>
                {family === null ? (
                  <Failed what="the family requests" reference={read.failed.family ?? ""} onRetry={reload} />
                ) : (
                  family.map((r) => (
                    <RequestCard
                      key={r.id}
                      row={{
                        id: r.id,
                        title: requestLine(r),
                        subtitle: null,
                        quote: null,
                        meta: `Requested ${day(r.created_at, viewer.timeZone)}`,
                        approve: { label: "Accept", name: answerName("Accept", r.asker), declineName: answerName("Decline", r.asker) },
                      }}
                      busy={busy(r.id)}
                      disabled={busyId !== null}
                      onApprove={() => void answerFamily(r.id, true)}
                      onDecline={() => confirmDecline(declineTitle(r.asker), declineForBody(r.asker, r.asked), () => void answerFamily(r.id, false))}
                    />
                  ))
                )}
              </Kind>
            ) : null}
            {shown.length < kinds.length && shown.every((k) => k.count === null) ? (
              <Text variant="body" color={colors.muted}>
                No other requests waiting.
              </Text>
            ) : null}
          </>
        ) : null}
      </Screen>
    </>
  );
}

/** Every request waiting on a church admin, each approved or declined in place as on the web. */
export function Requests() {
  return (
    <AdminOnly>
      <Board />
    </AdminOnly>
  );
}

const styles = StyleSheet.create({
  text: { gap: space.xs },
  kind: { gap: space.md },
  actions: { gap: space.sm, marginTop: space.md },
});
