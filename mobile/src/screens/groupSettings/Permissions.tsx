import { Redirect, Stack, useFocusEffect, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors } from "@/theme/tokens";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice, type NoticeMessage } from "./Notice";
import { permissionsChanges, permissionsSaved } from "./peopleChanges";
import { FreshPermissionsEditor, PERMISSIONS_ROUTE } from "./PermissionsEditor";
import { sourcesDetail, splitPeople } from "./permissionsList";
import { opensSection } from "./sections";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

const NEW = "new";

/** Permissions: who holds which, each opening the editor, and Give permissions for anyone without. */
export function Permissions() {
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const allowed = opensSection(group, "leader");
  const { state, reload, refresh, refreshing, reread } = useKeptLoad(
    "groupPermissions",
    () => (allowed ? backend.groupPermissions(viewer, group.groupId) : Promise.resolve([])),
    [group.groupId, allowed],
    PERMISSIONS_ROUTE,
  );
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const editor = `/g/${group.groupId}/group/settings/permission`;
  // Counts each opening, so a save that finishes after its editor was closed and the same person
  // opened again does not close the new editor.
  const [opening, setOpening] = useState(0);
  const latestOpening = useRef(opening);
  useEffect(() => {
    latestOpening.current = opening;
  });
  const selection = useSelection<string>((id) => (id === NEW ? editor : { pathname: editor, params: { id } }) as Href);

  // Back from the editor, its message shows.
  useFocusEffect(
    useCallback(() => {
      const show = () => {
        const saved = permissionsSaved.take(group.groupId);
        if (saved) setNotice({ ok: true, message: saved });
        return saved !== null;
      };
      show();
      // A save can also finish after the leader has already come back here.
      return permissionsChanges.subscribe(() => {
        if (show()) reread();
      });
    }, [group.groupId, reread]),
  );

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const people = state.status === "ready" ? splitPeople(state.data) : null;
  const open = (id: string) => {
    setNotice(null);
    if (id !== selection.selected) setOpening((n) => n + 1);
    selection.open(id);
  };
  const openId = selection.selected;

  return (
    <>
      <Stack.Screen options={{ title: "Permissions" }} />
      {Platform.OS === "android" ? (
        people && people.candidates.length > 0 ? <AddFab label="Give permissions" onPress={() => open(NEW)} /> : null
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Give permissions" hidden={!people || people.candidates.length === 0} onPress={() => open(NEW)} />
        </Stack.Toolbar>
      )}
      <Screen onRefresh={refresh} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          {`Give members parts of a leader's job in ${group.name}. Leaders have every permission, and a team can give its members some.`}
        </Text>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading rows={2} label="Loading permissions" /> : null}
        {state.status === "failed" ? <Failed what="permissions" reference={state.reference} onRetry={reload} /> : null}
        {people ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a person to change their permissions."
            list={
              people.holders.length === 0 ? (
                <Empty
                  message="No one has permissions yet."
                  action={people.candidates.length > 0 ? { label: "Give permissions", onPress: () => open(NEW) } : undefined}
                />
              ) : (
                <RowGroup title="People with permissions">
                  {people.holders.map((person) => (
                    <Row
                      key={person.id}
                      label={person.name}
                      detail={sourcesDetail(person)}
                      selected={selection.selected === person.id}
                      onPress={() => open(person.id)}
                      accessibilityHint="Opens their permissions"
                      testID={`permissions-${person.id}`}
                    />
                  ))}
                </RowGroup>
              )
            }
            detail={
              openId ? (
                <DetailPane>
                  <FreshPermissionsEditor
                    key={`${openId}:${opening}`}
                    id={openId === NEW ? null : openId}
                    onSaved={() => {
                      setNotice({ ok: true, message: "Permissions saved." });
                      // Another editor may have been opened while this save ran.
                      if (latestOpening.current === opening) selection.clearIf(openId);
                      reread();
                    }}
                    onFailed={reread}
                    onCancel={selection.clear}
                  />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
