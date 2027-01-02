import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { useReplyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import {
  asksWhichDates,
  canAddItem,
  deleteConfirmText,
  deleteWhichText,
  emptyText,
  isFull,
  ITEMS_COPY,
  openLabel,
  showsList,
  signUpChoices,
  signUpLabel,
  signUpsOf,
  takenLabel,
  takeOffLabel,
  type EventItem,
} from "@/shared/eventItems";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { showDialog } from "@/ui/dialog";
import { useWide } from "@/ui/ListDetail";
import { besideReadOut } from "@/ui/liveRegion";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Failed } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { curly } from "./curly";
import { useItemChanges } from "./itemChanges";

/** What a button does and to what, since several items carry the same buttons. */
const about = (label: string, ...what: string[]) => [label, ...what].join(", ");

/**
 * What to bring and which jobs to do on one date, and who has each. `eventId` and `date` are the keys the date's
 * answers are saved under. Nothing for a list with no items that the member can't add to.
 */
export function WhatsNeeded({ eventId, date, dateLabel }: { eventId: string; date: string; /** The date as the page names it. */ dateLabel: string }) {
  const colors = useColors();
  const styles = useStyles();
  const router = useRouter();
  const wide = useWide();
  const { state, reload, refresh, updateData } = useLoad(() => backend.eventItems(eventId, date), [eventId, date], "/g/[groupId]/calendar/[id]");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useReadOutOnAndroid(failure && curly(failure));
  // The switch as tapped, while its save is on the way.
  const [tapped, setTapped] = useState<boolean | null>(null);
  useItemChanges(eventId, date, refresh);
  // A Can't go takes the person's sign-ups off the date.
  useReplyChanges((change) => {
    if (change.eventId === eventId && (change.date === null || change.date === date)) refresh();
  });

  if (state.status === "failed") return <Failed what="the list" reference={state.reference} onRetry={reload} />;
  if (state.status === "loading" || !showsList(state.data)) return null;
  const list = state.data;
  const canChange = list.can_change;
  const openLine = openLabel(list.items);
  const membersAdd = tapped ?? list.members_add_items;

  // Read again after a refusal too: it means the list here is out of date.
  async function run(save: () => Promise<WriteResult>) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await save().catch((): WriteResult => ({ ok: false, message: ITEMS_COPY.saveFailed }));
    setBusy(false);
    if (!result.ok) setFailure(result.message);
    refresh();
  }

  function open(params: Record<string, string>, pathname = "/event-item") {
    setFailure(null);
    router.push({ pathname, params: { eventId, date, ...params } } as Href);
  }

  /** Deletes unless the item has more sign-ups than the `seen` already confirmed; then asks. */
  async function confirmDelete(item: EventItem, everyDate: boolean, seen = 0) {
    if (busy) return;
    setFailure(null);
    const count = await backend.itemSignUpCount(item.id, date, everyDate).catch(() => null);
    if (count === null) {
      setFailure(ITEMS_COPY.saveFailed);
      refresh();
      return;
    }
    const text = count > seen ? deleteConfirmText(count, everyDate) : null;
    if (!text) return void run(() => backend.deleteEventItem(item.id, date, everyDate, seen));
    showDialog(curly(ITEMS_COPY.deleteTitle), curly(text), [
      { text: ITEMS_COPY.cancel, style: "cancel" },
      { text: ITEMS_COPY.deleteItem, style: "destructive", onPress: () => void confirmDelete(item, everyDate, count) },
    ]);
  }

  function askDelete(item: EventItem) {
    if (!asksWhichDates(item, "delete")) return void confirmDelete(item, false);
    showActionSheet(
      {
        title: ITEMS_COPY.deleteWhichTitle,
        message: deleteWhichText(dateLabel),
        options: [ITEMS_COPY.allDates, ITEMS_COPY.thisDate, ITEMS_COPY.cancel],
        cancelButtonIndex: 2,
        ...(Platform.OS === "android" && { destructiveButtonIndex: [0, 1] }),
      },
      (index) => {
        if (index < 2) void confirmDelete(item, index === 0);
      },
    );
  }

  async function setSwitch(on: boolean) {
    setTapped(on);
    setFailure(null);
    const result = await backend.setMembersAddItems(eventId, on).catch((): WriteResult => ({ ok: false, message: ITEMS_COPY.saveFailed }));
    if (result.ok) updateData((data) => data && { ...data, members_add_items: on });
    else setFailure(result.message);
    setTapped(null);
    refresh();
  }

  return (
    <Card testID="whats-needed">
      <Text variant="heading">{curly(ITEMS_COPY.title)}</Text>
      {openLine ? (
        <Text variant="callout" color={colors.muted} testID="items-open">
          {openLine}
        </Text>
      ) : null}
      <View accessibilityLiveRegion={besideReadOut()}>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="items-failure">
            {curly(failure)}
          </Text>
        ) : null}
      </View>
      {list.items.length === 0 ? (
        <Text variant="body" color={colors.muted}>
          {curly(emptyText(list))}
        </Text>
      ) : null}
      {list.items.map((item, index) => {
        const full = isFull(item);
        const canSignUp = signUpChoices(list, item).canSignUp;
        const canAssign = list.is_host && canChange && !full;
        return (
          <View key={item.id} style={[styles.item, index > 0 && styles.divided]} testID={`item-${item.name}`}>
            <View style={styles.head}>
              <Text variant="bodyStrong" style={styles.grow}>
                {item.name}
              </Text>
              <Text variant="callout" color={full ? colors.clayText : colors.muted}>
                {takenLabel(item)}
              </Text>
            </View>
            {signUpsOf(list, item.id).map((signUp) => {
              const theirs = signUp.is_mine || signUp.is_ours;
              const name = signUpLabel(signUp);
              return (
                <View key={signUp.id} style={[styles.signUp, wide && styles.signUpWide]}>
                  <View style={wide && styles.grow}>
                    <Text variant="body">{name}</Text>
                    {signUp.note ? (
                      <Text variant="callout" color={colors.muted}>
                        {signUp.note}
                      </Text>
                    ) : null}
                  </View>
                  {canChange && (theirs || list.is_host) ? (
                    <View style={styles.actions}>
                      {theirs ? (
                        <Button
                          kind="plain"
                          label={ITEMS_COPY.editNote}
                          accessibilityLabel={about(ITEMS_COPY.editNote, item.name)}
                          disabled={busy}
                          onPress={() => open({ form: "signUp", itemId: item.id, signUpId: signUp.id })}
                        />
                      ) : null}
                      <Button
                        kind="plain"
                        label={theirs ? takeOffLabel(signUp) : ITEMS_COPY.remove}
                        accessibilityLabel={theirs ? about(takeOffLabel(signUp), item.name) : about(ITEMS_COPY.remove, name, item.name)}
                        disabled={busy}
                        onPress={() => void run(() => backend.removeItemSignUp(signUp.id))}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
            {canSignUp || canAssign || item.can_edit ? (
              <View style={styles.actions}>
                {canSignUp ? (
                  <Button
                    kind="secondary"
                    label={ITEMS_COPY.signUp}
                    accessibilityLabel={about(ITEMS_COPY.signUp, item.name)}
                    disabled={busy}
                    onPress={() => open({ form: "signUp", itemId: item.id })}
                  />
                ) : null}
                {canAssign ? (
                  <Button
                    kind="plain"
                    label={ITEMS_COPY.assign}
                    accessibilityLabel={about(ITEMS_COPY.assign, item.name)}
                    disabled={busy}
                    onPress={() => open({ itemId: item.id }, "/event-item-assign")}
                  />
                ) : null}
                {item.can_edit ? (
                  <>
                    <Button
                      kind="plain"
                      label={ITEMS_COPY.edit}
                      accessibilityLabel={about(ITEMS_COPY.edit, item.name)}
                      disabled={busy}
                      onPress={() => open({ form: "item", itemId: item.id })}
                    />
                    <Button
                      kind="plain"
                      label={ITEMS_COPY.deleteItem}
                      accessibilityLabel={about(ITEMS_COPY.deleteItem, item.name)}
                      disabled={busy}
                      onPress={() => askDelete(item)}
                    />
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {canAddItem(list) ? (
        <Button kind="secondary" label={ITEMS_COPY.addItem} disabled={busy} onPress={() => open({ form: "item" })} testID="item-add" />
      ) : null}
      {list.is_host && canChange ? (
        <View style={styles.divided}>
          <SwitchRow
            label={ITEMS_COPY.membersAdd}
            detail={curly(ITEMS_COPY.membersAddHelp)}
            value={membersAdd}
            onChange={(on) => void setSwitch(on)}
            disabled={tapped !== null}
            testID="items-members-add"
          />
        </View>
      ) : null}
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    item: { gap: space.sm },
    divided: { paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    head: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space.md, rowGap: space.xs },
    grow: { flexGrow: 1, flexShrink: 1 },
    signUp: { gap: space.xs, borderRadius: radius.md, backgroundColor: colors.sunken, paddingHorizontal: space.md, paddingVertical: space.sm },
    // Side by side only where the window has room for a name beside two buttons.
    signUpWide: { flexDirection: "row", alignItems: "center", gap: space.md },
    actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm, rowGap: space.xs },
  }),
);
