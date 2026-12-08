import { useFocusEffect } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useRef } from "react";
import { StyleSheet } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { ChurchToDoRow } from "@/screens/churchAdmin/ChurchToDoRow";
import { useRequestsWaiting } from "@/screens/churchAdmin/useRequestsWaiting";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Failed } from "@/ui/States";
import { Text } from "@/ui/Text";

import type { HomeOpen } from "./groupHome";
import { TODO_ICONS, toDoTarget } from "./toDoRows";

/**
 * Home's To do: what is waiting on the viewer, each row opening where it is done. It reads on its own,
 * so a failure leaves the rest of Home standing; with nothing waiting it shows nothing.
 */
export function ToDo({ refreshing = false, onOpen }: { refreshing?: boolean; onOpen: (target: HomeOpen) => void }) {
  const { viewer, group } = useGroup();
  const { state, reload, refresh } = useLoad(
    () => backend.groupToDo(viewer, group),
    [group.groupId, group.isLeader],
    "/g/[groupId]",
  );
  // Read on its own, for church admins only: a failed count shows no row rather than a wrong number.
  const churchWaiting = useRequestsWaiting(viewer, refreshing);
  const church = churchWaiting ? <ChurchToDoRow waiting={churchWaiting} onOpen={onOpen} /> : null;
  useEffect(() => {
    if (refreshing) refresh();
  }, [refreshing, refresh]);
  // A request approved or a date set elsewhere is gone by the time Home is back in front.
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) refresh();
      shown.current = true;
    }, [refresh]),
  );
  // A draft is published in the in-app browser, and Home stays in front beneath it.
  const openRow = (target: HomeOpen) => {
    if ("web" in target) void openWeb(target.web).then(() => refresh());
    else onOpen(target);
  };
  if (state.status === "loading") return null;
  if (state.status === "failed") {
    return (
      <>
        <Text variant="heading" style={styles.head}>
          To do
        </Text>
        {church ? <RowGroup>{church}</RowGroup> : null}
        <Failed what="your to do list" reference={state.reference} onRetry={reload} />
      </>
    );
  }
  if (state.data.length === 0 && !church) return null;
  return (
    <>
      <Text variant="heading" style={styles.head}>
        To do
      </Text>
      <RowGroup>
        {church}
        {state.data.map((row) => (
          <Row
            key={row.key}
            label={row.title}
            detail={row.detail}
            leading={<SymbolView name={TODO_ICONS[row.kind]} size={22} tintColor={colors.clayText} />}
            onPress={() => openRow(toDoTarget(row, group.groupId))}
            testID={`todo-${row.key}`}
          />
        ))}
      </RowGroup>
    </>
  );
}

const styles = StyleSheet.create({
  head: { marginTop: space.sm },
});
