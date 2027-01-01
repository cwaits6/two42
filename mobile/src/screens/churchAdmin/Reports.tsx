import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type {
  ChurchReports,
  DeletedContentReport,
  OpenContentReport,
  OpenReport,
  RemovedReport,
  ReportDeleted,
  ReportRef,
} from "@/data/churchReports";
import { useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { deleteLabel } from "@/shared/reportCopy";
import {
  ALREADY_CLOSED,
  ALREADY_DELETED,
  confirmCopy,
  DELETE_ACTION,
  DELETE_MESSAGE_LABEL,
  DELETED_TOAST,
  DISMISSED_TOAST,
  MESSAGE_CONFIRM,
  MESSAGE_DELETED_TOAST,
  NO_OPEN_REPORTS,
  removedSubtitle,
  REPORTS_SUBTITLE,
} from "@/shared/reportListCopy";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { ContentReportCard, DeletedContentCard, MessageReportCard, RemovedMessageCard } from "./ReportCards";

const ROUTE = "/profile/admin/reports";

type OpenItem = { type: "message"; at: string; report: OpenReport } | { type: "content"; at: string; report: OpenContentReport };
type RemovedItem = { type: "message"; at: string; report: RemovedReport } | { type: "content"; at: string; report: DeletedContentReport };

const newestFirst = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at);

const openItems = ({ reports, content }: ChurchReports): OpenItem[] =>
  [
    ...reports.map((report) => ({ type: "message" as const, at: report.created_at, report })),
    ...content.map((report) => ({ type: "content" as const, at: report.created_at, report })),
  ].sort(newestFirst);

const removedItems = ({ removed, deletedContent }: ChurchReports): RemovedItem[] =>
  [
    ...removed.map((report) => ({ type: "message" as const, at: report.resolved_at, report })),
    ...deletedContent.map((report) => ({ type: "content" as const, at: report.resolved_at, report })),
  ].sort(newestFirst);

type Outcome = Extract<ReportDeleted, { ok: true }>["outcome"];

const outcomeMessage = (ref: ReportRef, outcome: Outcome) => {
  if (outcome === "closed") return ALREADY_CLOSED;
  if (outcome === "gone") return ALREADY_DELETED;
  return ref.kind === "message" ? MESSAGE_DELETED_TOAST : DELETED_TOAST[ref.kind];
};

function Page() {
  const viewer = useViewer();
  const colors = useColors();
  // Held by this page alone, so nothing of a report stays once it closes.
  const { state, reload, refresh, refreshing } = useLoad(() => backend.churchReports(), [viewer.userId], ROUTE);
  const [notice, setNotice] = useState<(NoticeMessage & { report: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const data = state.status === "ready" ? state.data : null;
  const latest = useRef(data);
  useEffect(() => {
    latest.current = data;
  });
  // Each report acted on, hidden for good or only from the list it was in. "Already closed" is also the
  // answer for a message that went with its event, whose report stays open, so there the next read decides.
  const [closed, setClosed] = useState<ReadonlyMap<string, "for good" | ChurchReports | null>>(new Map());

  function finish(id: string, message: string, outcome?: Outcome) {
    const from = outcome === "closed" ? latest.current : "for good";
    setClosed((ids) => new Map(ids).set(id, from));
    setNotice({ ok: true, message, report: id });
    // Other reports on the same thing close with it; the read drops them.
    refresh();
  }

  async function dismiss(ref: ReportRef) {
    setBusy(true);
    setNotice(null);
    const result = await backend
      .dismissChurchReport(ref)
      .catch(() => ({ ok: false as const, message: failureMessage("dismiss the report", "network") }));
    setBusy(false);
    if (result.ok) finish(ref.id, DISMISSED_TOAST);
    // The notice is at the top of the page, which a long list can have scrolled away.
    else Alert.alert(result.message);
  }

  async function remove(ref: ReportRef) {
    setBusy(true);
    setNotice(null);
    const action = ref.kind === "message" ? "delete the message" : DELETE_ACTION[ref.kind];
    const result = await backend
      .deleteReported(ref)
      .catch((): ReportDeleted => ({ ok: false, message: failureMessage(action, "network") }));
    setBusy(false);
    if (result.ok) finish(ref.id, outcomeMessage(ref, result.outcome), result.outcome);
    else Alert.alert(result.message);
  }

  function confirm(ref: ReportRef, { title, description }: { title: string; description: string }, label: string) {
    Alert.alert(title, description, [
      { text: "Cancel", style: "cancel" },
      { text: label, style: "destructive", onPress: () => void remove(ref) },
    ]);
  }

  const open = data
    ? openItems(data).filter((item) => {
        const from = closed.get(item.report.id);
        return from !== "for good" && from !== data;
      })
    : [];
  const stillOpen = open.some((item) => item.report.id === notice?.report);
  const removed = data ? removedItems(data) : [];

  return (
    <>
      <Stack.Screen options={{ title: "Reports" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          {REPORTS_SUBTITLE}
        </Text>
        <Notice notice={stillOpen ? null : notice} />
        {state.status === "loading" ? <Loading label="Loading reports" /> : null}
        {state.status === "failed" ? <Failed what="reports" reference={state.reference} onRetry={reload} /> : null}
        {data && open.length === 0 ? <Empty message={NO_OPEN_REPORTS} /> : null}
        {data
          ? open.map((item) =>
              item.type === "message" ? (
                <MessageReportCard
                  key={item.report.id}
                  report={item.report}
                  links={data.photos[item.report.id] ?? []}
                  timeZone={viewer.timeZone}
                  disabled={busy}
                  onDelete={() => confirm({ id: item.report.id, kind: "message" }, MESSAGE_CONFIRM, DELETE_MESSAGE_LABEL)}
                  onDismiss={() => void dismiss({ id: item.report.id, kind: "message" })}
                />
              ) : (
                <ContentReportCard
                  key={item.report.id}
                  report={item.report}
                  link={data.contentPhotos[item.report.id]}
                  timeZone={viewer.timeZone}
                  disabled={busy}
                  onDelete={() => confirm({ id: item.report.id, kind: item.report.kind }, confirmCopy(item.report), deleteLabel(item.report.kind))}
                  onDismiss={() => void dismiss({ id: item.report.id, kind: item.report.kind })}
                />
              ),
            )
          : null}
        {data && removed.length > 0 ? (
          <>
            <View style={styles.section} testID="reports-removed">
              <Text variant="title">Removed</Text>
              <Text variant="callout" color={colors.muted}>
                {removedSubtitle(data.deletedContent.length > 0)}
              </Text>
            </View>
            {removed.map((item) =>
              item.type === "message" ? (
                <RemovedMessageCard key={item.report.id} report={item.report} timeZone={viewer.timeZone} />
              ) : (
                <DeletedContentCard key={item.report.id} report={item.report} timeZone={viewer.timeZone} />
              ),
            )}
          </>
        ) : null}
      </Screen>
    </>
  );
}

/** What members reported, and the same actions the web's Reports page has. */
export function Reports() {
  return (
    <AdminOnly>
      <Page />
    </AdminOnly>
  );
}

const styles = StyleSheet.create({ section: { gap: space.xs } });
