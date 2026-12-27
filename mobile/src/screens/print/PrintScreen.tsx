import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import type { NameCardStyle } from "@/shared/nameCardsHtml";
import {
  BOTH_SIDES,
  BOTH_SIDES_HELP,
  CONTACT_LIST,
  FOLD_IN_HALF,
  FOLD_IN_HALF_HELP,
  GROUPS_HEADING,
  NAME_CARDS,
  NAME_CARDS_INCLUDE_HIDDEN,
  PRINT_LABEL,
  WITH_PHOTOS,
  WITHOUT_PHOTOS,
  canPrint,
  nameCardsMessage,
  printMessage,
  type PrintStatus,
} from "@/shared/printFlow";
import { colors, MIN_TARGET, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { useWide } from "@/ui/ListDetail";
import { RowGroup, rowAccessibilityLabel } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { printContactList } from "./printContactList";
import { printNameCards } from "./printNameCards";

const WHAT_TO_PRINT = [
  { value: "contact-list", label: CONTACT_LIST },
  { value: "name-cards", label: NAME_CARDS },
] as const;
const CARD_STYLES: { value: NameCardStyle; label: string; help: string }[] = [
  { value: "fold", label: FOLD_IN_HALF, help: FOLD_IN_HALF_HELP },
  { value: "both-sides", label: BOTH_SIDES, help: BOTH_SIDES_HELP },
];
const PHOTO_CHOICES = [
  { value: true, label: WITH_PHOTOS, testID: "print-with-photos" },
  { value: false, label: WITHOUT_PHOTOS, testID: "print-without-photos" },
] as const;

const ICON = 24;
const NESTED = space.lg + ICON + space.md;

function Choice({
  kind,
  label,
  detail,
  nested = false,
  chosen,
  disabled,
  onPress,
  testID,
}: {
  kind: "checkbox" | "radio";
  label: string;
  detail?: string;
  /** Set in under the row it belongs to. */
  nested?: boolean;
  chosen: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const icon = kind === "checkbox" ? (chosen ? "checkboxChecked" : "checkbox") : chosen ? "checkCircleFilled" : "circle";
  return (
    <Pressable
      testID={testID}
      accessibilityRole={kind}
      accessibilityLabel={rowAccessibilityLabel(label, null, detail)}
      accessibilityState={kind === "checkbox" ? { checked: chosen, disabled } : { selected: chosen, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, nested && styles.nested, (pressed || disabled) && styles.dim]}
    >
      <Icon name={icon} size={ICON} tintColor={chosen ? colors.clayText : colors.muted} />
      <View style={styles.label}>
        <Text variant="body">{label}</Text>
        {detail ? (
          <Text variant="callout" color={colors.muted}>
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * The print screen: what to print, which of the member's groups, and photos or not, or the name
 * cards' style. Print reads the people once, makes the PDF and opens the share sheet. Every failure
 * is a message here that keeps the choices.
 */
export function PrintScreen() {
  const router = useRouter();
  const { viewer, group } = useGroup();
  const { groups } = useMember();
  const wide = useWide();
  const [what, setWhat] = useState<(typeof WHAT_TO_PRINT)[number]["value"]>("contact-list");
  const [chosen, setChosen] = useState<string[]>([group.groupId]);
  const [withPhotos, setWithPhotos] = useState(true);
  const [cardStyle, setCardStyle] = useState<NameCardStyle>("fold");
  const [status, setStatus] = useState<PrintStatus>("idle");
  const running = useRef(false);

  // The current group first, then the member's other groups; never the whole church.
  const offered = [group, ...groups.filter((g) => g.groupId !== group.groupId)];
  const busy = status === "making";
  const message = (what === "name-cards" ? nameCardsMessage : printMessage)(status, chosen.length);

  // Runs once the PDF exists: the share sheet over this screen may stay open a long time.
  const made = () => setStatus("idle");
  const unread = (failure: "network" | "failed"): PrintStatus => (failure === "network" ? "offline" : "failed");

  async function makeContactList(): Promise<PrintStatus> {
    const read = await backend.contactList(viewer, group.groupId, chosen, withPhotos);
    if (!read.ok) return unread(read.failure);
    if (read.list.entries.length === 0) return "empty";
    return (await printContactList(read.list, withPhotos, made)) ? "idle" : "failed";
  }

  async function makeNameCards(): Promise<PrintStatus> {
    const read = await backend.nameCards(viewer, group.groupId, chosen);
    if (!read.ok) return unread(read.failure);
    if (read.cards.length === 0) return "empty";
    return (await printNameCards(read.cards, cardStyle, made)) ? "idle" : "failed";
  }

  async function print() {
    if (running.current || chosen.length === 0) return;
    running.current = true;
    setStatus("making");
    try {
      setStatus(await (what === "name-cards" ? makeNameCards() : makeContactList()));
    } catch {
      setStatus("failed");
    } finally {
      running.current = false;
    }
  }

  const done = (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => router.back()}>
        Done
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );

  // The Android app offers no Print item; a link typed by hand lands on an empty page.
  if (Platform.OS !== "ios")
    return (
      <>
        <Stack.Screen options={{ title: PRINT_LABEL }} />
        {done}
        <Screen>{null}</Screen>
      </>
    );

  return (
    <>
      <Stack.Screen options={{ title: PRINT_LABEL, gestureEnabled: !busy }} />
      {done}
      <Screen wide={wide}>
        <View style={[styles.sections, wide && styles.sectionsWide]}>
          <View style={wide && styles.section}>
            <RowGroup title="What to print">
              {WHAT_TO_PRINT.map((option) => (
                <Choice
                  key={option.value}
                  kind="radio"
                  label={option.label}
                  chosen={what === option.value}
                  disabled={busy}
                  onPress={() => {
                    setStatus("idle");
                    setWhat(option.value);
                  }}
                  testID={`print-what-${option.value}`}
                />
              ))}
              {what === "name-cards" ? (
                <>
                  <Text variant="callout" color={colors.muted} style={styles.note}>
                    {NAME_CARDS_INCLUDE_HIDDEN}
                  </Text>
                  {CARD_STYLES.map((option) => (
                    <Choice
                      key={option.value}
                      kind="radio"
                      nested
                      label={option.label}
                      detail={option.help}
                      chosen={cardStyle === option.value}
                      disabled={busy}
                      onPress={() => {
                        setStatus("idle");
                        setCardStyle(option.value);
                      }}
                      testID={`print-style-${option.value}`}
                    />
                  ))}
                </>
              ) : null}
            </RowGroup>
          </View>
          <View style={wide && styles.section}>
            <RowGroup title={GROUPS_HEADING}>
              {offered.map((g) => (
                <Choice
                  key={g.groupId}
                  kind="checkbox"
                  label={g.name}
                  chosen={chosen.includes(g.groupId)}
                  disabled={busy}
                  onPress={() => {
                    setStatus("idle");
                    setChosen((ids) => (ids.includes(g.groupId) ? ids.filter((id) => id !== g.groupId) : [...ids, g.groupId]));
                  }}
                  testID={`print-group-${g.groupId}`}
                />
              ))}
            </RowGroup>
          </View>
          {what === "contact-list" ? (
            <View style={wide && styles.section}>
              <RowGroup title="Photos">
                {PHOTO_CHOICES.map((option) => (
                  <Choice
                    key={option.testID}
                    kind="radio"
                    label={option.label}
                    chosen={withPhotos === option.value}
                    disabled={busy}
                    onPress={() => {
                      setStatus("idle");
                      setWithPhotos(option.value);
                    }}
                    testID={option.testID}
                  />
                ))}
              </RowGroup>
            </View>
          ) : null}
        </View>
        <View style={[styles.action, wide && styles.actionWide]}>
          <Button label={PRINT_LABEL} busy={busy} disabled={!canPrint(status, chosen.length)} onPress={() => void print()} testID="print-button" />
          {message ? (
            <Text
              variant="callout"
              color={message.kind === "error" ? colors.danger : colors.muted}
              accessibilityRole={message.kind === "error" ? "alert" : undefined}
              accessibilityLiveRegion="polite"
              testID="print-message"
            >
              {message.text}
            </Text>
          ) : null}
        </View>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  sections: { gap: space.xl },
  sectionsWide: { flexDirection: "row", alignItems: "flex-start" },
  section: { flex: 1 },
  choice: {
    minHeight: MIN_TARGET + 8,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  // Wraps inside the row, so a long group name grows the row instead of leaving it.
  label: { flexShrink: 1, gap: space.xs },
  // Level with the labels above, past their icon.
  nested: { paddingLeft: NESTED },
  note: { paddingLeft: NESTED, paddingRight: space.lg, paddingVertical: space.md },
  dim: { opacity: 0.7 },
  action: { gap: space.md, marginTop: space.xl },
  actionWide: { alignItems: "flex-start" },
});
