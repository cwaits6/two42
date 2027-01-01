import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { useGroup } from "@/member/GroupContext";
import { publishServingChange, useServingChanges } from "@/member/servingChanges";
import { curly } from "@/screens/calendar/curly";
import { backend } from "@/services";
import { openAddress } from "@/shared/openWeb";
import { ITEMS_MAX, TEAM_PAGE_COPY as COPY, deleteQuestion, movedOrder, notDeleted, notOpened, type TeamPageItem } from "@/shared/teamPage";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Icon } from "@/ui/Icon";
import { readOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { LinkedText } from "./LinkedText";

const ROUTE = "/g/[groupId]/group/serving/[teamId]";

function NotLoaded({ message, onRetry, testID }: { message: string; onRetry: () => void; testID: string }) {
  const colors = useColors();
  return (
    <Card accessibilityRole="alert" testID={testID}>
      <Text variant="callout" color={colors.muted}>
        {curly(message)}
      </Text>
      <Button kind="secondary" label="Try again" onPress={onRetry} />
    </Card>
  );
}

/**
 * A team's About, and its links and PDFs. A reader sees the sections that hold
 * something; someone who can change the page always sees both.
 */
export function TeamReading({
  teamId,
  canEdit,
  reread = 0,
  onChanged,
}: {
  teamId: string;
  canEdit: boolean;
  reread?: number;
  /** Told after a change made here, for the page around it to read again. */
  onChanged?: () => void;
}) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh, updateData } = useLoad(() => backend.teamReading(viewer, teamId), [group.groupId, teamId], ROUTE);
  const pulled = useRef(reread);
  useEffect(() => {
    if (pulled.current === reread) return;
    pulled.current = reread;
    refresh();
  });
  // Each form says so as it saves, and so does each change made here.
  useServingChanges(refresh);
  const [busy, setBusy] = useState(false);

  if (state.status === "loading") return null;
  const { about, items } = state.status === "ready" ? state.data : { about: null, items: null };
  const full = !!items && items.length >= ITEMS_MAX;

  const editAbout = () =>
    router.push({ pathname: `/g/${group.groupId}/group/serving/team-about`, params: { teamId } } as Href);
  const itemForm = (params: { kind: "link" | "pdf" | "title"; itemId?: string; title?: string }) =>
    router.push({ pathname: `/g/${group.groupId}/group/serving/team-item`, params: { teamId, ...params } } as Href);

  const say = (message: string) => Alert.alert(...alertWords(curly(message), undefined, COPY.files), undefined, { cancelable: true });

  async function openLink(name: string, address: string | null) {
    if (!address || !(await openAddress(address))) say(notOpened(name));
  }

  async function open(item: TeamPageItem) {
    if (item.kind === "link") return openLink(item.title, item.url);
    // Asked for at the tap, so no address outlives a delete.
    await openLink(item.title, await backend.teamPdfAddress(teamId, item.id).catch(() => null));
  }

  /** `apply` shows the change at once, so the next one never starts from the list as it was. */
  async function change(write: Promise<WriteResult>, failed: string, apply: (items: TeamPageItem[]) => TeamPageItem[]): Promise<boolean> {
    setBusy(true);
    const result = await write.catch((): WriteResult => ({ ok: false, message: failed }));
    if (result.ok) updateData((shown) => (shown.items ? { ...shown, items: apply(shown.items) } : shown));
    setBusy(false);
    if (!result.ok) {
      say(result.message);
      // Another editor may have changed the list first.
      refresh();
      return false;
    }
    publishServingChange();
    onChanged?.();
    return true;
  }

  function remove(item: TeamPageItem) {
    Alert.alert(...alertWords(deleteQuestion(item.title), undefined, COPY.delete), [
      { text: COPY.cancel, style: "cancel" },
      {
        text: COPY.delete,
        style: "destructive",
        onPress: () =>
          void change(backend.teamDeleteItem(item), notDeleted(item.title), (shown) => shown.filter((i) => i.id !== item.id)),
      },
    ], { cancelable: true });
  }

  function more(item: TeamPageItem, index: number, list: TeamPageItem[]) {
    if (busy) return;
    const move = async (by: -1 | 1) => {
      const order = movedOrder(list.map((i) => i.id), item.id, by);
      // An item another editor just added is in no order sent from here: it stays last, as on the server.
      const place = ({ id }: TeamPageItem) => (order.includes(id) ? order.indexOf(id) : order.length);
      const moved = await change(backend.teamReorderItems(teamId, order), COPY.orderNotSaved, (shown) =>
        [...shown].sort((a, b) => place(a) - place(b)),
      );
      if (moved) readOutOnAndroid(`${item.title}, ${order.indexOf(item.id) + 1} of ${order.length}`);
    };
    const actions = [
      { label: COPY.editTitle, run: () => itemForm({ kind: "title", itemId: item.id, title: item.title }) },
      ...(index > 0 ? [{ label: COPY.moveUp, run: () => void move(-1) }] : []),
      ...(index < list.length - 1 ? [{ label: COPY.moveDown, run: () => void move(1) }] : []),
      { label: COPY.delete, run: () => remove(item) },
    ];
    showActionSheet(
      {
        title: item.title,
        options: [...actions.map((a) => a.label), COPY.cancel],
        destructiveButtonIndex: actions.length - 1,
        cancelButtonIndex: actions.length,
      },
      (chosen) => actions[chosen]?.run(),
    );
  }

  return (
    <>
      {canEdit || !about || about.text ? (
        <View style={styles.section} testID="team-about">
          <Text variant="heading">{COPY.about}</Text>
          {!about ? <NotLoaded message={COPY.aboutNotLoaded} onRetry={reload} testID="team-about-failed" /> : null}
          {about?.text ? (
            <Card>
              <LinkedText text={about.text} onOpen={({ text, href }) => void openLink(text, href)} />
            </Card>
          ) : null}
          {canEdit ? <Button kind="secondary" label={COPY.editAbout} disabled={!about} onPress={editAbout} testID="team-about-edit" /> : null}
        </View>
      ) : null}
      {canEdit || !items || items.length > 0 ? (
        <View style={styles.section} testID="team-files">
          <Text variant="heading">{COPY.files}</Text>
          {!items ? <NotLoaded message={COPY.filesNotLoaded} onRetry={reload} testID="team-files-failed" /> : null}
          {items && items.length > 0 ? (
            <RowGroup>
              {items.map((item, index) => (
                <Row
                  key={item.id}
                  icon={item.kind === "link" ? "link" : "document"}
                  label={item.title}
                  accessibilityHint={item.kind === "link" ? "Opens the link" : "Opens the PDF"}
                  onPress={() => void open(item)}
                  testID={`team-item-${index + 1}`}
                  action={canEdit ? { label: `More actions for ${item.title}`, onPress: () => more(item, index, items) } : undefined}
                  trailing={
                    canEdit ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`More actions for ${item.title}`}
                        disabled={busy}
                        onPress={() => more(item, index, items)}
                        style={({ pressed }) => [styles.more, pressed && styles.pressed]}
                        testID={`team-item-more-${index + 1}`}
                      >
                        <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
                      </Pressable>
                    ) : undefined
                  }
                />
              ))}
            </RowGroup>
          ) : null}
          {canEdit && items && items.length === 0 ? (
            <Text variant="callout" color={colors.muted}>
              {COPY.empty}
            </Text>
          ) : null}
          {canEdit && full ? (
            <Text variant="callout" color={colors.muted}>
              {COPY.full}
            </Text>
          ) : null}
          {canEdit ? (
            <AdaptiveRow style={styles.buttons} wrap>
              <Button kind="secondary" label={COPY.addLink} disabled={!items || full} onPress={() => itemForm({ kind: "link" })} testID="team-add-link" />
              <Button kind="secondary" label={COPY.addPdf} disabled={!items || full} onPress={() => itemForm({ kind: "pdf" })} testID="team-add-pdf" />
            </AdaptiveRow>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  buttons: { gap: space.md },
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
