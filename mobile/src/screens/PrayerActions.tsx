import { Stack } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { useMenuColors } from "@/ui/toolbarColors";
import { Pressable, StyleSheet } from "react-native";

import type { PrayerWallRow } from "@/data/types";
import { MIN_TARGET } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { canDeleteRequest, canMarkAnswered } from "./prayerRules";

const answeredLabel = (request: PrayerWallRow) => (request.is_answered ? "Answered" : "Mark answered");

/**
 * Mark answered for the request's author, Report request for anyone else,
 * and Delete request for whoever may delete it: a `…` menu in the header on
 * the request's own page, or a `…` button on the request shown beside the list.
 */
export function PrayerActions({
  request,
  placement,
  onToggleAnswered,
  onDelete,
  onReport,
}: {
  request: PrayerWallRow;
  placement: "header" | "inline";
  onToggleAnswered: () => void;
  onDelete: () => void;
  onReport: () => void;
}) {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const menuColors = useMenuColors();
  const answers = canMarkAnswered(request);
  const deletes = canDeleteRequest(request);
  const reports = !request.mine;
  if (!answers && !deletes && !reports) return null;

  if (placement === "header") {
    return (
      <Stack.Toolbar placement="right" {...menuColors}>
        <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="Request actions">
          {answers ? (
            <Stack.Toolbar.MenuAction icon={toolbarIcon("checkCircle")} isOn={request.is_answered} onPress={onToggleAnswered}>
              {answeredLabel(request)}
            </Stack.Toolbar.MenuAction>
          ) : null}
          {reports ? (
            <Stack.Toolbar.MenuAction icon={toolbarIcon("flag")} onPress={onReport}>
              Report request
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

  const options = [
    ...(answers ? [answeredLabel(request)] : []),
    ...(reports ? ["Report request"] : []),
    ...(deletes ? ["Delete request"] : []),
    "Cancel",
  ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Request actions"
      onPress={() =>
        showActionSheet(
          { options, destructiveButtonIndex: deletes ? options.length - 2 : undefined, cancelButtonIndex: options.length - 1 },
          (index) => {
            if (options[index] === "Delete request") onDelete();
            else if (options[index] === "Report request") onReport();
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
