import { useFocusEffect, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon } from "@/ui/Icon";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { ListedPerson } from "@/data/churchHouseholdsBackend";
import { useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { displayName } from "@/shared/names";
import { openWeb } from "@/shared/openWeb";
import { formatPhone } from "@/shared/sanitize";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { showDialog } from "./dialog";
import { householdNotice } from "./householdNotice";
import { addressLine, listedDetail, listedPeople, untiedPeople } from "./householdRules";
import { editMemberHref, memberHref } from "./MemberDetail";

const ROUTE = "/profile/admin/households/[id]";

export const editHouseholdHref = (id: string) => ({ pathname: "/profile/admin/households/form", params: { id } }) as Href;
export const personFormHref = (householdId: string, personId?: string) =>
  ({ pathname: "/profile/admin/households/person", params: personId ? { household: householdId, person: personId } : { household: householdId } }) as Href;

function ListedLine({ person, onOpen, onMenu }: { person: ListedPerson; onOpen: () => void; onMenu: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const name = [person.first_name, person.last_name].filter(Boolean).join(" ");
  const detail = listedDetail(person);
  return (
    <AdaptiveRow style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${detail}`}
        accessibilityHint="Touch and hold for more actions"
        onPress={onOpen}
        onLongPress={onMenu}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
        testID={`listed-${person.id}`}
      >
        <Text variant="body">{name}</Text>
        <Text variant="caption" color={colors.muted}>
          {detail}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More actions for ${person.first_name}`}
        onPress={onMenu}
        style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        testID={`listed-menu-${person.id}`}
      >
        <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
      </Pressable>
    </AdaptiveRow>
  );
}

/**
 * One household as a church admin sees it: its details, the members whose profile names it, and the
 * people listed without an account. With `onNotice` it sits beside the list, which shows its notices.
 */
export function HouseholdDetail({
  householdId,
  reread = 0,
  onChanged,
  onNotice,
}: {
  householdId: string;
  reread?: number;
  onChanged?: () => void;
  onNotice?: (notice: NoticeMessage) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const viewer = useViewer();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(() => backend.adminHousehold(viewer, householdId), [householdId, reread], ROUTE);
  const [own, setOwn] = useState<NoticeMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const tell = onNotice ?? setOwn;

  // The forms save on their own screens, above this one; on its own screen this page shows what they said.
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const standalone = !onNotice;
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!standalone) return;
      const left = householdNotice.take();
      if (left) setOwn(left);
      if (shown.current) again.current();
      shown.current = true;
    }, [standalone]),
  );

  if (state.status === "loading") return <Loading rows={2} label="Loading this household" />;
  if (state.status === "failed") return <Failed what="this household" reference={state.reference} onRetry={reload} />;
  const detail = state.data;
  if (!detail) return <Empty message="This household is no longer in your church." />;
  const { household } = detail;
  const people = listedPeople(detail.people);
  const address = addressLine(household);
  const unclaimed = untiedPeople(people);
  const claimed = people.filter((p) => p.claimed_profile_id);
  const listedLine = (person: ListedPerson) => (
    <ListedLine
      key={person.id}
      person={person}
      onOpen={() => router.push(personFormHref(household.id, person.id))}
      onMenu={() => openMenu(person)}
    />
  );

  function remove(person: ListedPerson) {
    showDialog(`Remove ${person.first_name} from this household?`, "They won't be listed with this household in the directory anymore.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove from household",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          backend
            .removeListedPerson(person)
            .catch(() => ({ ok: false as const, message: failureMessage(`remove ${person.first_name}`, "network"), changed: true as const }))
            .then((result) => {
              setBusy(false);
              tell(result.ok ? { ok: true, message: `Removed ${person.first_name} from the household.` } : { ok: false, message: result.message });
              if (result.ok || result.changed) {
                refresh();
                onChanged?.();
              }
            });
        },
      },
    ]);
  }

  function openMenu(person: ListedPerson) {
    if (busy) return;
    // Someone who made an account is in the household through their profile, which removing this record leaves in place.
    const account = person.claimed_profile_id;
    showActionSheet(
      {
        title: [person.first_name, person.last_name].filter(Boolean).join(" "),
        options: ["Edit", account ? "Edit member" : "Remove", "Cancel"],
        cancelButtonIndex: 2,
        destructiveButtonIndex: account ? undefined : 1,
      },
      (index) => {
        if (index === 0) router.push(personFormHref(household.id, person.id));
        if (index === 1) {
          if (account) router.push(editMemberHref(account));
          else remove(person);
        }
      },
    );
  }

  return (
    <View style={styles.stack}>
      <View style={styles.text}>
        <Text variant="title" accessibilityRole="header">
          {household.family_name}
        </Text>
        {address ? (
          <Text variant="body" color={colors.subtle} selectable>
            {address}
          </Text>
        ) : null}
        {household.phone_home ? (
          <Text variant="body" color={colors.subtle} selectable>
            {formatPhone(household.phone_home)}
          </Text>
        ) : null}
      </View>
      {standalone ? <Notice notice={own} /> : null}
      <RowGroup title="Members">
        {household.members.length === 0 ? (
          <Row label="No members" disabled />
        ) : (
          household.members.map((m) => (
            <Row key={m.id} label={displayName(m)} onPress={() => router.push(memberHref(m.id))} testID={`household-member-${m.id}`} />
          ))
        )}
      </RowGroup>
      <RowGroup title="Listed without an account">
        {unclaimed.length === 0 ? (
          <Row label="No one is listed without an account yet." disabled />
        ) : (
          unclaimed.map(listedLine)
        )}
      </RowGroup>
      {claimed.length > 0 ? <RowGroup title="Listed with an account">{claimed.map(listedLine)}</RowGroup> : null}
      <Button
        kind="secondary"
        label="Add someone"
        disabled={busy}
        onPress={() => router.push(personFormHref(household.id))}
        testID="household-add-someone"
      />
      <RowGroup>
        <Row
          icon="photo"
          label="Household photo"
          detail="On the web"
          onPress={() => void openWeb("/admin/families")}
          testID="household-photo-web"
        />
      </RowGroup>
      <Button label="Edit household" onPress={() => router.push(editHouseholdHref(household.id))} testID="household-edit" />
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    stack: { gap: space.lg },
    text: { gap: space.xs },
    row: {
      minHeight: MIN_TARGET + 8,
      alignItems: "center",
      gap: space.sm,
      paddingLeft: space.lg,
      paddingRight: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    open: { ...adaptiveText, minHeight: MIN_TARGET, justifyContent: "center", paddingVertical: space.md, gap: 2 },
    more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.6 },
  }),
);
