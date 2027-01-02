import { useFocusEffect, useRouter, type Href } from "expo-router";
import { Icon } from "@/ui/Icon";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { managesTeams, type ServingTeamRead, type ServingWriteResult } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { backend } from "@/services";
import { ASK_TEAM } from "@/shared/emailTeam";
import { formatServingDate, openDatesAfter } from "@/shared/servingDates";
import { TEAM_NOTE_FAILED } from "@/shared/teamNote";
import { TEAM_REQUEST_COPY } from "@/shared/teamRequests";
import { useLoad } from "@/shared/useLoad";
import { curly } from "@/screens/calendar/curly";
import { colors, MIN_TARGET, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AskToJoin } from "./AskToJoin";
import { Notice } from "./Notice";
import { TeamReading } from "./TeamReading";
import { TeamRequests } from "./TeamRequests";
import { cancelPrompt, SIGN_UPS_OFF, teamPage, type ScheduleRow, type TeamPage } from "./servingTeam";
import { assignRequest, sheetOutcome, sheetRequest } from "./sheet";
import { ownDateAction } from "./signupChoices";
import { teamPageTools } from "./teamManage";
import { teamPageNotice } from "./teamNotices";
import { TeamDot } from "./TeamList";
import { TeamPeopleSection } from "./TeamPeopleSection";
import { TeamRosterSection } from "./TeamRosterSection";

const ROUTE = "/g/[groupId]/group/serving/[teamId]";

function History({ history }: { history: TeamPage["history"] }) {
  const [open, setOpen] = useState(false);
  if (history.length === 0) return null;
  return (
    <View style={styles.history}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.historyToggle}
      >
        <Icon name={open ? "chevronUp" : "chevronDown"} size={16} tintColor={colors.muted} />
        <Text variant="bodyStrong" color={colors.muted}>{`Past dates (${history.length})`}</Text>
      </Pressable>
      {open ? (
        <Card style={styles.rows}>
          {history.map((past) => (
            <AdaptiveRow key={past.date} style={styles.row}>
              <Text variant="callout" color={colors.muted} style={styles.rowLabel}>
                {past.label}
              </Text>
              <Text variant="callout" color={past.name ? colors.espresso : colors.muted}>
                {past.name ?? "No one signed up"}
              </Text>
            </AdaptiveRow>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

/** A date with its buttons beside it, or under it once they no longer fit whole. */
function DateRow({ label, children }: { label: string; children: ReactNode }) {
  const wraps = !useStacked() && styles.wraps;
  return (
    <AdaptiveRow style={[styles.row, wraps]}>
      <Text variant="bodyStrong" style={styles.dateLabel}>
        {label}
      </Text>
      <AdaptiveRow style={[styles.rowAction, wraps]}>{children}</AdaptiveRow>
    </AdaptiveRow>
  );
}

/** Who is on a date: against the right edge beside the date, on the left with everything else once stacked. */
function OnDate({ label }: { label: string }) {
  const stacked = useStacked();
  return (
    <Text variant="callout" color={colors.muted} style={[styles.other, !stacked && styles.otherBeside]}>
      {label}
    </Text>
  );
}

/**
 * One team's dates, a line per date under its month, with the viewer's own
 * actions on each. Nothing is shown as done before the web app answers: every
 * answer, good or bad, is followed by a fresh read.
 */
export function TeamSchedule({
  teamId,
  onChanged,
  reread = 0,
  onRefreshing,
  closes = false,
  onClosed,
}: {
  teamId: string;
  onChanged?: () => void;
  /** The page's pull to refresh: the schedule reads again each time this changes. */
  reread?: number;
  /** Told while that read is under way, for the page's own indicator. */
  onRefreshing?: (refreshing: boolean) => void;
  /** Opened by something that may be out of date, such as a notification: a page that is not open leaves at once. */
  closes?: boolean;
  /** Told when the page is not open to the viewer and should leave: with `closes`, or once they cancel their own request, with the words to show where they land. */
  onClosed?: (notice: ServingWriteResult | null) => void;
}) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(
    () => backend.servingTeam(viewer, group, teamId),
    [group.groupId, teamId],
    ROUTE,
  );
  const pulled = useRef(reread);
  useEffect(() => {
    if (pulled.current === reread) return;
    pulled.current = reread;
    refresh();
  });
  const tell = useRef(onRefreshing);
  useEffect(() => {
    tell.current = onRefreshing;
  });
  useEffect(() => {
    tell.current?.(refreshing);
  }, [refreshing]);
  const [notice, setNotice] = useState<ServingWriteResult | null>(null);
  const [busy, setBusy] = useState(false);

  // The request was this person's only way in when the team has since stopped taking them.
  const cancelled = useRef<ServingWriteResult | null>(null);
  const shut = state.status === "ready" && !state.data;
  const leave = useRef(onClosed);
  useEffect(() => {
    leave.current = onClosed;
  });
  useEffect(() => {
    if (shut && (closes || cancelled.current)) leave.current?.(cancelled.current);
  }, [shut, closes]);

  // Team settings and the roster are for a team lead or anyone with Manage teams; the prayer
  // team's id decides who changes its roster, and a failed read leaves that to a leader.
  const manages = managesTeams(group);
  const manage = state.status === "ready" && !!state.data && (manages || state.data.membership?.is_leader === true);
  const prayer = useLoad(
    () => (manage ? backend.servingPrayerTeam(viewer, group).catch(() => undefined) : Promise.resolve(undefined)),
    [group.groupId, teamId, manage],
    ROUTE,
  );
  // A failed read treats the team as one that gives permissions, which leaves its roster to a leader.
  const permissionTeams = useLoad(
    () => (manage ? backend.servingPermissionTeams(viewer, group).catch(() => undefined) : Promise.resolve(undefined)),
    [group.groupId, teamId, manage],
    ROUTE,
  );
  // The id of the team's chat; a failed read shows no row, as an answer of none does.
  const chat = useLoad(() => backend.teamChat(viewer, teamId).catch(() => null), [teamId], ROUTE);
  const refreshChat = chat.refresh;
  // Read for everyone who can open the team: the server answers no note to those who may not see it.
  const note = useLoad(
    () =>
      backend.servingTeamNote(viewer, group, teamId).then(
        (sent) => ({ failed: false as const, sent }),
        () => ({ failed: true as const, sent: null }),
      ),
    [group.groupId, teamId],
    ROUTE,
  );
  const refreshNote = note.refresh;
  const prayerPulled = useRef(reread);
  const refreshPrayer = prayer.refresh;
  const refreshPermissionTeams = permissionTeams.refresh;
  useEffect(() => {
    if (prayerPulled.current === reread) return;
    prayerPulled.current = reread;
    refreshPrayer();
    refreshPermissionTeams();
    refreshChat();
    refreshNote();
  });

  // The page's forms and Add person leave their answer here as they close.
  useFocusEffect(
    useCallback(() => {
      const left = teamPageNotice.take();
      if (!left) return;
      // An answer with no words is confirmed by what the page shows next.
      setNotice(left.message ? left : null);
      if (!left.ok) return;
      refresh();
      refreshChat();
      refreshNote();
    }, [refresh, refreshChat, refreshNote]),
  );

  function landed(result: ServingWriteResult) {
    setNotice(result.message ? result : null);
    refresh();
    publishServingChange();
    onChanged?.();
  }
  const onAnswer = useRef(landed);
  useEffect(() => {
    onAnswer.current = landed;
  });

  // The sheet leaves its answer for the team that opened it, whose page takes it once. The page
  // may have been unmounted while the sheet saved, so an answer already waiting is taken on mount.
  useEffect(() => {
    const take = () => {
      const outcome = sheetOutcome.get();
      if (outcome?.teamId !== teamId) return;
      sheetOutcome.set(null);
      onAnswer.current(outcome.result);
      // Who's serving? can put the viewer on the team, and so in its chat.
      refreshChat();
    };
    const unsubscribe = sheetOutcome.subscribe(take);
    take();
    return unsubscribe;
  }, [teamId, refreshChat]);

  async function run(write: Promise<ServingWriteResult>) {
    setBusy(true);
    const result = await write;
    setBusy(false);
    onAnswer.current(result);
  }

  if (state.status === "loading") return <Loading label="Loading the schedule" />;
  if (state.status === "failed") return <Failed what="the schedule" reference={state.reference} onRetry={reload} />;
  if (!state.data) return closes && onClosed ? null : <Empty message="This team isn’t open to you." />;

  const read: ServingTeamRead = state.data;
  const page = teamPage(read, viewer.userId, manages);
  // The dates, the note sent with them and the past dates, for the people who see them while sign-ups are on.
  const showDates = page.signUpsOn && page.showDates;
  const sheet = `/g/${group.groupId}/group/serving/sign-up` as Href;
  const prayerTeamId = prayer.state.status === "ready" ? prayer.state.data : undefined;
  const permissionTeamIds = permissionTeams.state.status === "ready" ? permissionTeams.state.data : undefined;
  const rosterRead = prayer.state.status === "ready" && permissionTeams.state.status === "ready";
  const tools = teamPageTools({
    isLeader: group.isLeader,
    managesTeams: manages,
    isTeamLead: read.membership?.is_leader === true,
    prayerTeamId,
    permissionTeamIds,
    teamId,
    signUpsOn: page.signUpsOn,
  });
  const taken = new Set(read.signups.map((s) => s.service_date));
  const openDates = read.dates.filter((d) => !taken.has(d));
  const teamSettings = () =>
    router.push({ pathname: `/g/${group.groupId}/group/serving/team-settings`, params: { teamId } } as Href);
  const emailTeam = () => router.push({ pathname: `/g/${group.groupId}/group/serving/email`, params: { teamId } } as Href);
  const chatId = chat.state.status === "ready" ? chat.state.data : null;
  const teamNote = note.state.status === "ready" ? note.state.data : null;
  const common = { teamId, today: read.today, userId: viewer.userId };

  async function ask() {
    cancelled.current = null;
    await run(backend.servingAskToJoin(teamId).catch(() => ({ ok: false, message: TEAM_REQUEST_COPY.askFailed })));
  }

  async function cancelRequest() {
    const askedAt = read.access.request_asked_at;
    if (!askedAt) return;
    setBusy(true);
    const result = await backend.servingCancelRequest(teamId, askedAt).catch(() => ({ ok: false, message: TEAM_REQUEST_COPY.cancelFailed }));
    setBusy(false);
    cancelled.current = result.ok ? result : null;
    onAnswer.current(result);
  }

  function signUp(row: ScheduleRow) {
    const taken = new Set(read.signups.map((s) => s.service_date));
    const extraDates = openDatesAfter(row.date, read.dates, (d) => !taken.has(d), read.settings?.extra_weeks ?? 0);
    if (!read.spouse && extraDates.length === 0) {
      void run(
        backend.servingSignUp({ teamId, date: row.date, attendeeIds: [viewer.userId], extraDates: [], today: read.today }),
      );
      return;
    }
    sheetRequest.set({ kind: "signUp", date: row.date, spouse: read.spouse, extraDates, ...common });
    router.push(sheet);
  }

  function change(row: ScheduleRow) {
    if (!row.entry || !read.spouse) return;
    sheetRequest.set({
      kind: "change",
      signupId: row.entry.id,
      date: row.date,
      spouse: read.spouse,
      attendeeIds: row.entry.attendeeIds,
      ...common,
    });
    router.push(sheet);
  }

  function assign(row: ScheduleRow) {
    assignRequest.set({
      teamId,
      teamName: page.name,
      date: row.date,
      today: read.today,
      signupId: row.entry?.id,
      currentIds: row.entry?.attendeeIds ?? [],
    });
    router.push(`/g/${group.groupId}/group/serving/assign` as Href);
  }

  function cancel(row: ScheduleRow) {
    const entry = row.entry;
    if (!entry) return;
    const prompt = cancelPrompt(row);
    Alert.alert(prompt.title, prompt.message, [
      { text: "Keep serving", style: "cancel" },
      { text: prompt.confirm, style: "destructive", onPress: () => void run(backend.servingCancel(entry.id)) },
    ]);
  }

  const canAssign = tools.canAssign && rosterRead;
  // The date's place in the list, which the simulator flow can name on any day it runs.
  const assignId = (row: ScheduleRow) => `assign-date-${read.dates.indexOf(row.date)}`;

  /** Change on a date a leader filled. The viewer's own date can have a Change of its own beside it. */
  function reassign(row: ScheduleRow) {
    if (!canAssign || !row.entry?.assigned) return null;
    return (
      <Button
        kind="secondary"
        label={row.mine && read.spouse ? "Change person" : "Change"}
        accessibilityLabel={`Change who is serving on ${row.label}`}
        disabled={busy}
        onPress={() => assign(row)}
        testID={assignId(row)}
      />
    );
  }

  function action(row: ScheduleRow) {
    if (!row.entry) {
      const own = page.canSignUp ? (
        <Button
          kind="secondary"
          label="Sign up"
          accessibilityLabel={`Sign up for ${row.label}`}
          disabled={busy}
          onPress={() => signUp(row)}
        />
      ) : (
        <Text variant="callout" color={colors.muted}>
          Open
        </Text>
      );
      return (
        <>
          {own}
          {canAssign ? (
            <Button
              kind="secondary"
              label="Add someone"
              accessibilityLabel={`Add someone to ${row.label}`}
              disabled={busy}
              onPress={() => assign(row)}
              testID={assignId(row)}
            />
          ) : null}
        </>
      );
    }
    if (row.mine) {
      return (
        <>
          <View style={styles.mine}>
            <Icon name="checkCircleFilled" size={20} tintColor={colors.success} />
            <Text variant="bodyStrong">{row.entry.ownLabel}</Text>
          </View>
          {ownDateAction(row.entry, viewer.userId, !!read.spouse) === "change" ? (
            <Button
              kind="secondary"
              label="Change"
              accessibilityLabel={`Change ${row.label}`}
              disabled={busy}
              onPress={() => change(row)}
            />
          ) : (
            <Button
              kind="secondary"
              label="Cancel"
              accessibilityLabel={`Cancel serving for ${row.label}`}
              disabled={busy}
              onPress={() => cancel(row)}
            />
          )}
          {reassign(row)}
        </>
      );
    }
    return (
      <>
        <OnDate label={row.entry.label} />
        {reassign(row)}
        {page.canManage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${row.entry.label} from ${row.label}`}
            disabled={busy}
            onPress={() => cancel(row)}
            style={({ pressed }) => [styles.remove, pressed && { opacity: 0.7 }]}
          >
            <Icon name="close" size={16} tintColor={colors.muted} />
          </Pressable>
        ) : null}
      </>
    );
  }

  return (
    <>
      <View style={styles.title}>
        <TeamDot color={page.color} />
        <Text variant="title" style={styles.titleText}>
          {page.name}
        </Text>
      </View>
      {page.subtitle ? (
        <Text variant="callout" color={colors.muted}>
          {page.subtitle}
        </Text>
      ) : null}
      {chatId ? (
        <RowGroup>
          <Row
            icon="message"
            label="Team chat"
            // The Messages list goes beneath the chat, so Back from it lands there.
            onPress={() => router.push(`/g/${group.groupId}/messages/${chatId}` as Href, { withAnchor: true })}
            testID="team-chat"
          />
        </RowGroup>
      ) : null}
      {page.signUpsOn && page.canManage ? (
        <View style={styles.tools}>
          <AdaptiveRow style={styles.toolButtons}>
            <Button
              kind="secondary"
              label={ASK_TEAM}
              disabled={openDates.length === 0}
              accessibilityHint={openDates.length === 0 ? "Every date is covered." : undefined}
              onPress={emailTeam}
              testID="serving-email-team"
            />
            <Button kind="secondary" label="Team settings" onPress={teamSettings} testID="serving-team-settings" />
          </AdaptiveRow>
          {openDates.length === 0 ? (
            <Text variant="callout" color={colors.muted}>
              Every date is covered.
            </Text>
          ) : null}
        </View>
      ) : null}
      <Notice result={notice} />
      {page.canAnswer ? <TeamRequests teamId={teamId} today={read.today} reread={reread} onAnswered={landed} /> : null}
      {page.request ? (
        <AskToJoin waiting={page.request === "sent"} busy={busy} onAsk={() => void ask()} onCancel={() => void cancelRequest()} />
      ) : null}
      {!page.signUpsOn && page.canManage ? (
        <Empty message={SIGN_UPS_OFF} action={{ label: "Team settings", onPress: teamSettings }} />
      ) : null}
      {showDates && teamNote?.failed ? (
        <Card accessibilityRole="alert" testID="team-note-failed">
          <Text variant="callout" color={colors.muted}>
            {curly(TEAM_NOTE_FAILED)}
          </Text>
          <Button kind="secondary" label="Try again" onPress={note.reload} />
        </Card>
      ) : null}
      {showDates && teamNote?.sent ? (
        <Card testID="team-note">
          <Text variant="heading">{teamNote.sent.heading}</Text>
          <Text variant="callout" color={colors.muted}>{`Sent ${formatServingDate(teamNote.sent.sentOn, read.today)}`}</Text>
          <Text variant="body">{teamNote.sent.note}</Text>
        </Card>
      ) : null}
      {showDates && page.months.length === 0 ? <Empty message="No dates to sign up for." /> : null}
      {showDates
        ? page.months.map((month) => (
            <View key={month.title} style={styles.month} accessibilityLabel={month.title}>
              <Text variant="eyebrow" color={colors.marigoldText} style={styles.monthTitle}>
                {month.title.toUpperCase()}
              </Text>
              <Card style={styles.rows}>
                {month.rows.map((row) => (
                  <DateRow key={row.date} label={row.label}>
                    {action(row)}
                  </DateRow>
                ))}
              </Card>
            </View>
          ))
        : null}
      <TeamReading teamId={teamId} canEdit={page.canManage} reread={reread} onChanged={refresh} />
      {page.canManage && rosterRead && tools.noRosterLine ? (
        <Text variant="callout" color={colors.muted}>
          {tools.noRosterLine}
        </Text>
      ) : null}
      {page.canManage && rosterRead && tools.canManageRoster ? (
        <TeamRosterSection
          teamId={teamId}
          teamName={page.name}
          access="non-leads"
          isPrayerTeam={prayerTeamId === undefined ? undefined : prayerTeamId === teamId}
          carriesPermissions={permissionTeamIds?.includes(teamId)}
          askSpouse
          reread={reread}
        />
      ) : null}
      {!page.canManage || (rosterRead && !tools.canManageRoster) ? (
        <TeamPeopleSection teamId={teamId} reread={reread} />
      ) : null}
      {showDates ? <History history={page.history} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: "row", alignItems: "center", gap: space.md },
  titleText: { flexShrink: 1 },
  month: { gap: space.sm },
  monthTitle: { paddingHorizontal: space.xs },
  rows: { padding: 0, gap: 0, overflow: "hidden" },
  row: {
    minHeight: MIN_TARGET + 20,
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  rowLabel: adaptiveText,
  // Moves what doesn't fit to its own line: squeezed in one, a date or a button's label breaks mid-word.
  wraps: { flexWrap: "wrap", justifyContent: "flex-end" },
  dateLabel: { flexGrow: 1 },
  rowAction: { flexShrink: 1, columnGap: space.md, rowGap: space.sm },
  mine: { flexDirection: "row", alignItems: "center", gap: space.xs },
  other: { flexShrink: 1 },
  otherBeside: { textAlign: "right" },
  remove: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  history: { gap: space.md },
  tools: { gap: space.sm },
  toolButtons: { flexWrap: "wrap", gap: space.md },
  historyToggle: { minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: space.sm },
});
