import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { backend } from "@/services";
import {
  addChoiceHousehold,
  asksWhichDates,
  canAddItem,
  ITEM_NAME_MAX,
  ITEM_NEEDED_MIN,
  ITEM_NOTE_MAX,
  itemName,
  itemNeeded,
  itemNote,
  ITEMS_COPY,
  signUpChoices,
  type EventItem,
  type EventItemList,
  type ItemSignUp,
} from "@/shared/eventItems";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Field } from "@/ui/Field";
import { besideReadOut } from "@/ui/liveRegion";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { curly } from "./curly";
import { publishItemChange } from "./itemChanges";

/** Which form the route opened: an item to add or change, or a sign-up to make or a note to change. */
export type ItemFormAsk = { form: "item" | "signUp"; itemId: string | null; signUpId: string | null };

/**
 * What the form is for, from the list as it is now. A host adds and changes an item's name and number; a member
 * adds their own item with their sign-up on it, and changes only its name.
 */
type Plan =
  | { kind: "add"; isHost: boolean; household: string | null }
  | { kind: "edit"; item: EventItem; isHost: boolean }
  | { kind: "signUp"; item: EventItem; household: string | null }
  | { kind: "note"; item: EventItem; signUp: ItemSignUp };

function planFor(list: EventItemList | null, { form, itemId, signUpId }: ItemFormAsk): Plan | null {
  if (!list?.can_change) return null;
  const item = itemId ? list.items.find((held) => held.id === itemId) : undefined;
  if (form === "item") {
    if (!itemId) return canAddItem(list) ? { kind: "add", isHost: list.is_host, household: list.is_host ? null : addChoiceHousehold(list) } : null;
    return item?.can_edit ? { kind: "edit", item, isHost: list.is_host } : null;
  }
  if (!item) return null;
  if (signUpId) {
    const signUp = list.signups.find((held) => held.id === signUpId && held.item_id === item.id);
    return signUp && (signUp.is_mine || signUp.is_ours) ? { kind: "note", item, signUp } : null;
  }
  const choices = signUpChoices(list, item);
  return choices.canSignUp ? { kind: "signUp", item, household: choices.household } : null;
}

/** The form behind Add item, Edit, Sign up and Edit note on an event's list. `eventId` and `date` key the date as its answers do. */
export function ItemForm({ eventId, date, ask }: { eventId: string; date: string; ask: ItemFormAsk }) {
  const router = useRouter();
  const { state, reload } = useLoad(() => backend.eventItems(eventId, date), [eventId, date], "/event-item");
  const list = state.status === "ready" ? state.data : null;
  const plan = planFor(list, ask);
  // The plan the fields opened with: a later read must not start them over.
  const [opened, setOpened] = useState<{ plan: Plan; repeats: boolean } | null>(null);
  if (!opened && list && plan) setOpened({ plan, repeats: list.repeats });

  return (
    <Screen>
      {opened ? (
        <Fields plan={opened.plan} repeats={opened.repeats} eventId={eventId} date={date} onClose={() => router.back()} />
      ) : (
        <>
          <Header onCancel={() => router.back()} />
          {state.status === "loading" ? <Loading rows={1} label="Loading the list" /> : null}
          {state.status === "failed" ? <Failed what="the list" reference={state.reference} onRetry={reload} /> : null}
          {state.status === "ready" ? <Empty message={curly(ITEMS_COPY.closed)} /> : null}
        </>
      )}
    </Screen>
  );
}

/** Cancel and the form's own button in the header, as the other forms above the tabs have them. */
function Header({
  done = ITEMS_COPY.save,
  busy = false,
  onCancel,
  onDone,
}: {
  done?: string;
  busy?: boolean;
  onCancel: () => void;
  /** Left out while the form can't be saved. */
  onDone?: () => void;
}) {
  useFormBack(busy ? stay : null);
  return (
    <>
      <Stack.Screen options={{ title: "", gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={onCancel}>
          {ITEMS_COPY.cancel}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !onDone} onPress={() => onDone?.()}>
          {done}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    </>
  );
}

type Which = "this" | "every";
type Who = "household" | "me";

const WHICH: { value: Which; label: string }[] = [
  { value: "this", label: ITEMS_COPY.thisDate },
  { value: "every", label: ITEMS_COPY.everyDate },
];

function Fields({
  plan,
  repeats,
  eventId,
  date,
  onClose,
}: {
  plan: Plan;
  repeats: boolean;
  eventId: string;
  date: string;
  onClose: () => void;
}) {
  const colors = useColors();
  const item = plan.kind === "add" ? null : plan.item;
  const [name, setName] = useState(item?.name ?? "");
  const [needed, setNeeded] = useState(String(item?.needed ?? ITEM_NEEDED_MIN));
  const [which, setWhich] = useState<Which>("this");
  const [who, setWho] = useState<Who>("household");
  const [note, setNote] = useState(plan.kind === "note" ? (plan.signUp.note ?? "") : "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useRef(false);
  useReadOutOnAndroid(failure && curly(failure));

  const hasName = plan.kind === "add" || plan.kind === "edit";
  const hasNeeded = hasName && plan.isHost;
  const household = plan.kind === "add" || plan.kind === "signUp" ? plan.household : null;
  const hasNote = plan.kind === "signUp" || plan.kind === "note" || (plan.kind === "add" && !plan.isHost);
  const asksDates = plan.kind === "add" ? plan.isHost && repeats : plan.kind === "edit" && asksWhichDates(plan.item, "change");

  const cleanName = hasName ? itemName(name) : "";
  const cleanNeeded = hasNeeded ? itemNeeded(needed) : (item?.needed ?? ITEM_NEEDED_MIN);
  const cleanNote = hasNote ? itemNote(note) : "";
  const ready = cleanName !== null && cleanNeeded !== null && cleanNote !== null;

  function write(): Promise<WriteResult> {
    const everyDate = asksDates && which === "every";
    const forHousehold = household !== null && who === "household";
    const filled = { name: cleanName ?? "", needed: cleanNeeded ?? ITEM_NEEDED_MIN, everyDate };
    switch (plan.kind) {
      case "add":
        return backend.addEventItem(eventId, date, plan.isHost ? filled : { ...filled, forHousehold, note: cleanNote ?? "" });
      case "edit":
        return backend.changeEventItem(plan.item.id, date, filled);
      case "signUp":
        return backend.signUpForItem(plan.item.id, date, { forHousehold, note: cleanNote ?? "" });
      case "note":
        return backend.setItemNote(plan.signUp.id, cleanNote ?? "");
    }
  }

  async function save() {
    if (!ready || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    const result = await write().catch((): WriteResult => ({ ok: false, message: ITEMS_COPY.saveFailed }));
    saving.current = false;
    setBusy(false);
    publishItemChange({ eventId, date });
    if (result.ok) onClose();
    else setFailure(result.message);
  }

  const edited = () => setFailure(null);
  return (
    <>
      <Header
        done={plan.kind === "signUp" ? ITEMS_COPY.signUp : ITEMS_COPY.save}
        busy={busy}
        onCancel={onClose}
        onDone={ready ? () => void save() : undefined}
      />
      <Text variant="title">{item ? item.name : ITEMS_COPY.addItem}</Text>
      {hasName ? (
        <Field
          label={ITEMS_COPY.name}
          value={name}
          onChangeText={(next) => {
            setName(next);
            edited();
          }}
          maxLength={ITEM_NAME_MAX}
          editable={!busy}
          returnKeyType="done"
          testID="item-name"
        />
      ) : null}
      {hasNeeded ? (
        <Field
          label={ITEMS_COPY.needed}
          value={needed}
          onChangeText={(next) => {
            setNeeded(next);
            edited();
          }}
          keyboardType="number-pad"
          maxLength={2}
          // A tap on the number replaces it, so it is never typed after the 1 it starts on.
          selectTextOnFocus
          editable={!busy}
          testID="item-needed"
        />
      ) : null}
      {asksDates ? (
        <View style={styles.part}>
          {plan.kind === "add" ? (
            <Text variant="label" color={colors.subtle}>
              {ITEMS_COPY.addTo}
            </Text>
          ) : (
            <Text variant="body">{ITEMS_COPY.changeWhich}</Text>
          )}
          <Segmented<Which> options={WHICH} value={which} disabled={busy} onChange={setWhich} />
        </View>
      ) : null}
      {household !== null ? (
        <View style={styles.part}>
          <Text variant="label" color={colors.subtle}>
            {ITEMS_COPY.who}
          </Text>
          <Segmented<Who>
            options={[
              { value: "household", label: household },
              { value: "me", label: ITEMS_COPY.justMe },
            ]}
            value={who}
            disabled={busy}
            onChange={setWho}
          />
        </View>
      ) : null}
      {hasNote ? (
        <Field
          label={ITEMS_COPY.note}
          hint={curly(ITEMS_COPY.noteHelp)}
          value={note}
          onChangeText={(next) => {
            setNote(next);
            edited();
          }}
          maxLength={ITEM_NOTE_MAX}
          editable={!busy}
          returnKeyType="done"
          testID="item-note"
        />
      ) : null}
      <View accessibilityLiveRegion={besideReadOut()}>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="item-form-failure">
            {curly(failure)}
          </Text>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({ part: { gap: space.sm } });
