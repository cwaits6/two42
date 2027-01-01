import { Stack, useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, View } from "react-native";

import type { FundFormRead, FundMember, FundPayload } from "@/data/fundWrites";
import { canManageFund, managesGiving, type GiveFund, type PaymentMethodKey } from "@/data/giving";
import { useGroup } from "@/member/GroupContext";
import { GiveFundCard } from "@/screens/GiveFundCard";
import { dateKey, keyDate } from "@/screens/serving/teamSettingsDraft";
import { backend } from "@/services";
import {
  FUND_NAME_FIELD,
  FUND_RECIPIENT_FIELD,
  METHODS_FIELD,
  fundFieldErrors,
  fundPaused,
  fundRetired,
  fundStatus,
  fundThroughTag,
  methodAccountField,
  type FundMethodInput,
} from "@/shared/givingFunds";
import { todayIn } from "@/shared/servingDates";
import { METHOD_ORDER, PAYMENT_METHODS, type ResolvedMethod } from "@/shared/givingMethods";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { fundSession } from "./fundSession";
import { personPicker } from "./pickPersonStore";

/** Shown before Retire fund, in the web's words. A paused fund that is retired offers no Reopen fund until it is confirmed. */
export function retireHint(paused: boolean): string {
  return paused
    ? "Retire fund hides it from members. After a leader confirms it, you can reopen it from Hidden from members on the Give page."
    : "Retire fund hides it from members. You can reopen it from Hidden from members on the Give page.";
}

/** The paused fund's banner sentence, chosen the way the web chooses it. */
export function pausedMessage(canManageGiving: boolean, recipientOffered: boolean): string {
  if (!canManageGiving) {
    return "Members can't give to this fund until a leader confirms it. You can correct its payment methods.";
  }
  return recipientOffered
    ? "Members can't give to this fund until a leader confirms it. Its payment methods may still pay the person who left, so check who receives it and each account."
    : "Members can't give to this fund until a leader chooses who receives it and confirms it. Its payment methods may still pay the person who left, so check each account.";
}

/** The methods that are on and have an account, as Give would show them. */
export function previewMethods(methods: FundMethodInput): ResolvedMethod[] {
  return METHOD_ORDER.flatMap((key) => {
    const m = methods[key];
    const handle = m.custom.trim();
    return m.enabled && handle ? [{ method: key, handle, meta: PAYMENT_METHODS[key] }] : [];
  });
}

/** The fund form's people line: "Linda & Ray Park", from the picker's names as the web's form builds it. */
export function formStewardNames(steward: FundMember | undefined, coSteward: FundMember | undefined): string {
  if (!steward) return "";
  if (!coSteward) return steward.name;
  return `${steward.name.split(" ")[0]} & ${coSteward.name}`;
}

/** What the Confirm fund alert lists: who it goes to, each method's account, and what happens next. */
export function confirmMessage(stewardNames: string, methods: ResolvedMethod[], staysRetired: boolean): string {
  return [
    `Goes to ${stewardNames}`,
    ["Payment methods", ...methods.map((m) => `${m.meta.name}: ${m.handle}`)].join("\n"),
    staysRetired ? "It stays retired until a leader reopens it." : "Members can give to it on the Give page again.",
  ].join("\n\n");
}

function initialMethods(read: FundFormRead): FundMethodInput {
  const state = {} as FundMethodInput;
  for (const key of METHOD_ORDER) {
    const existing = read.fund?.methods.find((m) => m.method === key);
    state[key] = { enabled: !!existing, custom: existing?.custom_handle ?? "" };
  }
  return state;
}

function Form({ read }: { read: FundFormRead }) {
  const colors = useColors();
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const back = useBackWhileOpen();
  const { fund, members, today } = read;
  const canManageGiving = managesGiving(group);

  const [name, setName] = useState(fund?.name ?? "");
  const [description, setDescription] = useState(fund?.description ?? "");
  // A saved fund with no recipient opens empty and requires a choice.
  const [stewardId, setStewardId] = useState(fund ? (fund.steward_id ?? "") : viewer.userId);
  const [coStewardId, setCoStewardId] = useState<string | null>(fund?.co_steward_id ?? null);
  const [stewardRole, setStewardRole] = useState(fund?.steward_role ?? "");
  const [retireOn, setRetireOn] = useState(fund?.retire_on ?? "");
  const [methods, setMethods] = useState<FundMethodInput>(() => initialMethods(read));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<"save" | "live" | "delete" | null>(null);
  // A new fund whose methods failed: saving again saves it rather than adding a second one.
  const [savedId, setSavedId] = useState<string | null>(null);
  // A save that failed part way has still stored the last day, and Reopen goes by the stored one.
  const [storedRetireOn, setStoredRetireOn] = useState(fund?.retire_on ?? null);
  const busy = pending !== null;
  // The header button stays live for a tap that lands before it shows as disabled.
  const sending = useRef(false);
  const fundId = fund?.id ?? savedId;

  const steward = members.find((m) => m.id === stewardId);
  const coSteward = coStewardId ? members.find((m) => m.id === coStewardId) : undefined;
  const stewardNames = formStewardNames(steward, coSteward);
  const shownMethods = previewMethods(methods);
  const paused = !!fund && fundPaused(fund);
  const retired = !!fund && fundRetired(fund, today);
  // Confirming saves the form's retire date first, so its outcome depends on that date.
  const retiredOnceConfirmed = !!fund && fundRetired({ is_active: fund.is_active, retire_on: retireOn || null }, today);

  function clearErrors(...ids: string[]) {
    setErrors((prev) => {
      const next = { ...prev };
      for (const id of ids) delete next[id];
      return next;
    });
  }

  function setMethod(key: PaymentMethodKey, patch: Partial<FundMethodInput[PaymentMethodKey]>) {
    setMethods((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
    clearErrors(METHODS_FIELD, methodAccountField(key));
  }

  function validate(recipientId = stewardId): boolean {
    const found = fundFieldErrors(name, recipientId, methods);
    setErrors(found);
    return Object.keys(found).length === 0;
  }

  function pickRecipient() {
    personPicker.set({
      title: "Who receives it?",
      members,
      nobody: false,
      chosen: stewardId || null,
      choose: (id) => {
        if (!id) return;
        setStewardId(id);
        clearErrors(FUND_RECIPIENT_FIELD);
        setCoStewardId((co) => (co === id ? null : co));
      },
    });
    router.push(`/g/${group.groupId}/group/give/fund-person` as Href);
  }

  function pickSecond() {
    personPicker.set({
      title: "Second person",
      members: members.filter((m) => m.id !== stewardId),
      nobody: true,
      chosen: coStewardId,
      choose: setCoStewardId,
    });
    router.push(`/g/${group.groupId}/group/give/fund-person` as Href);
  }

  useFormBack(busy ? stay : null);
  useReadOutOnAndroid(failure);

  async function save(confirm = false) {
    if (sending.current) return;
    setFailure(null);
    if (!validate()) return;
    const payload: FundPayload = {
      name: name.trim(),
      description: description.trim() || null,
      steward_id: stewardId,
      co_steward_id: coStewardId,
      steward_role: stewardRole.trim() || null,
      retire_on: retireOn || null,
    };
    sending.current = true;
    setPending("save");
    const result = await backend.saveFund(viewer, group.groupId, fundId, payload, methods, confirm);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      if (result.id && !fundId) setSavedId(result.id);
      // Part of the write landed, so Give reads again.
      if (result.changed) {
        setStoredRetireOn(payload.retire_on);
        fundSession.wrote(group.groupId, null);
      }
      setFailure(result.message);
      return;
    }
    // Busy stays set through the close: a second tap would add it again.
    fundSession.wrote(group.groupId, {
      kind: "success",
      text: confirm ? "Fund confirmed." : fundId ? "Fund updated." : "Fund added.",
    });
    back();
  }

  function confirmFund() {
    if (sending.current || !fund) return;
    setFailure(null);
    // A recipient the picker doesn't offer can't be checked, or read by members on Give.
    if (!validate(steward ? stewardId : "")) return;
    Alert.alert(...alertWords(`Confirm ${fund.name}?`, confirmMessage(stewardNames, shownMethods, retiredOnceConfirmed), "Confirm fund"), [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm fund", onPress: () => void save(true) },
    ], { cancelable: true });
  }

  async function setLive(live: boolean) {
    if (sending.current || !fund) return;
    sending.current = true;
    setPending("live");
    setFailure(null);
    const result = await backend.setFundLive(viewer, group.groupId, { id: fund.id, retire_on: storedRetireOn }, live, todayIn(viewer.timeZone));
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    fundSession.wrote(group.groupId, { kind: "success", text: live ? "Fund reopened." : "Fund retired." });
    back();
  }

  function confirmDelete() {
    if (sending.current || !fund) return;
    Alert.alert(...alertWords(`Delete ${fund.name}?`, "The fund and its payment methods are removed. This can't be undone.", "Delete fund"), [
      { text: "Cancel", style: "cancel" },
      { text: "Delete fund", style: "destructive", onPress: () => void remove(fund.id) },
    ], { cancelable: true });
  }

  async function remove(id: string) {
    if (sending.current) return;
    sending.current = true;
    setPending("delete");
    setFailure(null);
    const result = await backend.deleteFund(viewer, group.groupId, id);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    fundSession.wrote(group.groupId, { kind: "success", text: "Fund deleted." });
    back();
  }

  const title = fundId ? "Edit fund" : "Add fund";
  const preview: GiveFund | null = steward
    ? {
        id: "preview",
        name: name.trim() || "Fund name",
        description: description.trim() || null,
        tag: fundThroughTag(retireOn || null),
        stewards: [steward, ...(coSteward ? [coSteward] : [])].map((p) => ({ name: p.name, initials: p.initials, photo: p.photo })),
        stewardNames,
        role: stewardRole.trim() || null,
        methods: shownMethods,
        canManage: false,
      }
    : null;

  return (
    <>
      {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
      <Stack.Screen options={{ title, gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          disabled={busy}
          accessibilityLabel={fundId ? "Save changes" : "Add fund"}
          onPress={() => void save()}
        >
          {fundId ? "Save" : "Add"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {!fundId ? (
          <Text variant="callout" color={colors.muted}>
            {`Posting to ${group.name}`}
          </Text>
        ) : null}
        {fund && paused ? (
          <View style={styles.banner} testID="fund-paused">
            <Text variant="bodyStrong">{fundStatus(fund, today).text}</Text>
            <Text variant="body">{pausedMessage(canManageGiving, members.some((m) => m.id === fund.steward_id))}</Text>
          </View>
        ) : null}
        {pending === "save" ? (
          <View style={styles.pending} accessible accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
            <ActivityIndicator color={colors.clayText} />
            <Text variant="callout" color={colors.muted}>
              Saving…
            </Text>
          </View>
        ) : null}
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="fund-failure">
            {failure}
          </Text>
        ) : null}
        <Card style={styles.card}>
          <Field
            label="Fund name *"
            value={name}
            onChangeText={(value) => {
              setName(value);
              clearErrors(FUND_NAME_FIELD);
            }}
            error={errors[FUND_NAME_FIELD]}
            placeholder="Building fund"
            maxLength={80}
            editable={!busy}
            testID="fund-name"
          />
          <Field
            label="Short description"
            value={description}
            onChangeText={setDescription}
            placeholder="What is this fund for?"
            editable={!busy}
            multiline
            testID="fund-description"
          />
        </Card>

        <View style={styles.section}>
          <RowGroup title="Who receives it? *">
            {canManageGiving ? (
              <Row
                label={steward?.name ?? "Choose a person"}
                onPress={pickRecipient}
                disabled={busy}
                accessibilityHint="Opens the group's members"
                testID="fund-recipient"
              />
            ) : (
              <Row label={steward?.name ?? "You"} testID="fund-recipient" />
            )}
          </RowGroup>
          {errors[FUND_RECIPIENT_FIELD] ? (
            <Text variant="caption" color={colors.danger} accessibilityRole="alert">
              {errors[FUND_RECIPIENT_FIELD]}
            </Text>
          ) : (
            <Text variant="caption" color={colors.muted}>
              Money goes to this person&apos;s accounts.
            </Text>
          )}
        </View>

        <View style={styles.section}>
          <RowGroup title="Second person">
            <Row
              label={coSteward?.name ?? "Nobody"}
              onPress={pickSecond}
              disabled={busy}
              accessibilityHint="Opens the group's members"
              testID="fund-second-person"
            />
          </RowGroup>
          <Text variant="caption" color={colors.muted}>
            Named beside them on the fund, such as a spouse.
          </Text>
        </View>

        <Card style={styles.card}>
          <Field
            label="Their role"
            value={stewardRole}
            onChangeText={setStewardRole}
            placeholder="Treasurer"
            maxLength={60}
            hint="Shown after their name."
            editable={!busy}
            testID="fund-role"
          />
          <SwitchRow
            label="Retire on"
            detail="Hidden from the Give page after this date."
            value={retireOn !== ""}
            disabled={busy}
            onChange={(on) => setRetireOn(on ? dateKey(new Date()) : "")}
            testID="fund-retire-on"
          />
          {retireOn !== "" ? (
            <DatePicker
              testID="fund-retire-date"
              accessibilityLabel="Retire on"
              value={keyDate(retireOn, new Date())}
              mode="date"
              display="inline"
              disabled={busy}
              onValueChange={(_event, picked) => setRetireOn(dateKey(picked))}
            />
          ) : null}
        </Card>

        <Card style={styles.card}>
          <Text variant="heading">Payment methods *</Text>
          <Text variant="callout" color={colors.muted}>
            Turn on at least one way members can give, then enter the account to send to.
          </Text>
          {errors[METHODS_FIELD] ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert">
              {errors[METHODS_FIELD]}
            </Text>
          ) : null}
          {METHOD_ORDER.map((key) => {
            const meta = PAYMENT_METHODS[key];
            const m = methods[key];
            return (
              <View key={key} style={styles.method}>
                <SwitchRow
                  label={`Accept ${meta.name}`}
                  value={m.enabled}
                  disabled={busy}
                  onChange={(on) => setMethod(key, { enabled: on })}
                  testID={`fund-method-${key}-on`}
                />
                {m.enabled ? (
                  <Field
                    label={`${meta.name} account *`}
                    value={m.custom}
                    onChangeText={(custom) => setMethod(key, { custom })}
                    error={errors[methodAccountField(key)]}
                    placeholder={meta.placeholder}
                    maxLength={120}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                    testID={`fund-method-${key}`}
                  />
                ) : null}
              </View>
            );
          })}
          <Text variant="caption" color={colors.muted}>
            * Required
          </Text>
        </Card>

        {preview ? (
          <View style={styles.section}>
            <Text variant="heading">How members see it</Text>
            <GiveFundCard
              fund={preview}
              open
              onToggle={() => {}}
              noMethods="Turn on a payment method to see it here."
            />
          </View>
        ) : null}

        {fund && paused && canManageGiving ? (
          <Button label="Confirm fund" disabled={busy} onPress={confirmFund} testID="fund-confirm" />
        ) : null}
        {fund && !retired ? (
          <Text variant="callout" color={colors.muted} testID="fund-retire-hint">
            {retireHint(paused)}
          </Text>
        ) : null}
        {/* Reopening waits for the confirmation, which keeps a retired fund retired. */}
        {fund && !(paused && retired) ? (
          <Button
            kind="secondary"
            label={retired ? "Reopen fund" : "Retire fund"}
            busy={pending === "live"}
            disabled={busy}
            onPress={() => void setLive(retired)}
            testID="fund-live"
          />
        ) : null}
        {fund ? (
          <Button
            kind="danger"
            label="Delete fund"
            busy={pending === "delete"}
            disabled={busy}
            onPress={confirmDelete}
            testID="fund-delete"
          />
        ) : null}
      </Screen>
    </>
  );
}

/** Add fund, or Edit fund when `id` is given: the web form's fields, rules and words, for whoever the web lets. */
export function FundForm({ id }: { id?: string }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload } = useLoad(
    () => backend.fundForm(viewer, group.groupId, id ?? null),
    [group.groupId, id ?? null],
    id ? "/g/[groupId]/give/[fundId]/edit" : "/g/[groupId]/give/new",
  );
  const title = id ? "Edit fund" : "Add fund";
  const canManageGiving = managesGiving(group);
  const allowed =
    state.status === "ready" &&
    (id
      ? !!state.data.fund && canManageFund(state.data.fund, viewer.userId, canManageGiving, state.data.stewardsCanManage)
      : canManageGiving || state.data.stewardsCanManage);

  // A partial read never reaches the form: saving prunes every method it doesn't show.
  if (state.status === "ready" && allowed) return <Form read={state.data} />;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the fund form" /> : null}
        {state.status === "failed" ? (
          <Failed what={id ? "the fund" : "the fund form"} reference={state.reference} onRetry={reload} />
        ) : null}
        {state.status === "ready" ? <Empty message="This fund isn’t available. It may have been deleted." /> : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    card: { gap: space.lg },
    section: { gap: space.sm },
    method: { gap: space.sm },
    banner: { gap: space.xs, borderRadius: radius.md, padding: space.lg, backgroundColor: colors.clayTint },
    pending: { flexDirection: "row", alignItems: "center", gap: space.sm },
  }),
);
