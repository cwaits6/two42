import { Stack } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { Pressable, StyleSheet } from "react-native";

import type { PrayerWallRow } from "@/data/types";
import { colors, MIN_TARGET } from "@/theme/tokens";

import { canDeleteRequest, canMarkAnswered } from "./prayerRules";

const answeredLabel = (request: PrayerWallRow) => (request.is_answered ? "Answered" : "Mark answered");

/**
 * Mark answered for the request's author and Delete request for whoever may
 * delete it: a `…` menu in the header on the request's own page, or a `…`
 * button on the request shown beside the list. Nothing for anyone else.
 */
export function PrayerActions({
  request,
  placement,
  onToggleAnswered,
  onDelete,
}: {
  request: PrayerWallRow;
  placement: "header" | "inline";
  onToggleAnswered: () => void;
  onDelete: () => void;
}) {
  const toolbarIcon = useToolbarIcon();
  const answers = canMarkAnswered(request);
  const deletes = canDeleteRequest(request);
  if (!answers && !deletes) return null;

  if (placement === "header") {
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="Request actions">
          {answers ? (
            <Stack.Toolbar.MenuAction icon={toolbarIcon("checkCircle")} isOn={request.is_answered} onPress={onToggleAnswered}>
              {answeredLabel(request)}
            </Stack.Toolbar.MenuAction>
          ) : null}
          {deletes ? (
            <Stack.Toolbar.MenuAction icon={toolbarIcon("delete")} destructive onPress={onDelete}>
              Delete request
            </Stack.Toolbar.MenuAction>
          ) : null}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    );
  }

  const options = [...(answers ? [answeredLabel(request)] : []), ...(deletes ? ["Delete request"] : []), "Cancel"];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Request actions"
      onPress={() =>
        showActionSheet(
          { options, destructiveButtonIndex: deletes ? options.length - 2 : undefined, cancelButtonIndex: options.length - 1 },
          (index) => {
            if (options[index] === "Delete request") onDelete();
            else if (answers && index === 0) onToggleAnswered();
          },
        )
      }
      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
      testID="prayer-actions"
    >
      <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
