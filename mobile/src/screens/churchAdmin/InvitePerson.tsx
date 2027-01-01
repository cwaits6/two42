import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { AccessibilityInfo, Platform, type TextInputInstance } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { NETWORK_ERROR } from "@/shared/errorCopy";
import { isJoinRelationship, type JoinRelationship } from "@/shared/household";
import { validateInvitePerson, type InvitePersonErrors, type InvitePersonField } from "@/shared/inviteForm";
import { titleCaseName } from "@/shared/sanitize";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { BarTitle } from "@/ui/BarTitle";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { HouseholdChoice } from "./HouseholdChoice";
import { RelationshipChoice } from "./RelationshipChoice";
import { useHoldBack } from "./useHoldBack";

const ROUTE = "/profile/admin/invite";
const EMPTY = { email: "", firstName: "", lastName: "", householdId: null as string | null, relationship: null as JoinRelationship | null };
const ORDER: InvitePersonField[] = ["email", "firstName", "lastName", "householdId", "relationship"];

function Form() {
  const colors = useColors();
  const viewer = useViewer();
  const router = useRouter();
  // The invite can go without a household, so a failed list only disables the choice.
  const { state } = useLoad(() => backend.churchHouseholds(viewer), [viewer.userId], ROUTE);
  const households = state.status === "ready" ? state.data : state.status === "failed" ? null : [];
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<InvitePersonErrors>({});
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [busy, setBusy] = useState(false);
  useHoldBack(busy);
  const sending = useRef(false);
  const emailInput = useRef<TextInputInstance>(null);
  const firstNameInput = useRef<TextInputInstance>(null);
  const lastNameInput = useRef<TextInputInstance>(null);

  function update(field: InvitePersonField, value: string | null) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  function focusFirst(found: InvitePersonErrors) {
    const first = ORDER.find((f) => found[f]);
    if (!first) return;
    const input = { email: emailInput, firstName: firstNameInput, lastName: lastNameInput, householdId: null, relationship: null }[first];
    // The two menus have no text field to focus.
    if (input) input.current?.focus();
    else AccessibilityInfo.announceForAccessibility(found[first] ?? "");
  }

  async function send() {
    // The toolbar button stays live for a tap that lands before it shows as disabled.
    if (sending.current) return;
    setNotice(null);
    const { input, errors: found } = validateInvitePerson({ ...form, householdId: form.householdId ?? "", relationship: form.relationship ?? "" });
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirst(found);
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const result = await backend.invitePerson(input);
      if (result.ok) {
        setNotice({ ok: true, message: `Invite sent to ${input.email}.` });
        setForm(EMPTY);
      } else if (result.fieldErrors) {
        setErrors(result.fieldErrors);
        focusFirst(result.fieldErrors);
      } else {
        setNotice({ ok: false, message: result.message ?? "Couldn't send the invite. Try again." });
      }
    } catch {
      setNotice({ ok: false, message: NETWORK_ERROR });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const caseName = (field: "firstName" | "lastName") => () => setForm((prev) => ({ ...prev, [field]: titleCaseName(prev[field]) ?? "" }));

  return (
    <>
      {/* Closed mid-send, the send's own result would land on a screen that is gone. */}
      <Stack.Screen options={{ title: "Invite member", ...(Platform.OS === "android" && { headerTitle: BarTitle }), gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void send()}>
          Send invite
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <Text variant="callout" color={colors.muted}>
          Send an email invite to set up an account.
        </Text>
        <Notice notice={notice} />
        <Card>
          <Field
            ref={emailInput}
            label="Email *"
            value={form.email}
            onChangeText={(v) => update("email", v)}
            error={errors.email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            editable={!busy}
            testID="invite-email"
          />
          <Field
            ref={firstNameInput}
            label="First name *"
            value={form.firstName}
            onChangeText={(v) => update("firstName", v)}
            onBlur={caseName("firstName")}
            error={errors.firstName}
            autoComplete="off"
            editable={!busy}
            testID="invite-first-name"
          />
          <Field
            ref={lastNameInput}
            label="Last name *"
            value={form.lastName}
            onChangeText={(v) => update("lastName", v)}
            onBlur={caseName("lastName")}
            error={errors.lastName}
            autoComplete="off"
            editable={!busy}
            testID="invite-last-name"
          />
        </Card>
        <HouseholdChoice
          households={households}
          value={form.householdId}
          onChange={(id) => {
            update("householdId", id);
            if (!id) update("relationship", null);
          }}
          disabled={busy}
        />
        {errors.householdId ? (
          <Text variant="callout" color={colors.danger}>
            {errors.householdId}
          </Text>
        ) : null}
        {form.householdId ? (
          <RelationshipChoice
            value={form.relationship}
            help="Choose Child for someone who lives with their parents, whatever their age."
            error={errors.relationship ?? null}
            onChange={(next) => {
              if (isJoinRelationship(next)) update("relationship", next);
            }}
            disabled={busy}
          />
        ) : null}
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      </Screen>
    </>
  );
}

/** Invite member: the web's form, sending the web's invite email through its route. */
export function InvitePerson() {
  return (
    <AdminOnly>
      <Form />
    </AdminOnly>
  );
}
