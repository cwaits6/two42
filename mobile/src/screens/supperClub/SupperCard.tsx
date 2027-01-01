import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { REPLY_OPTIONS, type ReplyStatus } from "@/shared/supperLabels";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

import { addSupperToCalendar } from "./addSupperToCalendar";
import { replyCounts, type SupperCardView } from "./supperPage";
import { supperSession } from "./supperSession";

function Line({ term, value, selectable, strong }: { term: string; value: string; selectable?: boolean; strong?: boolean }) {
  const colors = useColors();
  return (
    <View>
      <Text variant="caption" color={colors.muted}>
        {term}
      </Text>
      <Text variant={strong ? "bodyStrong" : "body"} selectable={selectable}>
        {value}
      </Text>
    </View>
  );
}

function List({ title, lines }: { title: string; lines: string[] }) {
  const styles = useStyles();
  return (
    <View style={styles.list}>
      <Text variant="label">{title}</Text>
      {lines.map((line) => (
        <Text key={line}>{line}</Text>
      ))}
    </View>
  );
}

/**
 * One of the viewer's suppers: when and where, who is at the table, their replies, and the host's tools.
 * `read` is the page's loaded value; a new one means a read has landed.
 */
export function SupperCard({ card, read }: { card: SupperCardView; read: object }) {
  const colors = useColors();
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const router = useRouter();
  // Shown at once and taken back if the save is refused. The first read to land after a save
  // replaces them, even when it brings the same replies as the read before: it holds what everyone
  // answered, on this phone or another. A read landing mid-save may predate it, so it waits.
  const [answered, setAnswered] = useState<{ read: object; replies: Record<string, ReplyStatus> }>({ read, replies: {} });
  const [saving, setSaving] = useState(false);
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  }, [read]);
  if (!saving && answered.read !== read) setAnswered({ read, replies: {} });
  const replies = saving || answered.read === read ? { ...card.replies, ...answered.replies } : card.replies;
  const counts = replyCounts(card, replies);
  const base = `/g/${group.groupId}/group/supper-club`;
  const open = (page: string) => router.push(`${base}/${page}?supperId=${card.supperId}` as Href);

  async function reply(profileId: string, status: ReplyStatus) {
    if (saving) return;
    setSaving(true);
    const before = replies[profileId];
    setAnswered((a) => ({ ...a, replies: { ...a.replies, [profileId]: status } }));
    const result = await backend.supperReply(viewer, card.supperId, profileId, status);
    const now = latest.current;
    if (result.ok) {
      // A read that landed during the save already holds the earlier saved answers; only this one may be missing from it.
      setAnswered((a) => (a.read === now ? a : { read: now, replies: { [profileId]: status } }));
      setSaving(false);
      supperSession.wrote(null);
      return;
    }
    // Back to what was shown: an earlier answer saved here may not be in the page's read yet.
    // A read that landed since is newer than `before`, so it stands.
    setAnswered((a) => {
      if (a.read !== now) return { read: now, replies: {} };
      const { [profileId]: _, ...rest } = a.replies;
      return { ...a, replies: before ? { ...rest, [profileId]: before } : rest };
    });
    setSaving(false);
    supperSession.say({ kind: "error", text: result.message });
  }

  async function setHostUnavailable(value: boolean) {
    const result = await backend.supperHostUnavailable(viewer, card.supperId, value);
    if (result.ok) {
      supperSession.wrote({
        kind: "success",
        text: value ? "The leader will sort out this supper." : "You're hosting this supper.",
      });
    } else supperSession.say({ kind: "error", text: result.message });
  }

  function confirmCantHost() {
    Alert.alert(
      ...alertWords(
        "Can't host this supper?",
        "The leader is told and finds another host, moves the supper or moves the guests. Your table hears once it's sorted.",
        "Can't host",
      ),
      [
        { text: "Cancel", style: "cancel" },
        { text: "Can't host", onPress: () => void setHostUnavailable(true) },
      ],
      { cancelable: true },
    );
  }

  const brought = card.bringList?.guests.filter((g) => g.item) ?? [];

  return (
    <Card style={styles.card} testID={`supper-${card.supperId}`}>
      <View>
        <Text variant="eyebrow" color={colors.marigoldText}>
          {card.heading.toUpperCase()}
        </Text>
        <Text variant="heading">{card.when}</Text>
      </View>
      <Line term="Length" value={card.length} />
      <Line term="Host" value={card.host} />
      {card.address ? <Line term="Address" value={card.address} selectable /> : null}
      <Line term="At the table" value={card.atTable.map((p) => p.name).join(", ")} />
      {card.bringing ? <Line term="You're bringing" value={card.bringing} strong /> : null}

      {card.open
        ? card.mine.map((person) => (
            <View key={person.id} style={styles.list}>
              <Text variant="label">{person.label}</Text>
              <Segmented
                options={REPLY_OPTIONS}
                value={replies[person.id] ?? ("" as ReplyStatus)}
                disabled={saving}
                onChange={(status) => void reply(person.id, status)}
              />
            </View>
          ))
        : null}

      {card.isHost ? (
        <View style={styles.host}>
          <Text variant="bodyStrong">{counts.going}</Text>
          <Text>{counts.rest}</Text>
          {brought.length > 0 ? (
            <List title="What guests bring" lines={brought.map((g) => `${g.names}: ${g.item}`)} />
          ) : null}
          {card.foodNotes.length > 0 ? (
            <List title="Food needs" lines={card.foodNotes.map((n) => `${n.names}: ${n.notes}`)} />
          ) : null}
        </View>
      ) : null}

      {card.isHost && card.open && card.hostUnavailable ? (
        <View style={styles.host} accessibilityRole="summary">
          <Text>You said you can&apos;t host this supper. The leader will sort it out.</Text>
        </View>
      ) : null}

      {card.open ? (
        <View style={styles.actions}>
          {card.canMove ? (
            <>
              <Button kind="secondary" label="Move supper" onPress={() => open("move")} />
              <Button kind="secondary" label="Change length" onPress={() => open("length")} />
            </>
          ) : null}
          {card.bringList ? <Button kind="secondary" label="What guests bring" onPress={() => open("bring-list")} /> : null}
          {card.isHost ? (
            card.hostUnavailable ? (
              <Button kind="secondary" label="I can host after all" onPress={() => void setHostUnavailable(false)} />
            ) : (
              <Button kind="secondary" label="Can't host this supper" onPress={confirmCantHost} />
            )
          ) : null}
          <Button kind="secondary" label="Add to calendar" onPress={() => void addSupperToCalendar(card)} />
        </View>
      ) : null}
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    card: { gap: space.md },
    list: { gap: space.xs },
    host: {
      gap: space.sm,
      padding: space.md,
      borderRadius: radius.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      backgroundColor: colors.panel,
    },
    actions: { gap: space.sm },
  }),
);
