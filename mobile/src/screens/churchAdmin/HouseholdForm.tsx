import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import type { ChurchHouseholdDetail } from "@/data/churchHouseholdsBackend";
import { useViewer } from "@/member/MemberContext";
import { useInvalidFocus } from "@/screens/useInvalidFocus";
import { useShortCell } from "@/screens/useShortCell";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { HOUSEHOLD_FIELDS, validateHousehold, type HouseholdErrors, type HouseholdFormState } from "@/shared/householdForm";
import { formatPhoneAsYouType } from "@/shared/sanitize";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { BarTitle } from "@/ui/BarTitle";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { showDialog } from "./dialog";
import { householdNotice } from "./householdNotice";
import { deleteHouseholdConsequence, householdFormOf, untiedPeople } from "./householdRules";
import { useHoldBack } from "./useHoldBack";

const ROUTE = "/profile/admin/households/form";
const HOUSEHOLDS = "/profile/admin/households" as Href;

function Form({ detail }: { detail: ChurchHouseholdDetail | null }) {
  const colors = useColors();
  const viewer = useViewer();
  const router = useRouter();
  const editing = detail?.household ?? null;
  const [form, setForm] = useState<HouseholdFormState>(() => householdFormOf(editing));
  const [errors, setErrors] = useState<HouseholdErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shortCell = useShortCell();
  useHoldBack(busy);
  const { inputRef, focusFirst } = useInvalidFocus(HOUSEHOLD_FIELDS);

  const phoneOwner = editing?.members.find((m) => m.id === form.phone_profile_id);
  const phoneOwnerName = phoneOwner?.preferred_name || phoneOwner?.first_name || "a spouse";

  const set = (key: keyof HouseholdFormState) => (value: string) => {
    setForm((now) => ({ ...now, [key]: value }));
    setErrors(({ [key as keyof HouseholdErrors]: _stale, ...rest }) => rest);
    setFailure(null);
  };
  const field = (key: keyof HouseholdErrors & keyof HouseholdFormState, label: string, extra: object = {}) => (
    <Field
      ref={inputRef(key)}
      label={label}
      value={form[key] ?? ""}
      onChangeText={set(key)}
      error={errors[key]}
      testID={`household-${key}`}
      {...extra}
    />
  );

  async function save() {
    if (busy) return;
    const checked = validateHousehold(form);
    setErrors(checked.errors);
    if (HOUSEHOLD_FIELDS.some((key) => checked.errors[key])) {
      focusFirst(checked.errors);
      return;
    }
    setFailure(null);
    setBusy(true);
    const saved = await backend
      .saveAdminHousehold(viewer, editing?.id ?? null, checked.payload)
      .catch(() => ({ ok: false as const, message: failureMessage("save the household", "network") }));
    setBusy(false);
    if (!saved.ok) {
      setFailure(saved.message);
      return;
    }
    householdNotice.leave({ ok: true, message: editing ? "Household saved." : "Household added." });
    router.back();
  }

  async function remove() {
    if (!editing) return;
    setFailure(null);
    setBusy(true);
    const deleted = await backend
      .deleteAdminHousehold(viewer, editing.id)
      .catch(() => ({ ok: false as const, message: failureMessage("delete the household", "network") }));
    setBusy(false);
    if (!deleted.ok) {
      setFailure(deleted.message);
      return;
    }
    householdNotice.leave({ ok: true, message: "Household deleted." });
    // The household's own page is gone with it, so the form closes onto the list.
    router.dismissTo(HOUSEHOLDS);
  }

  function confirmDelete() {
    if (!editing || !detail) return;
    showDialog(`Delete ${editing.family_name}?`, deleteHouseholdConsequence(editing.members.length, untiedPeople(detail.people).length), [
      { text: "Cancel", style: "cancel" },
      { text: "Delete household", style: "destructive", onPress: () => void remove() },
    ]);
  }

  return (
    <>
      {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
      <Stack.Screen options={{ title: editing ? "Edit household" : "Add household", ...(Platform.OS === "android" && { headerTitle: BarTitle }), gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void save()}>
          {editing ? "Save" : "Add"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="household-form-failure">
            {failure}
          </Text>
        ) : null}
        <Card>
          {field("family_name", "Household name *", { autoFocus: !editing })}
        </Card>
        <Card>
          <Text variant="heading">Address</Text>
          <Field label="Street address" value={form.address_line1} onChangeText={set("address_line1")} textContentType="streetAddressLine1" />
          <Field label="Apt / unit" value={form.address_line2} onChangeText={set("address_line2")} textContentType="streetAddressLine2" />
          <Field label="City" value={form.city} onChangeText={set("city")} textContentType="addressCity" />
          <View style={styles.row}>
            <View style={[styles.cell, shortCell]}>
              {field("state", "State", { autoCapitalize: "characters", maxLength: 2, textContentType: "addressState" })}
            </View>
            <View style={[styles.cell, shortCell]}>{field("postal_code", "ZIP", { keyboardType: "number-pad", textContentType: "postalCode" })}</View>
          </View>
        </Card>
        <Card>
          {form.phone_profile_id ? (
            <>
              <Text variant="label" color={colors.subtle}>
                Home phone
              </Text>
              <AdaptiveRow style={styles.phoneOwner}>
                <Text variant="body" style={adaptiveText}>
                  Uses {phoneOwnerName}’s mobile
                </Text>
                <Button kind="secondary" label="Clear" onPress={() => setForm((now) => ({ ...now, phone_profile_id: null }))} />
              </AdaptiveRow>
            </>
          ) : (
            field("phone_home", "Home phone", {
              keyboardType: "phone-pad",
              textContentType: "telephoneNumber",
              onChangeText: (value: string) => set("phone_home")(formatPhoneAsYouType(value)),
            })
          )}
        </Card>
        <Card>
          <Text variant="heading">Anniversary</Text>
          <View style={styles.row}>
            <View style={[styles.cell, shortCell]}>{field("anniversary_month", "Month", { keyboardType: "number-pad" })}</View>
            <View style={[styles.cell, shortCell]}>{field("anniversary_day", "Day", { keyboardType: "number-pad" })}</View>
            <View style={[styles.cell, shortCell]}>{field("anniversary_year", "Year", { keyboardType: "number-pad" })}</View>
          </View>
          <Text variant="caption" color={colors.muted}>
            Shown on the household’s directory card only when a spouse is listed.
          </Text>
        </Card>
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
        {editing ? (
          <Button kind="danger" label="Delete household" disabled={busy} onPress={confirmDelete} testID="household-delete" />
        ) : null}
      </Screen>
    </>
  );
}

function Loaded({ householdId }: { householdId: string }) {
  const viewer = useViewer();
  // Delete counts the household's people, so the edit form never opens over a failed read.
  const { state, reload } = useLoad(() => backend.adminHousehold(viewer, householdId), [householdId], ROUTE);
  if (state.status === "ready" && state.data) return <Form detail={state.data} />;
  return (
    <>
      <Stack.Screen options={{ title: "Edit household", ...(Platform.OS === "android" && { headerTitle: BarTitle }) }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading this household" /> : null}
        {state.status === "failed" ? <Failed what="this household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? <Empty message="This household is no longer in your church." /> : null}
      </Screen>
    </>
  );
}

/** Add household, or with `householdId` Edit household, ending in Delete household. */
export function HouseholdForm({ householdId }: { householdId?: string }) {
  return <AdminOnly>{householdId ? <Loaded householdId={householdId} /> : <Form detail={null} />}</AdminOnly>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
  phoneOwner: { alignItems: "center", gap: space.sm },
});
