import { Redirect, Stack, useFocusEffect, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { Notice, type NoticeMessage } from "./Notice";
import { permissionsChanges, permissionsSaved } from "./peopleChanges";
import { PERMISSIONS_ROUTE, PermissionsEditor } from "./PermissionsEditor";
import { sourcesDetail, splitPeople } from "./permissionsList";
import { opensSection } from "./sections";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

const NEW = "new";

/** Permissions: who holds which, each opening the editor, and Give permissions for anyone without. */
export function Permissions() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const allowed = opensSection(group, "leader");
  const { state, reload, refresh, refreshing } = useLoad(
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
  // A new grant that partly saved leaves no one else to choose, but its editor stays to retry.
  const [failedOpening, setFailedOpening] = useState<number | null>(null);
  useEffect(() => {
    latestOpening.current = opening;
  });
  const selection = useSelection<string>((id) => (id === NEW ? editor : { pathname: editor, params: { id } }) as Href);

  // Back from the editor, its message shows and the list reads again.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const show = () => {
        const saved = permissionsSaved.take(group.groupId);
        if (saved) setNotice({ ok: true, message: saved });
        return saved !== null;
      };
      show();
      if (seen.current) refresh();
      seen.current = true;
      // A save can also finish after the leader has already come back here.
      return permissionsChanges.subscribe(() => {
        if (show()) refresh();
      });
    }, [group.groupId, refresh]),
  );

  if (!allowed) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const people = state.status === "ready" ? splitPeople(state.data) : null;
  const open = (id: string) => {
    setNotice(null);
    if (id !== selection.selected) setOpening((n) => n + 1);
    selection.open(id);
  };
  const editing = selection.selected && selection.selected !== NEW ? (people?.holders.find((p) => p.id === selection.selected) ?? null) : null;
  const showEditor = !!people && (selection.selected === NEW ? people.candidates.length > 0 || failedOpening === opening : editing !== null);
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
              showEditor && openId ? (
                <DetailPane>
                  <PermissionsEditor
                    key={`${openId}:${opening}`}
                    editing={editing}
                    candidates={people.candidates}
                    holders={people.holders}
                    onSaved={() => {
                      setNotice({ ok: true, message: "Permissions saved." });
                      // Another editor may have been opened while this save ran.
                      if (latestOpening.current === opening) selection.clearIf(openId);
                      refresh();
                    }}
                    onFailed={() => {
                      setFailedOpening(opening);
                      refresh();
                    }}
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
