import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { TeamRequest, TeamRequestAnswer } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { useServingChanges } from "@/member/servingChanges";
import { backend } from "@/services";
import { formatServingDate } from "@/shared/servingDates";
import { TEAM_REQUEST_COPY } from "@/shared/teamRequests";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

const ROUTE = "/g/[groupId]/group/serving/[teamId]";

/**
 * The requests that wait on a team, for the people who can answer them.
 * Approve and Decline act at once; the first answer counts.
 */
export function TeamRequests({
  teamId,
  today,
  reread = 0,
  onAnswered,
}: {
  teamId: string;
  /** Today in the church's time zone, for "Asked Sun, Nov 8". */
  today: string;
  reread?: number;
  /** Told each answer, good or bad, with the words to show. */
  onAnswered: (result: TeamRequestAnswer) => void;
}) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const { state, reload, refresh } = useLoad(
    () => backend.servingTeamRequests(viewer, group, teamId),
    [group.groupId, teamId],
    ROUTE,
  );
  const pulled = useRef(reread);
  useEffect(() => {
    if (pulled.current === reread) return;
    pulled.current = reread;
    refresh();
  });
  // Adding the person under Team members approves their request on the server.
  useServingChanges(refresh);
  const [answered, setAnswered] = useState<readonly string[]>([]);
  // One answer at a time: a second started meanwhile would re-enable the first's row.
  const [busy, setBusy] = useState(false);

  if (state.status === "loading") return null;
  if (state.status === "failed") {
    return (
      <Card accessibilityRole="alert" testID="team-requests-failed">
        <Text variant="callout" color={colors.muted}>
          {TEAM_REQUEST_COPY.notLoaded}
        </Text>
        <Button kind="secondary" label="Try again" onPress={reload} />
      </Card>
    );
  }
  const waiting = state.data.filter((request) => !answered.includes(request.id));
  if (waiting.length === 0) return null;

  async function answer(request: TeamRequest, approve: boolean) {
    setBusy(true);
    const result = await backend
      .servingAnswerRequest(request, approve)
      .catch((): TeamRequestAnswer => ({ ok: false, message: TEAM_REQUEST_COPY.answerFailed }));
    setBusy(false);
    // Someone else answered first: the row goes too.
    if (result.ok || result.gone) setAnswered((ids) => [...ids, request.id]);
    onAnswered(result);
  }

  return (
    <Card testID="team-requests">
      <Text variant="heading" accessibilityRole="header">
        {TEAM_REQUEST_COPY.heading}
      </Text>
      {waiting.map((request) => (
        <View key={request.id} style={styles.row}>
          <View style={styles.person}>
            <Avatar initials={request.initials} size={44} photo={request.avatar_url} />
            <View style={styles.text}>
              <Text variant="bodyStrong">{request.name}</Text>
              <Text variant="callout" color={colors.muted}>{`Asked ${formatServingDate(request.askedOn, today)}`}</Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Button
              label={TEAM_REQUEST_COPY.approve}
              accessibilityLabel={`${TEAM_REQUEST_COPY.approve} ${request.name}`}
              disabled={busy}
              onPress={() => void answer(request, true)}
              testID={`team-request-approve-${request.profileId}`}
            />
            <Button
              kind="secondary"
              label={TEAM_REQUEST_COPY.decline}
              accessibilityLabel={`${TEAM_REQUEST_COPY.decline} ${request.name}`}
              disabled={busy}
              onPress={() => void answer(request, false)}
              testID={`team-request-decline-${request.profileId}`}
            />
          </View>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md, paddingVertical: space.sm },
  person: { flexDirection: "row", alignItems: "center", gap: space.md },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
