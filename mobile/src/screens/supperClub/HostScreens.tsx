import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { SupperTablesRead } from "@/data/supperLeaderTypes";
import type { SupperClubRead } from "@/data/supperTypes";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { BRING_ITEM_MAX } from "@/shared/bringList";
import { SUPPER_LENGTH_OPTIONS, supperOpen } from "@/shared/supperLabels";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import {
  BRING_ITEMS,
  bringListSave,
  choiceOf,
  choicesInvalid,
  OTHER,
  suggestedChoices,
  withChoice,
  type Choice,
  type Choices,
} from "./bringChoices";
import { ChoiceRows } from "./ChoiceRows";
import { leaderBringList } from "./leader/tablesView";
import { findCard, supperPage, type BringGuest, type BringListView, type SupperCardView } from "./supperPage";
import { supperSession } from "./supperSession";

const ROUTE = "/g/[groupId]/group/supper-club";
const GONE = "This supper can't be changed any more.";
const BRING_TITLE = "What guests bring";
const MOVE_TITLE = "Move supper";
const LENGTH_TITLE = "Change length";

/** What a host screen needs of the supper it was opened for. */
type SupperTarget = Pick<SupperCardView, "supperId" | "startsAt" | "lengthMinutes" | "canMove" | "bringList">;

/**
 * Reads the page again and finds the supper a host screen was opened for: on
 * the viewer's own table, or with `rotationId`, any of the rotation's suppers,
 * for whoever manages the Supper club opening it from the Tables screen.
 */
function useSupper(supperId: string, rotationId?: string) {
  const { viewer, group } = useGroup();
  const { state, reload, refresh, refreshing } = useLoad<object>(
    () => (rotationId ? backend.supperTables(viewer, group, rotationId) : backend.supperClub(viewer, group)),
    [group.groupId, supperId, rotationId ?? null],
    ROUTE,
  );
  let card: SupperTarget | null = null;
  if (state.status === "ready" && rotationId) {
    const read = state.data as SupperTablesRead;
    const supper = read.data?.suppers.find((d) => d.id === supperId);
    if (read.rotation && read.data && supper) {
      const open = supperOpen(read.rotation.status, supper.starts_at, new Date());
      card = {
        supperId,
        startsAt: supper.starts_at,
        lengthMinutes: supper.length_minutes,
        canMove: open,
        bringList:
          open && read.rotation.bring_list_enabled
            ? leaderBringList({ ...read, rotation: read.rotation, data: read.data }, group.groupId, supperId, viewer.timeZone)
            : null,
      };
    }
  } else if (state.status === "ready") {
    card = findCard(supperPage(state.data as SupperClubRead, viewer, group.groupId, new Date()), supperId);
  }
  return { state, reload, refresh, refreshing, card };
}

function Waiting({ title, state, reload }: Pick<ReturnType<typeof useSupper>, "state" | "reload"> & { title: string }) {
  return (
    <Screen>
      <FormTitle title={title} />
      {state.status === "loading" ? <Loading rows={2} label="Loading the supper" /> : null}
      {state.status === "failed" ? <Failed what="the supper" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" ? <Empty message={GONE} /> : null}
    </Screen>
  );
}

export function Failure({ message }: { message: string | null }) {
  const colors = useColors();
  useReadOutOnAndroid(message);
  return message ? (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert">
      {message}
    </Text>
  ) : null;
}

export function FormToolbar({ action, disabled, onAction }: { action: string; disabled: boolean; onAction: () => void }) {
  const router = useRouter();
  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={disabled} onPress={onAction}>
          {action}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    </>
  );
}

/**
 * `list` is what is stored, and a save sends only what differs from it. `reread`
 * brings it up to date after a save that may have landed in part, so the next
 * try sends what is still unsaved. `choices` holds only what the host set here,
 * so a guest they left alone keeps whatever the reread list says. `read` is the page's loaded
 * value: until a new one lands after a failed save, `list` may be behind what is stored.
 */
function BringListForm({
  list,
  read,
  rereading,
  reread,
}: {
  list: BringListView;
  read: object;
  rereading: boolean;
  reread: () => void;
}) {
  const colors = useColors();
  const { viewer } = useGroup();
  const back = useBackWhileOpen();
  const [choices, setChoices] = useState<Choices>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failedOn, setFailedOn] = useState<object | null>(null);
  const behind = failedOn === read;
  const { guests } = list;
  const invalid = choicesInvalid(guests, choices);
  const set = (guest: BringGuest, next: Partial<Choice>) => setChoices((c) => withChoice(c, guest, next));

  async function save() {
    setSaving(true);
    setFailure(null);
    const result = await backend.supperSaveBringList(viewer, bringListSave(list, choices));
    setSaving(false);
    if (result.ok) {
      supperSession.wrote({ kind: "success", text: "Saved what guests bring." });
      back();
      return;
    }
    // Part of the list may have been saved, so this form and the page beneath it read again.
    setFailedOn(read);
    reread();
    supperSession.wrote(null);
    setFailure(result.message);
  }

  return (
    <>
      <FormToolbar action="Save list" disabled={saving || rereading || behind || invalid || guests.length === 0}
        onAction={() => void save()}
      />
      <Screen>
        <FormTitle title={BRING_TITLE} />
        <Text>{`${list.supper.label}. Each guest sees what their party brings on the Supper club page.`}</Text>
        {guests.length === 0 ? (
          <Empty message="No guests at this supper yet." />
        ) : (
          <>
            <Button
              kind="secondary"
              label="Suggest"
              disabled={saving}
              onPress={() => setChoices(suggestedChoices(list))}
              testID="bring-suggest"
            />
            {guests.map((guest) => {
              const choice = choices[guest.partyId] ?? choiceOf(guest.item);
              return (
                <View key={guest.partyId} style={styles.group} accessibilityLabel={guest.names}>
                  <Text variant="bodyStrong">{guest.names}</Text>
                  <Segmented options={BRING_ITEMS} value={choice.pick} disabled={saving} onChange={(pick) => set(guest, { pick })} />
                  {choice.pick === OTHER ? (
                    <Field
                      label="What they bring *"
                      value={choice.text}
                      maxLength={BRING_ITEM_MAX}
                      editable={!saving}
                      onChangeText={(text) => set(guest, { text })}
                    />
                  ) : null}
                </View>
              );
            })}
            {guests.some((g) => (choices[g.partyId] ?? choiceOf(g.item)).pick === OTHER) ? (
              <Text variant="caption" color={colors.muted}>
                * Required
              </Text>
            ) : null}
          </>
        )}
        <Failure message={failure} />
        {behind && !rereading ? (
          <Button kind="secondary" label="Reload the list" onPress={reread} testID="bring-reload" />
        ) : null}
      </Screen>
    </>
  );
}

/** What guests bring, for a supper's host: set, change or clear each guest party's item. */
export function BringListScreen({ supperId, rotationId }: { supperId: string; rotationId?: string }) {
  const { state, reload, refresh, refreshing, card } = useSupper(supperId, rotationId);
  return (
    <>
      <Stack.Screen options={{ title: BRING_TITLE }} />
      {state.status === "ready" && card?.bringList ? (
        <BringListForm list={card.bringList} read={state.data} rereading={refreshing} reread={refresh} />
      ) : (
        <Waiting title={BRING_TITLE} state={state} reload={reload} />
      )}
    </>
  );
}

function MoveForm({ card }: { card: SupperTarget }) {
  const colors = useColors();
  const { viewer } = useGroup();
  const back = useBackWhileOpen();
  const [value, setValue] = useState(() => new Date(card.startsAt));
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setFailure(null);
    const result = await backend.supperMove(card.supperId, value.toISOString());
    setSaving(false);
    if (result.ok) {
      supperSession.wrote(result.notice);
      back();
    } else setFailure(result.message);
  }

  return (
    <>
      <FormToolbar action="Save date" disabled={saving} onAction={() => void save()} />
      <Screen>
        <FormTitle title={MOVE_TITLE} />
        <Text>Everyone else at the table is told the new date, and is asked to reply again.</Text>
        <Text variant="label" color={colors.subtle}>
          New date and time
        </Text>
        {/* The picker shows and sets the time in the church's zone, so its value is the supper's own instant. */}
        <DatePicker
          testID="supper-move-picker"
          accessibilityLabel="New date and time"
          value={value}
          mode="datetime"
          display="inline"
          timeZoneName={viewer.timeZone}
          disabled={saving}
          onValueChange={(_event, date) => setValue(date)}
        />
        <Failure message={failure} />
      </Screen>
    </>
  );
}

/** Move supper, for the supper's host or whoever manages the Supper club. */
export function MoveSupperScreen({ supperId, rotationId }: { supperId: string; rotationId?: string }) {
  const { state, reload, card } = useSupper(supperId, rotationId);
  return (
    <>
      <Stack.Screen options={{ title: MOVE_TITLE }} />
      {card?.canMove ? <MoveForm card={card} /> : <Waiting title={MOVE_TITLE} state={state} reload={reload} />}
    </>
  );
}

function LengthForm({ card }: { card: SupperTarget }) {
  const colors = useColors();
  const { viewer } = useGroup();
  const back = useBackWhileOpen();
  const [value, setValue] = useState(String(card.lengthMinutes));
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setFailure(null);
    const result = await backend.supperLength(viewer, card.supperId, Number(value));
    setSaving(false);
    if (result.ok) {
      supperSession.wrote({ kind: "success", text: "Length saved." });
      back();
    } else setFailure(result.message);
  }

  return (
    <>
      <FormToolbar action="Save length" disabled={saving} onAction={() => void save()} />
      <Screen>
        <FormTitle title={LENGTH_TITLE} />
        <Text>
          Sets when the supper ends in each person&apos;s calendar link. Nobody gets an email, and replies stay.
        </Text>
        <Text variant="label" color={colors.subtle}>
          How long the supper lasts
        </Text>
        <ChoiceRows options={SUPPER_LENGTH_OPTIONS} value={value} disabled={saving} onChange={setValue} />
        <Failure message={failure} />
      </Screen>
    </>
  );
}

/** Change length, for the supper's host or whoever manages the Supper club. Sends no email and keeps replies. */
export function SupperLengthScreen({ supperId, rotationId }: { supperId: string; rotationId?: string }) {
  const { state, reload, card } = useSupper(supperId, rotationId);
  return (
    <>
      <Stack.Screen options={{ title: LENGTH_TITLE }} />
      {card?.canMove ? <LengthForm card={card} /> : <Waiting title={LENGTH_TITLE} state={state} reload={reload} />}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.sm },
});
