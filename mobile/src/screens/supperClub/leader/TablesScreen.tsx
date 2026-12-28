import { getRandomValues } from "expo-crypto";
import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { managesSupperClub } from "@/data/supperReads";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useStore } from "@/shared/store";
import { FORMAT_LABELS } from "@/shared/supperLabels";
import {
  blocksPublish,
  draftWarnings,
  freeSeats,
  moveGuests,
  moveParty,
  parseMoveChoice,
  partyPeople,
  seatParty,
  setTableHost,
  shuffle,
  supperKey,
  swapHostTurns,
  swapParties,
  tableSeats,
  tablesWithRoom,
  type Draft,
  type DraftTable,
} from "@/shared/supperShuffle";
import { hostPicks } from "@/shared/tablesEditor";
import { untilRead } from "@/shared/untilRead";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { useWhenChanged } from "@/shared/useWhenChanged";
import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { useWide } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice } from "../Notice";
import { supperSession } from "../supperSession";
import { MoreButton, openMenu, Warning, type MenuItem } from "./parts";
import {
  BLOCKED,
  moveChoices,
  NO_DRAFT,
  publishCopy,
  tableGroups,
  tablesSetup,
  unseated,
  waitingList,
  WAITING_HELP,
  type TablesSetup,
} from "./tablesView";

const ROUTE = "/g/[groupId]/group/supper-club/rotation/[rotationId]/tables";

/** The rotation's tables, for whoever manages the Supper club: shuffle, change, publish, and the published suppers. */
export function TablesScreen({ rotationId }: { rotationId: string }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesSupperClub(group);
  // The whole roster is the screen's content, so a wide window gives the tables its full width.
  const wide = useWide();
  const { reload, refresh, refreshing, reread, readNow, updateData, ...load } = useKeptLoad(
    "supperTables",
    () => backend.supperTables(viewer, group, rotationId),
    [group.groupId, rotationId],
    ROUTE,
  );
  const { confirmed, stale } = load;
  const state = untilRead(load, (found) => !found.rotation || !found.data || found.rotation.status === "draft");
  const session = useStore(supperSession);
  useWhenChanged(session.writes, reread);
  // Another leader may have changed the tables while this page was behind another one.
  const [returning, setReturning] = useState(false);
  const recheck = useCallback(() => {
    setReturning(true);
    void readNow().then(() => setReturning(false));
  }, [readNow]);
  const opened = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (opened.current) recheck();
      opened.current = true;
    }, [recheck]),
  );

  const read = state.status === "ready" ? state.data : null;
  const setup =
    read?.rotation && read.data && read.rotation.status !== "draft"
      ? tablesSetup({ ...read, rotation: read.rotation, data: read.data }, viewer.timeZone, new Date())
      : null;
  const base = `/g/${group.groupId}/group/supper-club`;
  const supperMenu = (supperId: string) => {
    const items: MenuItem[] = [
      { label: "Move supper", run: () => router.push(`${base}/move?supperId=${supperId}&rotationId=${rotationId}` as Href) },
      { label: "Change length", run: () => router.push(`${base}/length?supperId=${supperId}&rotationId=${rotationId}` as Href) },
    ];
    if (setup?.rotation.bring_list_enabled) {
      items.push({
        label: "What guests bring",
        run: () => router.push(`${base}/bring-list?supperId=${supperId}&rotationId=${rotationId}` as Href),
      });
    }
    openMenu(undefined, items);
  };

  return (
    <>
      <Stack.Screen options={{ title: "Tables" }} />
      <Screen onRefresh={refresh} refreshing={refreshing} wide={wide}>
        {!manages ? <Empty message="Only a leader or someone who manages the Supper club runs a rotation." /> : null}
        {manages && state.status === "loading" ? <Loading label="Loading the tables" /> : null}
        {manages && state.status === "failed" ? <Failed what="the tables" reference={state.reference} onRetry={reload} /> : null}
        {manages && read && !setup ? <Empty message="This rotation has no tables yet." /> : null}
        {manages && setup ? (
          <>
            <Text variant="callout" color={colors.muted}>
              {`${setup.rotation.title} · ${FORMAT_LABELS[setup.format]}`}
            </Text>
            <Notice notice={session.notice} />
            {stale !== null ? <Failed what="the tables" reference={stale} onRetry={recheck} /> : null}
            {setup.rotation.status !== "ended" ? (
              <TablesEditor
                setup={setup}
                ready={confirmed && stale === null && !returning}
                // Replaces a read under way too, which may have started before the save.
                onSaved={(draft) => updateData((held) => ({ ...held, draft }))}
                onConflict={reload}
              />
            ) : null}
            {setup.published ? (
              <View style={styles.section}>
                <Text variant="heading">Published suppers</Text>
                <RowGroup>
                  {setup.publishedSuppers.map((d) => (
                    <Row
                      key={d.id}
                      label={d.line}
                      detail={[d.host, d.cantHost ? "Host can't host" : null].filter(Boolean).join("\n")}
                      onPress={d.changeable ? () => supperMenu(d.id) : undefined}
                      trailing={
                        d.changeable ? (
                          <MoreButton label={`Actions for ${d.line}`} onPress={() => supperMenu(d.id)} testID={`supper-menu-${d.id}`} />
                        ) : undefined
                      }
                    />
                  ))}
                </RowGroup>
              </View>
            ) : null}
          </>
        ) : null}
      </Screen>
    </>
  );
}

function confirm(title: string, description: string, action: string, run: () => void) {
  Alert.alert(title, description, [
    { text: "Cancel", style: "cancel" },
    { text: action, onPress: run },
  ]);
}

function TablesEditor({
  setup,
  ready,
  onSaved,
  onConflict,
}: {
  setup: TablesSetup;
  /** Every change stores all the tables, so none is made until the read of this opening or return has landed. */
  ready: boolean;
  onSaved: (draft: Draft) => void;
  onConflict: () => void;
}) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const wide = useWide();
  const { rotation, format, published, dates, parties, names, futureDateIds, pastPairs } = setup;
  const [draft, setDraft] = useState<Draft | null>(setup.initialDraft);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  // Tables read again are taken up in place, and never while a save is on its way.
  const [taken, setTaken] = useState(setup.key);
  if (taken !== setup.key && !saving && !publishing) {
    setTaken(setup.key);
    // The same tables keep their identity, so a menu opened over them still works.
    if (JSON.stringify(draft) !== JSON.stringify(setup.initialDraft)) setDraft(setup.initialDraft);
  }
  const dateIds = dates.map((d) => d.value);
  const dateLabel = new Map(dates.map((d) => [d.value, d.label]));
  const byId = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const tableSize = { min: rotation.table_size_min, max: rotation.table_size_max };
  const settings = { format, parties, dateIds, tableSize, allowBackToBack: rotation.allow_back_to_back_hosting, pastPairs };
  const held = useMemo(() => new Set(setup.heldSuppers), [setup.heldSuppers]);
  const future = useMemo(() => new Set(futureDateIds), [futureDateIds]);
  const warnings = draft ? draftWarnings(draft, settings, held) : null;
  const blocked = warnings ? blocksPublish(warnings) : false;
  const notSeated = unseated(draft, parties);
  const waiting = waitingList(draft, published, format, dateIds, future, parties);
  const busy = !ready || saving || publishing;
  const copy = publishCopy(published);
  const say = (kind: "success" | "error", text: string) => supperSession.say({ kind, text });

  // One save at a time: publish reads the stored draft, so an earlier save
  // landing after a later one would publish tables the leader no longer sees.
  const inFlight = useRef(false);
  // A menu or an alert can be answered after the tables under it changed.
  const shown = useRef(draft);
  useEffect(() => {
    shown.current = draft;
  }, [draft]);
  async function save(next: Draft): Promise<boolean> {
    if (inFlight.current) return false;
    if (shown.current !== draft) {
      say("error", "The tables changed. Check them and try again.");
      return false;
    }
    inFlight.current = true;
    setDraft(next);
    setSaving(true);
    const result = await backend.supperDraftSave(viewer, rotation.id, group.groupId, next);
    inFlight.current = false;
    setSaving(false);
    if (result.ok) onSaved(next);
    else say("error", result.message);
    return result.ok;
  }

  async function shuffleAgain() {
    const seed = getRandomValues(new Uint32Array(1))[0] >>> 1;
    if (await save(shuffle({ ...settings, seed }))) say("success", draft ? "Shuffled again." : "Tables shuffled.");
  }

  async function publish() {
    setPublishing(true);
    // Publish reads the stored draft, and the one on screen may have been fitted to dates and parties that changed since it was saved.
    if (!draft || !(await save(draft))) {
      setPublishing(false);
      return;
    }
    // The draft confirmed: publish refuses when the stored one differs.
    const result = await backend.supperPublish(rotation.id, draft);
    setPublishing(false);
    if (!result.ok && result.reload) {
      supperSession.wrote({ kind: "error", text: result.message });
      // A full reload, not a refresh: the draft read may match the one this editor took up last, which would keep its own.
      return onConflict();
    }
    if (!result.ok) return say("error", result.message);
    supperSession.wrote(result.notice);
  }

  const choose = (title: string, options: { value: string; label: string }[], pick: (value: string) => void) =>
    openMenu(
      title,
      options.map((o) => ({ label: o.label, run: () => pick(o.value) })),
    );

  return (
    <>
      <AdaptiveRow style={styles.actions}>
        <Button
          label={draft ? "Shuffle again" : "Shuffle"}
          disabled={busy || parties.length === 0}
          onPress={() =>
            draft && published
              ? confirm(
                  "Shuffle published tables again?",
                  "This replaces the draft with new tables. Nothing changes for members until you publish.",
                  "Shuffle again",
                  () => void shuffleAgain(),
                )
              : void shuffleAgain()
          }
          testID="tables-shuffle"
        />
        {draft ? (
          <Button
            kind={published ? "secondary" : "primary"}
            label={copy.label}
            busy={publishing}
            disabled={!ready || saving || blocked}
            onPress={() => confirm(copy.title, copy.description, copy.label, () => void publish())}
            testID="tables-publish"
          />
        ) : null}
      </AdaptiveRow>
      {blocked ? <Text color={colors.muted}>{BLOCKED}</Text> : null}
      {warnings && warnings.datesWithoutTables.length > 0 ? (
        <Warning>{`No tables yet for ${warnings.datesWithoutTables.map((d) => dateLabel.get(d)).join("; ")}. Shuffle again to add them.`}</Warning>
      ) : null}
      {warnings?.tooFewHosts ? <Warning>Too few hosts for the table size. Some tables will have more people than seats.</Warning> : null}
      {!published && notSeated.length > 0 ? (
        <Card>
          <Text>{`Not at a table: ${notSeated.map((p) => names[p.id]).join("; ")}. Shuffle again to seat them.`}</Text>
        </Card>
      ) : null}

      {waiting.length > 0 && draft ? (
        <View style={styles.section}>
          <Text variant="heading">Waiting for a table</Text>
          <Text color={colors.muted}>{WAITING_HELP}</Text>
          <RowGroup>
            {waiting.map(({ dateId, party }) => {
              const room = tablesWithRoom(draft, party, byId, tableSize.max, dateIds, future, held).filter((t) => t.rotationDateId === dateId);
              const number = (t: DraftTable) => draft.tables.filter((o) => o.rotationDateId === t.rotationDateId).indexOf(t) + 1;
              const seat = () =>
                choose(
                  "Seat at",
                  room.map((t) => ({ value: t.key, label: `Table ${number(t)} (${freeSeats(t, byId, tableSize.max, future, held)} free)` })),
                  (key) => void save(seatParty(draft, party.id, key)),
                );
              const detail = [dateId ? dateLabel.get(dateId) : null, room.length === 0 ? "No table has room for them." : null]
                .filter(Boolean)
                .join("\n");
              return (
                <Row
                  key={`${dateId ?? "rotation"}-${party.id}`}
                  label={names[party.id] ?? ""}
                  detail={detail || null}
                  disabled={busy}
                  onPress={room.length > 0 ? seat : undefined}
                  accessibilityHint={room.length > 0 ? "Chooses a table to seat them at" : undefined}
                  trailing={
                    room.length > 0 ? (
                      <Button kind="plain" label="Seat at" disabled={busy} onPress={seat} testID={`seat-${party.id}`} />
                    ) : undefined
                  }
                />
              );
            })}
          </RowGroup>
        </View>
      ) : null}

      {!draft ? <Text color={colors.muted}>{NO_DRAFT}</Text> : null}

      {tableGroups(draft, format, dateIds).map(({ dateId, tables }) => (
        <View key={dateId ?? "rotation"} style={styles.section}>
          {dateId ? <Text variant="heading">{dateLabel.get(dateId)}</Text> : null}
          <View style={wide ? styles.columns : styles.section}>
            {tables.map((t, index) => (
              <TableCard
                key={t.key}
                table={t}
                number={index + 1}
                tables={tables}
                draft={draft!}
                setup={setup}
                byId={byId}
                held={held}
                future={future}
                warnings={warnings?.tables[t.key]}
                busy={busy}
                wide={wide}
                save={(next) => void save(next)}
                choose={choose}
                say={say}
                addHosting={(partyId) =>
                  router.push(
                    `/g/${group.groupId}/group/supper-club/hosting-details?rotationId=${rotation.id}&partyId=${partyId}` as Href,
                  )
                }
              />
            ))}
          </View>
        </View>
      ))}
    </>
  );
}

function TableCard({
  table: t,
  number,
  tables,
  draft,
  setup,
  byId,
  held,
  future,
  warnings: w,
  busy,
  wide,
  save,
  choose,
  say,
  addHosting,
}: {
  table: DraftTable;
  number: number;
  tables: DraftTable[];
  draft: Draft;
  setup: TablesSetup;
  byId: Map<string, TablesSetup["parties"][number]>;
  held: Set<string>;
  future: Set<string>;
  warnings: ReturnType<typeof draftWarnings>["tables"][string] | undefined;
  busy: boolean;
  wide: boolean;
  save: (next: Draft) => void;
  choose: (title: string, options: { value: string; label: string }[], pick: (value: string) => void) => void;
  say: (kind: "success" | "error", text: string) => void;
  addHosting: (partyId: string) => void;
}) {
  const { format, names, cantHost, pastPairs, rotation } = setup;
  const dateLabel = new Map(setup.dates.map((d) => [d.value, d.label]));
  const seats = tableSeats(t, byId, held);
  const others = tables.filter((o) => o.key !== t.key);
  const hostItems = t.partyIds.filter((id) => byId.get(id)?.canHost).map((id) => ({ value: id, label: names[id] ?? "Party" }));
  // A held supper keeps its host, so only suppers still to come offer one to pick.
  const isHeld = (d: string) => Boolean(t.tableId && held.has(supperKey(t.tableId, d)));
  const isCantHost = (d: string) => Boolean(t.tableId && supperKey(t.tableId, d) in cantHost);
  const picks = hostPicks(t, format, isHeld, isCantHost, dateLabel);
  const cantHostDates = t.hosts.filter((h) => isCantHost(h.rotationDateId));
  const needsHost = cantHostDates.length > 0 || Boolean(w?.noHost);
  const lines = w
    ? [
        ...(w.overSeats ? ["More people than seats"] : []),
        ...(w.noHost ? ["A supper has no host"] : []),
        ...w.repeatPairs.map(([a, b]) => `${names[a]} and ${names[b]} already ate together`),
        ...w.backToBack.map((id) => `Two suppers in a row: ${names[id]}`),
      ]
    : [];

  return (
    <Card style={[styles.card, wide && styles.half]} accessibilityLabel={`Table ${number}`}>
      <View>
        <Text variant="heading">{`Table ${number}`}</Text>
        <Text variant="caption" color={colors.muted}>
          {`${partyPeople(t, byId)} ${seats ? `of ${seats} seats` : "people"}`}
        </Text>
      </View>
      {lines.map((line) => (
        <Text key={line} variant="bodyStrong" color={colors.danger}>
          {line}
        </Text>
      ))}
      {t.partyIds.length === 0 ? (
        <Text color={colors.muted}>No parties are seated at this table.</Text>
      ) : (
        <RowGroup>
          {t.partyIds.map((id) => {
            const hosting = t.hosts.some((h) => h.partyId === id);
            const move = () =>
              choose("Move or swap", moveChoices(tables, t, names), (choice) => {
                const { kind, key, other } = parseMoveChoice(choice);
                save(kind === "move" ? moveParty(draft, t.key, id, key, held) : swapParties(draft, t.key, id, key, other, byId));
              });
            return (
              <Row
                key={id}
                label={names[id] ?? ""}
                detail={hosting ? "Host" : null}
                disabled={busy}
                onPress={others.length > 0 ? move : undefined}
                trailing={
                  others.length > 0 ? (
                    <MoreButton label={`Move or swap ${names[id] ?? ""}`} disabled={busy} onPress={move} testID={`move-${t.key}-${id}`} />
                  ) : undefined
                }
              />
            );
          })}
        </RowGroup>
      )}

      {cantHostDates.map((h) => {
        const date = dateLabel.get(h.rotationDateId) ?? "this date";
        const absent = cantHost[supperKey(t.tableId!, h.rotationDateId)];
        const standIn = h.partyId && h.partyId !== absent ? h.partyId : null;
        const standIns = hostItems.filter((o) => o.value !== absent);
        const swaps = t.hosts
          .filter(
            (o) =>
              o.rotationDateId !== h.rotationDateId &&
              !isHeld(o.rotationDateId) &&
              future.has(o.rotationDateId) &&
              o.partyId &&
              o.partyId !== absent &&
              !isCantHost(o.rotationDateId),
          )
          .map((o) => ({ value: o.rotationDateId, label: `${dateLabel.get(o.rotationDateId)}: ${names[o.partyId!]}` }));
        return (
          <View key={h.rotationDateId} style={styles.cantHost}>
            <Text variant="bodyStrong">{`${names[absent] ?? "The host"} can't host on ${date}.`}</Text>
            {standIn ? <Text>{`${names[standIn]} hosts instead. Publish to tell the table.`}</Text> : null}
            {format === "same_table_rotating" && swaps.length > 0 ? (
              <Button
                kind="secondary"
                label="Swap turns with"
                disabled={busy}
                onPress={() => choose("Swap turns with", swaps, (other) => save(swapHostTurns(draft, t.key, h.rotationDateId, other)))}
              />
            ) : null}
            {format === "same_table_one_host" && standIns.length > 0 ? (
              <RowGroup>
                <Row
                  label={`Host on ${date}`}
                  detail={standIn ? names[standIn] : "Choose a host"}
                  disabled={busy}
                  onPress={() =>
                    choose(`Host on ${date}`, standIns, (partyId) => save(setTableHost(draft, t.key, partyId, h.rotationDateId)))
                  }
                />
              </RowGroup>
            ) : null}
            {format === "new_tables" ? (
              isHeld(h.rotationDateId) ? null : (
                <Button
                  label="Move guests"
                  disabled={busy}
                  onPress={() => {
                    const moved = moveGuests(draft, t.key, byId, rotation.table_size_max, pastPairs, held);
                    if (moved.draft === draft) {
                      say(
                        "error",
                        moved.noOtherTable
                          ? `No other table on ${date}, so nobody was moved. Move the supper instead.`
                          : `Not enough room on ${date} for ${moved.unplaced.map((pid) => names[pid]).join("; ")}, so nobody was moved. Move or swap guests by hand, or move the supper.`,
                      );
                      return;
                    }
                    save(moved.draft);
                  }}
                />
              )
            ) : (
              <Text color={colors.muted}>Or move the supper in the list of published suppers.</Text>
            )}
          </View>
        );
      })}

      {format === "same_table_one_host" && needsHost
        ? t.partyIds
            .filter((id) => !byId.get(id)?.canHost)
            .map((id) => (
              <View key={id} style={styles.card}>
                <Text>{`${names[id]} didn't offer to host.`}</Text>
                <Button kind="secondary" label="Add hosting details" disabled={busy} onPress={() => addHosting(id)} />
              </View>
            ))
        : null}

      {hostItems.length > 0 && picks.length > 0 ? (
        <RowGroup>
          {picks.map((pick) => (
            <Row
              key={pick.id}
              label={pick.label}
              detail={pick.partyId ? (names[pick.partyId] ?? "") : "Choose a host"}
              disabled={busy}
              onPress={() =>
                choose(pick.label, hostItems, (partyId) =>
                  save(pick.dateIds.reduce((d, dateId) => setTableHost(d, t.key, partyId, dateId), draft)),
                )
              }
              testID={pick.id}
            />
          ))}
        </RowGroup>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  actions: { gap: space.md },
  columns: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  card: { gap: space.md },
  half: { flexBasis: "48%", flexGrow: 1 },
  cantHost: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.dangerTint,
  },
});
