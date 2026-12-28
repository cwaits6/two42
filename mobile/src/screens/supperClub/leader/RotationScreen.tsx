import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { managesSupperClub } from "@/data/supperReads";
import type { SupperEmailed } from "@/data/supperLeaderTypes";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { rotationDeleteText, type RotationDeleteRows } from "@/shared/rotationDelete";
import { useStore } from "@/shared/store";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { untilRead } from "@/shared/untilRead";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { useWhenChanged } from "@/shared/useWhenChanged";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice } from "../Notice";
import { supperSession, type PageNotice } from "../supperSession";
import { MoreButton, openMenu, Warning } from "./parts";
import { removePartyCopy, rotationPage, type RotationPageView } from "./rotationPage";
import { useToolbarIcon } from "@/ui/Icon";

const ROUTE = "/g/[groupId]/group/supper-club/rotation/[rotationId]";

/** Says what a write ended with on the Supper club's pages, which then read again. */
function settled(result: WriteResult | SupperEmailed, success: string | null): boolean {
  if (!result.ok) {
    supperSession.say({ kind: "error", text: result.message });
    return false;
  }
  const notice: PageNotice | null = "notice" in result ? result.notice : success ? { kind: "success", text: success } : null;
  supperSession.wrote(notice);
  return true;
}

function confirm(title: string, description: string, action: string, destructive: boolean, run: () => Promise<unknown>) {
  Alert.alert(title, description, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: destructive ? "destructive" : "default", onPress: () => void run() },
  ]);
}

/** One rotation, for whoever manages the group's Supper club: its dates, sign-ups and what needs attention. */
export function RotationScreen({ rotationId }: { rotationId: string }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesSupperClub(group);
  const { reload, refresh, refreshing, reread, ...load } = useKeptLoad(
    "supperRotation",
    () => backend.supperRotation(viewer, group, rotationId),
    [group.groupId, rotationId],
    ROUTE,
  );
  const state = untilRead(load, (found) => !found.rotation || !found.data);
  const session = useStore(supperSession);
  useWhenChanged(session.writes, reread);
  const [busy, setBusy] = useState(false);

  const read = state.status === "ready" ? state.data : null;
  const page: RotationPageView | null =
    read?.rotation && read.data ? rotationPage({ ...read, rotation: read.rotation, data: read.data }, viewer.timeZone, new Date()) : null;
  const deleteRows: RotationDeleteRows | null =
    read?.rotation && read.data ? { ...read.data, status: read.rotation.status, format: read.rotation.format } : null;
  const base = `/g/${group.groupId}/group/supper-club`;
  const go = (path: string) => router.push(`${base}/${path}` as Href);

  async function run(write: () => Promise<WriteResult | SupperEmailed>, success: string | null) {
    setBusy(true);
    const ok = settled(await write(), success);
    setBusy(false);
    // A refusal can mean the page is behind, as when an earlier delete landed but its answer didn't.
    if (!ok) reread();
    return ok;
  }

  const title = read?.rotation?.title ?? "Rotation";
  return (
    <>
      <Stack.Screen options={{ title }} />
      {manages && page && deleteRows ? (
        <RotationMenu page={page} deleteRows={deleteRows} busy={busy} rotationId={rotationId} base={base} go={go} run={run} />
      ) : null}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {!manages ? <Empty message="Only a leader or someone who manages the Supper club runs a rotation." /> : null}
        {manages && state.status === "loading" ? <Loading label="Loading the rotation" /> : null}
        {manages && state.status === "failed" ? (
          <Failed what="this rotation" reference={state.reference} onRetry={reload} />
        ) : null}
        {manages && read && !page ? (
          <>
            {/* Someone else's delete can land first: the failure is why this page is empty. */}
            {session.notice?.kind === "error" ? <Notice notice={session.notice} /> : null}
            <Empty message="This rotation was deleted." />
          </>
        ) : null}
        {manages && page ? (
          <>
            <Text variant="callout" color={colors.muted}>
              {page.subtitle}
            </Text>
            <Notice notice={session.notice} />

            {page.actions.openSignUps || page.actions.tables || page.actions.startNext ? (
              <AdaptiveRow style={styles.actions}>
                {page.actions.openSignUps ? (
                  <Button
                    label="Open sign-ups"
                    busy={busy}
                    onPress={() => void run(() => backend.supperRotationOpen(viewer, rotationId), "Sign-ups are open.")}
                    testID="rotation-open"
                  />
                ) : null}
                {page.actions.tables ? (
                  <Button label={page.actions.tables} onPress={() => go(`rotation/${rotationId}/tables`)} testID="rotation-tables" />
                ) : null}
                {page.actions.startNext ? (
                  <Button label="Start next rotation" onPress={() => go(`rotation-form?from=${rotationId}`)} />
                ) : null}
              </AdaptiveRow>
            ) : null}

            {page.attention ? (
              <Card style={styles.card}>
                <Text variant="heading">Needs attention</Text>
                {page.attention.cantHost.length > 0 ? (
                  <View>
                    <Text variant="bodyStrong">Host can&apos;t host</Text>
                    {page.attention.cantHost.map((line) => (
                      <Text key={line}>{line}</Text>
                    ))}
                  </View>
                ) : null}
                {page.attention.hostLeft.length > 0 ? (
                  <View>
                    <Text variant="bodyStrong">Host withdrew</Text>
                    {page.attention.hostLeft.map((line) => (
                      <Text key={line}>{line}</Text>
                    ))}
                  </View>
                ) : null}
                {page.attention.waiting ? (
                  <View>
                    <Text variant="bodyStrong">Waiting for a table</Text>
                    <Text>{page.attention.waiting}</Text>
                    <Text color={colors.muted}>{page.attention.room}</Text>
                  </View>
                ) : null}
                <Button kind="secondary" label="Open tables" onPress={() => go(`rotation/${rotationId}/tables`)} />
              </Card>
            ) : null}

            <Card style={styles.card}>
              <Text variant="heading">About this rotation</Text>
              {page.about.map((item) => (
                <View key={item.label}>
                  <Text variant="caption" color={colors.muted}>
                    {item.label}
                  </Text>
                  <Text>{item.value}</Text>
                </View>
              ))}
            </Card>

            <View style={styles.section}>
              <Text variant="heading">Dates</Text>
              {page.dates.length === 0 ? <Empty message="No dates yet." /> : null}
              {page.dates.length > 0 ? (
                <RowGroup>
                  {page.dates.map((d) => {
                    const menu = () =>
                      openMenu(d.when, [
                        { label: "Move date", run: () => go(`date?rotationId=${rotationId}&dateId=${d.id}`) },
                        {
                          label: "Delete date",
                          destructive: true,
                          run: () =>
                            confirm("Delete this date?", page.deleteDescription, "Delete date", true, () =>
                              run(() => backend.supperDateDelete(d.id), null),
                            ),
                        },
                      ]);
                    return (
                      <Row
                        key={d.id}
                        label={d.when}
                        disabled={busy}
                        onPress={page.editable ? menu : undefined}
                        accessibilityHint={page.editable ? "Opens Move date and Delete date" : undefined}
                        trailing={
                          page.editable ? (
                            <MoreButton label={`Actions for ${d.when}`} disabled={busy} onPress={menu} testID={`date-menu-${d.id}`} />
                          ) : undefined
                        }
                        testID={`date-${d.id}`}
                      />
                    );
                  })}
                </RowGroup>
              ) : null}
              {page.editable ? (
                <AdaptiveRow style={styles.actions}>
                  <Button kind="secondary" label="Add date" disabled={busy} onPress={() => go(`date?rotationId=${rotationId}`)} />
                  {!page.published ? (
                    <Button
                      kind="secondary"
                      label="Propose dates again"
                      disabled={busy}
                      onPress={() =>
                        confirm(
                          "Propose dates again?",
                          `The rotation's dates are replaced with ${page.proposed.length} from its start, end and how often.`,
                          "Propose dates",
                          false,
                          () => run(() => backend.supperDatesPropose(rotationId, page.proposed), "Dates proposed."),
                        )
                      }
                    />
                  ) : null}
                </AdaptiveRow>
              ) : null}
            </View>

            <View style={styles.section}>
              <Text variant="heading">Sign-ups</Text>
              <View style={styles.counts}>
                {page.signUps.counts.map((c) => (
                  <Card key={c.label} style={styles.count}>
                    <Text variant="caption" color={colors.muted}>
                      {c.label}
                    </Text>
                    <Text variant="title">{String(c.value)}</Text>
                  </Card>
                ))}
              </View>
              {page.signUps.tooFewHosts ? <Warning>{page.signUps.tooFewHosts}</Warning> : null}
              {page.signUps.rows.length === 0 ? <Empty message="Nobody has signed up yet." /> : null}
              {page.signUps.rows.length > 0 ? (
                <RowGroup>
                  {page.signUps.rows.map((p) => {
                    const detail = [p.detail, p.address, p.foodNotes ? `Food needs: ${p.foodNotes}` : null]
                      .filter(Boolean)
                      .join("\n");
                    const remove = () => {
                      const copy = removePartyCopy(p.names, page.published);
                      confirm(copy.title, copy.description, "Remove party", true, () =>
                        run(() => backend.supperPartyRemove(viewer, p.id, page.published), "Party removed."),
                      );
                    };
                    const menu = () => openMenu(p.names, [{ label: "Remove party", destructive: true, run: remove }]);
                    return (
                      <Row
                        key={p.id}
                        label={p.names}
                        detail={detail}
                        disabled={busy}
                        onPress={p.removable ? menu : undefined}
                        trailing={
                          p.removable ? (
                            <MoreButton label={`Actions for ${p.names}`} disabled={busy} onPress={menu} testID={`party-menu-${p.id}`} />
                          ) : undefined
                        }
                      />
                    );
                  })}
                </RowGroup>
              ) : null}
              {page.signUps.canChange ? (
                <Button
                  kind="secondary"
                  label="Add party"
                  disabled={busy || page.signUps.available.length === 0}
                  onPress={() => go(`add-party?rotationId=${rotationId}`)}
                  testID="rotation-add-party"
                />
              ) : null}
            </View>
          </>
        ) : null}
      </Screen>
    </>
  );
}

/** Edit rotation, End rotation and Delete rotation, in the header's `…` menu. */
function RotationMenu({
  page,
  deleteRows,
  busy,
  rotationId,
  base,
  go,
  run,
}: {
  page: RotationPageView;
  deleteRows: RotationDeleteRows;
  busy: boolean;
  rotationId: string;
  base: string;
  go: (path: string) => void;
  run: (write: () => Promise<WriteResult | SupperEmailed>, success: string | null) => Promise<boolean>;
}) {
  const toolbarIcon = useToolbarIcon();
  const { viewer } = useGroup();
  const back = useBackWhileOpen();
  const { edit, end } = page.actions;
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="Rotation actions" disabled={busy}>
        {edit ? (
          <Stack.Toolbar.MenuAction icon={toolbarIcon("edit")} onPress={() => go(`rotation-form?rotationId=${rotationId}`)}>
            Edit rotation
          </Stack.Toolbar.MenuAction>
        ) : null}
        {end ? (
          <Stack.Toolbar.MenuAction
            icon={toolbarIcon("finish")}
            onPress={() =>
              confirm(
                "End this rotation?",
                "Members keep seeing their tables. Replies and moves stop, and nobody is told about suppers any more. An email already on its way when you end the rotation can still arrive. This can't be undone.",
                "End rotation",
                false,
                () => run(() => backend.supperRotationEnd(viewer, rotationId), "Rotation ended."),
              )
            }
          >
            End rotation
          </Stack.Toolbar.MenuAction>
        ) : null}
        <Stack.Toolbar.MenuAction
          icon={toolbarIcon("delete")}
          destructive
          onPress={() =>
            confirm("Delete this rotation?", rotationDeleteText(deleteRows, viewer.userId, new Date()), "Delete rotation", true, async () => {
              if (await run(() => backend.supperRotationDelete(rotationId, deleteRows.status), null)) back(base as Href);
            })
          }
        >
          Delete rotation
        </Stack.Toolbar.MenuAction>
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  section: { gap: space.md },
  actions: { gap: space.md },
  counts: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  count: { flexGrow: 1, flexBasis: "40%", gap: space.xs },
});

