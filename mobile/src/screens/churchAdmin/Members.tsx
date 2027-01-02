import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { SearchBarCommands } from "react-native-screens";

import { useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { ROLE_LABELS, ROLE_OPTIONS } from "@/shared/memberRoles";
import {
  filterMemberRows,
  memberActions,
  STATUS_LABELS,
  statusCounts,
  toMemberRows,
  type MemberRow,
  type MemberStatus,
  type RoleFilter,
  type StatusFilter,
} from "@/shared/memberRows";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { AddFab } from "@/ui/AddFab";

import { AdminOnly } from "./AdminOnly";
import { deleteMemberHref } from "./DeleteAccountReview";
import { confirmRoleChange } from "./memberActions";
import { useExportMembers } from "./exportMembers";
import { editMemberHref, MemberDetail, memberHref } from "./MemberDetail";
import { memberNotice } from "./memberNotice";
import { useSearchColors } from "./useSearchColors";

const ROUTE = "/profile/admin/members";

const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [{ value: "all", label: "All roles" }, ...ROLE_OPTIONS];

const STATUS_TABS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  ...(Object.keys(STATUS_LABELS) as MemberStatus[]).map((value) => ({ value, label: STATUS_LABELS[value] })),
];

/** A row's second line: the address, then the role or, for someone without one, their status. */
function rowDetail(row: MemberRow): string {
  const standing = row.role ? ROLE_LABELS[row.role] : row.status ? STATUS_LABELS[row.status] : null;
  return [row.email, standing, row.role && row.status ? STATUS_LABELS[row.status] : null].filter(Boolean).join(" · ");
}

function MemberLine({
  row,
  selected,
  onOpen,
  onMenu,
}: {
  row: MemberRow;
  selected: boolean;
  onOpen: (() => void) | null;
  /** Null when the row offers nothing, as an invite does. */
  onMenu: (() => void) | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  const detail = rowDetail(row);
  const text = (
    <View style={styles.text}>
      <Text variant="body">{row.name}</Text>
      {detail ? (
        <Text variant="caption" color={colors.muted}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
  return (
    <AdaptiveRow style={[styles.row, selected && styles.selected]}>
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={detail ? `${row.name}, ${detail}` : row.name}
          accessibilityState={{ selected }}
          accessibilityHint={onMenu ? "Touch and hold for more actions" : undefined}
          onPress={onOpen}
          onLongPress={onMenu ?? undefined}
          style={({ pressed }) => [styles.open, pressed && styles.pressed]}
          testID={`member-${row.key}`}
        >
          {text}
        </Pressable>
      ) : (
        <View style={styles.open} testID={`member-${row.key}`}>
          {text}
        </View>
      )}
      {onMenu ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`More actions for ${row.name}`}
          onPress={onMenu}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
          testID={`member-menu-${row.key}`}
        >
          <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
        </Pressable>
      ) : null}
    </AdaptiveRow>
  );
}

function List() {
  const colors = useColors();
  const styles = useStyles();
  const toolbarIcon = useToolbarIcon();
  const searchColors = useSearchColors();
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.churchPeople(viewer), [viewer.userId], ROUTE);
  const [query, setQuery] = useState("");
  // The native field keeps its text unless told; "Clear search" clears both.
  const searchBar = useRef<SearchBarCommands>(null);
  const clearSearch = () => {
    searchBar.current?.clearText();
    setQuery("");
  };
  const [role, setRole] = useState<RoleFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  // Pulling the page, or a change made beside it, also rereads the member open beside the list.
  const [pulls, setPulls] = useState(0);
  const selection = useSelection<string>((id) => memberHref(id));
  const { exporting, run: exportMembers } = useExportMembers();

  // A role or profile changed on a member's own page shows here once the list is back in front.
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      // A deletion begun from Groups lands on a fresh list, so its result is taken on the first focus too.
      const left = memberNotice.take();
      if (left) {
        setNotice(left);
        selection.clear();
      }
      if (shown.current) again.current();
      shown.current = true;
      // selection.clear keeps one identity.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const data = state.status === "ready" ? state.data : null;
  const rows = useMemo(() => (data ? toMemberRows(data.members, data.invited) : []), [data]);
  // A pending row's status hides whether they can sign in, which the delete wording turns on.
  const withoutLogin = useMemo(() => new Set(data?.members.filter((m) => m.has_login === false).map((m) => m.id)), [data]);
  const counts = statusCounts(rows, { query, role });
  const visible = filterMemberRows(rows, { query, role, status });
  const searching = query.trim() !== "";
  const filtering = role !== "all" || status !== "all";

  function chooseRoleFilter() {
    showActionSheet(
      { title: "Role", options: [...ROLE_FILTERS.map((f) => f.label), "Cancel"], cancelButtonIndex: ROLE_FILTERS.length },
      (index) => {
        const chosen = ROLE_FILTERS[index];
        if (chosen) setRole(chosen.value);
      },
    );
  }

  function openMenu(row: MemberRow) {
    const id = row.profileId;
    if (!id) return;
    const actions = memberActions(row, viewer.userId);
    const choices = [
      ...(actions.includes("edit") ? [{ label: "Edit", run: () => router.push(editMemberHref(id)) }] : []),
      ...(actions.includes("pending")
        ? [
            {
              label: "Move to pending",
              destructive: true,
              run: () =>
                confirmRoleChange(
                  { name: row.name, role: row.role ?? "pending" },
                  "pending",
                  () => backend.setChurchRole(viewer, id, "pending"),
                  (result) => {
                    setNotice(result.ok ? { ok: true, message: "Role changed." } : { ok: false, message: result.message });
                    if (result.ok || result.changed) {
                      refresh();
                      setPulls((n) => n + 1);
                    }
                  },
                ),
            },
          ]
        : []),
      ...(actions.includes("delete")
        ? [
            {
              label: withoutLogin.has(id) ? "Delete member" : "Delete account",
              destructive: true,
              run: () => router.push(deleteMemberHref(id, withoutLogin.has(id))),
            },
          ]
        : []),
    ];
    if (choices.length === 0) return;
    showActionSheet(
      {
        title: row.name,
        options: [...choices.map((c) => c.label), "Cancel"],
        cancelButtonIndex: choices.length,
        destructiveButtonIndex: choices.findIndex((c) => "destructive" in c),
      },
      (index) => choices[index]?.run(),
    );
  }

  function clearFilters() {
    setQuery("");
    setRole("all");
    setStatus("all");
  }

  const list = data ? (
    <View style={styles.list}>
      <Segmented
        options={STATUS_TABS.map((tab) => ({ value: tab.value, label: `${tab.label} (${counts[tab.value]})` }))}
        value={status}
        onChange={setStatus}
      />
      <AdaptiveRow style={styles.filterBar}>
        <Text variant="callout" color={colors.muted} style={adaptiveText} accessibilityLiveRegion="polite">
          {searching || filtering ? `${visible.length} of ${rows.length} members` : ""}
        </Text>
        <Button
          kind="secondary"
          label={ROLE_FILTERS.find((f) => f.value === role)!.label}
          accessibilityLabel={`Role: ${ROLE_FILTERS.find((f) => f.value === role)!.label}`}
          accessibilityHint="Shows only the members with this role"
          onPress={chooseRoleFilter}
          testID="members-role-filter"
        />
      </AdaptiveRow>
      {visible.length === 0 ? (
        rows.length === 0 ? (
          <Empty message="No members yet." />
        ) : filtering ? (
          <Empty message="No members match those filters." action={{ label: "Clear filters", onPress: clearFilters }} />
        ) : (
          <Empty message="No members match that search." action={{ label: "Clear search", onPress: clearSearch }} />
        )
      ) : (
        <RowGroup>
          {visible.map((row) => {
            const id = row.profileId;
            return (
              <MemberLine
                key={row.key}
                row={row}
                selected={!!id && selection.selected === id}
                onOpen={id ? () => selection.open(id) : null}
                onMenu={id && memberActions(row, viewer.userId).length > 0 ? () => openMenu(row) : null}
              />
            );
          })}
        </RowGroup>
      )}
    </View>
  ) : null;

  return (
    <>
      <Stack.Screen
        options={{
          title: "Members",
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "Name or email",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
            ref: searchBar,
          },
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon={toolbarIcon("share")}
          accessibilityLabel="Export members"
          disabled={exporting}
          onPress={() => void exportMembers()}
        />
        {Platform.OS === "android" ? null : (
          <Stack.Toolbar.Menu icon={toolbarIcon("add")} accessibilityLabel="Add">
            <Stack.Toolbar.MenuAction icon={toolbarIcon("email")} onPress={() => router.push("/profile/admin/invite" as Href)}>
              Invite member
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon={toolbarIcon("document")} onPress={() => router.push("/profile/admin/import" as Href)}>
              Import members
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        )}
      </Stack.Toolbar>
      {Platform.OS === "android" ? (
        <AddFab
          label="Add"
          choices={[
            { label: "Invite member", onPress: () => router.push("/profile/admin/invite" as Href) },
            { label: "Import members", onPress: () => router.push("/profile/admin/import" as Href) },
          ]}
        />
      ) : null}
      <Screen
        onRefresh={() => {
          refresh();
          setPulls((n) => n + 1);
        }}
        refreshing={refreshing}
        wide={selection.wide}
      >
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading members" /> : null}
        {state.status === "failed" ? <Failed what="members" reference={state.reference} onRetry={reload} /> : null}
        {list ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a member to see their role."
            list={list}
            detail={
              selection.selected ? (
                <DetailPane>
                  <MemberDetail key={selection.selected} memberId={selection.selected} onChanged={refresh} reread={pulls} />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}

/** Everyone in the church and the invites still waiting on a sign-up, found by name or email. */
export function Members() {
  return (
    <AdminOnly>
      <List />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    list: { gap: space.md },
    filterBar: { alignItems: "center", gap: space.sm },
    row: {
      minHeight: MIN_TARGET + 8,
      alignItems: "center",
      gap: space.sm,
      paddingLeft: space.lg,
      paddingRight: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    selected: { backgroundColor: colors.panel },
    open: { ...adaptiveText, minHeight: MIN_TARGET, justifyContent: "center", paddingVertical: space.md },
    text: { gap: 2 },
    more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.6 },
  }),
);
