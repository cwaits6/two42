import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { backend } from "@/services";
import { ITEMS_COPY, searchAssignChoices, type AssignChoice } from "@/shared/eventItems";
import { displayName, initials } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { besideReadOut } from "@/ui/liveRegion";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { curly } from "./curly";
import { publishItemChange } from "./itemChanges";

/** A host puts a member on an item: a search over the group's members, each row assigning that person at once. */
export function AssignSomeone({ eventId, date, itemId }: { eventId: string; date: string; itemId: string }) {
  const colors = useColors();
  const router = useRouter();
  const { state, reload } = useLoad(() => backend.assignChoices(eventId, itemId, date), [eventId, itemId, date], "/event-item-assign");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useRef(false);
  useFormBack(busy ? stay : null);
  useReadOutOnAndroid(failure && curly(failure));
  const found = state.status === "ready" ? searchAssignChoices(state.data, query) : null;
  const none = found?.length === 0;

  useEffect(() => {
    if (none) AccessibilityInfo.announceForAccessibility(ITEMS_COPY.noneFound);
  }, [none]);

  async function assign(person: AssignChoice) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    const result = await backend.assignItem(itemId, date, person.id).catch((): WriteResult => ({ ok: false, message: ITEMS_COPY.saveFailed }));
    saving.current = false;
    setBusy(false);
    publishItemChange({ eventId, date });
    if (result.ok) router.back();
    else setFailure(result.message);
  }

  return (
    <>
      <Stack.Screen options={{ title: ITEMS_COPY.assign, gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          {ITEMS_COPY.cancel}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={ITEMS_COPY.assign} />
        <Field
          label={ITEMS_COPY.search}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="search"
          testID="assign-search"
        />
        {state.status === "loading" ? <Loading rows={1} label="Loading members" /> : null}
        {state.status === "failed" ? <Failed what="members" reference={state.reference} onRetry={reload} /> : null}
        <View accessibilityLiveRegion={besideReadOut()}>
          {failure ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="assign-failure">
              {curly(failure)}
            </Text>
          ) : null}
        </View>
        {none ? (
          <Text variant="callout" color={colors.muted}>
            {ITEMS_COPY.noneFound}
          </Text>
        ) : null}
        {found && found.length > 0 ? (
          <RowGroup>
            {found.map((person) => (
              <Row
                key={person.id}
                label={displayName(person)}
                detail={person.has_login ? null : curly(ITEMS_COPY.noAccount)}
                leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
                disabled={busy}
                onPress={() => void assign(person)}
              />
            ))}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
