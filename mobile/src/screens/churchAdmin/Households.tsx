import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SearchBarCommands } from "react-native-screens";
import { Platform } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { displayName } from "@/shared/names";
import { formatPhone } from "@/shared/sanitize";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { HouseholdDetail } from "./HouseholdDetail";
import { householdNotice } from "./householdNotice";
import { addressLine, searchHouseholds } from "./householdRules";
import { useSearchColors } from "./useSearchColors";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

const ROUTE = "/profile/admin/households";

export const householdHref = (id: string) => `/profile/admin/households/${id}` as Href;
export const ADD_HOUSEHOLD_HREF = "/profile/admin/households/form" as Href;

function countLine(shown: number, total: number, searching: boolean): string {
  if (searching) return `${shown} of ${total} households`;
  return total === 1 ? "1 household" : `${total} households`;
}

function List() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const searchColors = useSearchColors();
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.adminHouseholds(viewer), [viewer.userId], ROUTE);
  const [query, setQuery] = useState("");
  // The native field keeps its text unless told; "Clear search" clears both.
  const searchBar = useRef<SearchBarCommands>(null);
  const clearSearch = () => {
    searchBar.current?.clearText();
    setQuery("");
  };
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  // Pulling the page, or a change made on a form above it, also rereads the household open beside the list.
  const [pulls, setPulls] = useState(0);
  const selection = useSelection<string>(householdHref);

  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const left = householdNotice.take();
      if (left) setNotice(left);
      if (shown.current) {
        again.current();
        setPulls((n) => n + 1);
      }
      shown.current = true;
    }, []),
  );

  const households = state.status === "ready" ? state.data : null;
  const searching = query.trim() !== "";
  const visible = households ? searchHouseholds(households, query) : [];
  const add = () => router.push(ADD_HOUSEHOLD_HREF);

  const list = households ? (
    households.length === 0 ? (
      <Empty message="No households yet." action={{ label: "Add household", onPress: add }} />
    ) : (
      <>
        <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite">
          {countLine(visible.length, households.length, searching)}
        </Text>
        {visible.length === 0 ? (
          <Empty message="No households match that search." action={{ label: "Clear search", onPress: clearSearch }} />
        ) : (
          <RowGroup>
            {visible.map((h) => (
              <Row
                key={h.id}
                label={h.family_name}
                detail={
                  [
                    addressLine(h),
                    h.phone_home ? formatPhone(h.phone_home) : null,
                    h.members.length ? h.members.map(displayName).join(", ") : "No members",
                  ]
                    .filter(Boolean)
                    .join(" · ") || null
                }
                selected={selection.selected === h.id}
                onPress={() => selection.open(h.id)}
                testID={`household-${h.id}`}
              />
            ))}
          </RowGroup>
        )}
      </>
    )
  ) : null;

  return (
    <>
      <Stack.Screen
        options={{
          title: "Households",
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "Household, member or address",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
            ref: searchBar,
          },
        }}
      />
      {Platform.OS === "android" ? (
        <AddFab label="Add household" onPress={add} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add household" onPress={add} />
        </Stack.Toolbar>
      )}
      <Screen
        onRefresh={() => {
          refresh();
          setPulls((n) => n + 1);
        }}
        refreshing={refreshing}
        wide={selection.wide}
      >
        <Text variant="callout" color={colors.muted}>
          People who live together share an address and home phone in the directory.
        </Text>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading households" /> : null}
        {state.status === "failed" ? <Failed what="households" reference={state.reference} onRetry={reload} /> : null}
        {list ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a household to see who is in it."
            list={list}
            detail={
              selection.selected ? (
                <DetailPane>
                  <HouseholdDetail
                    key={selection.selected}
                    householdId={selection.selected}
                    reread={pulls}
                    onChanged={refresh}
                    onNotice={setNotice}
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

/** Every household in the church, found by name, member or address. */
export function Households() {
  return (
    <AdminOnly>
      <List />
    </AdminOnly>
  );
}
