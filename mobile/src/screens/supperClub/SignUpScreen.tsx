import { Stack, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { type ScrollViewInstance, StyleSheet, type TextInputInstance, View } from "react-native";

import type { SupperClubRead } from "@/data/supperTypes";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import type { AddressFields } from "@/shared/hostingFields";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { AboutHostingPreview } from "./AboutHosting";
import { ChoiceRows } from "./ChoiceRows";
import { supperSession } from "./supperSession";
import {
  choosePartner,
  formTitle,
  hasErrors,
  ME,
  NO_PREFERENCE,
  OTHER,
  signUpErrors,
  signUpInput,
  signUpSetup,
  startForm,
  waitlistPartners,
  whoOptions,
  type Option,
  type SignUpErrors,
  type SignUpForm,
  type SignUpSetup,
} from "./supperSignUp";

const ROUTE = "/g/[groupId]/group/supper-club/sign-up";
const WAITLIST_TITLE = "Join the waiting list";

function Failure({ message }: { message: string | null }) {
  const colors = useColors();
  useReadOutOnAndroid(message);
  return message ? (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert">
      {message}
    </Text>
  ) : null;
}

/** Cancel on the left and the form's one action on the right, as every add or edit form has. */
function FormToolbar({ action, busy, onAction }: { action: string; busy: boolean; onAction: () => void }) {
  const router = useRouter();
  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={onAction}>
          {action}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    </>
  );
}

function Form({ setup, aboutHosting }: { setup: SignUpSetup; aboutHosting: string | null }) {
  const colors = useColors();
  const { viewer } = useGroup();
  const back = useBackWhileOpen();
  const [form, setForm] = useState<SignUpForm>(() => startForm(setup));
  const [errors, setErrors] = useState<SignUpErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A party saved on an earlier try whose details were not: trying again saves the details
  // instead of signing up a second time, so who is in it can no longer change here.
  const [savedPartyId, setSavedPartyId] = useState<string | null>(null);
  const { existing, format } = setup;
  // An object, so a second try with the same first error still refocuses.
  const [focus, setFocus] = useState<{ field: "seats" | "line1" } | null>(null);
  const seatsRef = useRef<TextInputInstance>(null);
  const line1Ref = useRef<TextInputInstance>(null);
  const scroller = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    if (focus) (focus.field === "seats" ? seatsRef : line1Ref).current?.focus();
  }, [focus]);
  const set = <K extends keyof SignUpForm>(key: K, value: SignUpForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setLine = (key: keyof AddressFields) => (value: string) => {
    setForm((f) => ({ ...f, address: { ...f.address, [key]: value } }));
    if (key === "address_line1") setErrors((e) => ({ ...e, line1: undefined }));
  };

  async function submit() {
    const found = signUpErrors(setup, form);
    setErrors(found);
    if (hasErrors(found)) {
      // Who's coming has no text field to focus; it is at the top of the form.
      if (found.other) scroller.current?.scrollTo({ y: 0, animated: true });
      else setFocus({ field: found.seats ? "seats" : "line1" });
      return;
    }
    setBusy(true);
    setFailure(null);
    const result = await backend.supperSignUp(viewer, signUpInput(setup, form, savedPartyId));
    setBusy(false);
    if (result.ok) {
      supperSession.wrote({ kind: "success", text: existing ? "Sign-up saved." : "You're signed up." });
      back();
      return;
    }
    if (result.partyId && !existing) {
      setSavedPartyId(result.partyId);
      supperSession.wrote(null);
    }
    setFailure(result.message);
  }

  const title = formTitle(setup);
  const preferenceItems: Option[] = [{ value: NO_PREFERENCE, label: "No preference" }, ...setup.dates];

  return (
    <>
      <Stack.Screen options={{ title }} />
      <FormToolbar action={existing ? "Save sign-up" : "Sign up"} busy={busy} onAction={() => void submit()} />
      <Screen scrollRef={scroller}>
        <FormTitle title={title} />
        {!existing && setup.lastRotation ? (
          <Text>Your answers from the last rotation are filled in. Change anything before you sign up.</Text>
        ) : null}
        {existing ? (
          <Text>{existing.partnerName ? `You and ${existing.partnerName}` : "Just you"}</Text>
        ) : (
          <View style={styles.group}>
            <Text variant="label" color={colors.subtle}>
              Who&apos;s coming
            </Text>
            <ChoiceRows
              options={whoOptions(setup)}
              value={form.who}
              disabled={busy || savedPartyId !== null}
              onChange={(who) => setForm((f) => choosePartner(setup, f, who, who === OTHER ? f.other : null))}
            />
            <Text variant="caption" color={colors.muted}>
              Kids aren&apos;t seated; sign up the adults coming.
            </Text>
            {form.who === OTHER ? (
              <>
                <Text variant="label" color={colors.subtle}>
                  Signing up with *
                </Text>
                <ChoiceRows
                  options={setup.others}
                  value={form.other}
                  disabled={busy || savedPartyId !== null}
                  onChange={(other) => {
                    setForm((f) => choosePartner(setup, f, OTHER, other));
                    setErrors((e) => ({ ...e, other: undefined }));
                  }}
                />
                {errors.other ? (
                  <Text variant="caption" color={colors.danger} accessibilityRole="alert">
                    {errors.other}
                  </Text>
                ) : null}
              </>
            ) : null}
          </View>
        )}

        <Card style={styles.group}>
          <AboutHostingPreview text={aboutHosting} />
          <SwitchRow label="I can host" value={form.canHost} disabled={busy} onChange={(value) => set("canHost", value)} />
          {form.canHost ? (
            <>
              {format === "same_table_one_host" ? <Text>Hosting means hosting every supper of the rotation.</Text> : null}
              <Field
                editable={!busy}
                ref={seatsRef}
                label="Seats *"
                value={form.seats}
                keyboardType="number-pad"
                error={errors.seats}
                hint="How many fit at your table, you included."
                onChangeText={(value) => {
                  set("seats", value);
                  setErrors((e) => ({ ...e, seats: undefined }));
                }}
              />
              <Text variant="bodyStrong">Address for the suppers *</Text>
              <Text variant="caption" color={colors.muted}>
                The group&apos;s leaders see it. The people at your table see it once the tables are published.
              </Text>
              <Field
                editable={!busy}
                ref={line1Ref}
                label="Street address"
                value={form.address.address_line1}
                maxLength={200}
                error={errors.line1}
                onChangeText={setLine("address_line1")}
              />
              <Field
                editable={!busy}
                label="Apartment or unit"
                value={form.address.address_line2}
                maxLength={200}
                onChangeText={setLine("address_line2")}
              />
              <Field editable={!busy} label="City" value={form.address.city} maxLength={100} onChangeText={setLine("city")} />
              <Field editable={!busy} label="State" value={form.address.state} maxLength={100} onChangeText={setLine("state")} />
              <Field editable={!busy} label="ZIP code" value={form.address.postal_code} maxLength={20} onChangeText={setLine("postal_code")} />

              {format === "same_table_rotating" ? (
                <View style={styles.group}>
                  <Text variant="label" color={colors.subtle}>
                    Date you&apos;d like to host
                  </Text>
                  <ChoiceRows options={preferenceItems} value={form.preferred} disabled={busy} onChange={(value) => set("preferred", value)} />
                </View>
              ) : null}

              {format === "new_tables" && setup.dates.length > 0 ? (
                <View style={styles.group}>
                  <Text variant="bodyStrong">Dates you can&apos;t host</Text>
                  {setup.dates.map((date) => (
                    <SwitchRow
                      key={date.value}
                      label={date.label}
                      value={form.unavailable.includes(date.value)}
                      disabled={busy}
                      onChange={(on) =>
                        set(
                          "unavailable",
                          on ? [...form.unavailable, date.value] : form.unavailable.filter((id) => id !== date.value),
                        )
                      }
                    />
                  ))}
                </View>
              ) : null}

              <SwitchRow
                label="Kids welcome at our home"
                value={form.kidsWelcome}
                disabled={busy}
                onChange={(value) => set("kidsWelcome", value)}
              />
              <Field
                editable={!busy}
                label="Stairs or other access notes"
                value={form.accessNotes}
                multiline
                maxLength={500}
                onChangeText={(value) => set("accessNotes", value)}
              />
              <Field editable={!busy} label="Pets in the home" value={form.pets} maxLength={200} onChangeText={(value) => set("pets", value)} />
            </>
          ) : null}
        </Card>

        <Field
          editable={!busy}
          label="Food needs or allergies"
          value={form.foodNotes}
          multiline
          maxLength={500}
          hint="Seen by you, your partner, the group's leaders and the host of each supper you're at."
          onChangeText={(value) => set("foodNotes", value)}
        />
        {form.canHost || (!existing && form.who === OTHER) ? (
          <Text variant="caption" color={colors.muted}>
            * Required
          </Text>
        ) : null}
        <Failure message={failure} />
      </Screen>
    </>
  );
}

function Waitlist({ read }: { read: SupperClubRead }) {
  const colors = useColors();
  const { viewer } = useGroup();
  const back = useBackWhileOpen();
  const [who, setWho] = useState(ME);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rotationId = read.rotation?.id;

  async function join() {
    if (!rotationId) return;
    setBusy(true);
    setFailure(null);
    const result = await backend.supperJoinWaitlist(viewer, rotationId, who === ME ? null : who);
    setBusy(false);
    if (result.ok) {
      supperSession.wrote({ kind: "success", text: "You're on the waiting list." });
      back();
    } else setFailure(result.message);
  }

  return (
    <>
      <Stack.Screen options={{ title: WAITLIST_TITLE }} />
      <FormToolbar action="Join" busy={busy} onAction={() => void join()} />
      <Screen>
        <FormTitle title={WAITLIST_TITLE} />
        <Text>The tables are set. The leader seats you when there&apos;s room, and we let you know.</Text>
        <View style={styles.group}>
          <Text variant="label" color={colors.subtle}>
            Who&apos;s coming
          </Text>
          <ChoiceRows
            options={[{ value: ME, label: "Just me" }, ...waitlistPartners(read, viewer.userId)]}
            value={who}
            disabled={busy}
            onChange={setWho}
          />
        </View>
        <Text variant="caption" color={colors.muted}>
          Tell the leader about any food needs.
        </Text>
        <Failure message={failure} />
      </Screen>
    </>
  );
}

/** The sign-up form while sign-ups are open, or the waiting-list form once the tables are published. */
export function SignUpScreen({ waitlist }: { waitlist: boolean }) {
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(() => backend.supperClub(viewer, group), [group.groupId], ROUTE);
  const read = state.status === "ready" ? state.data : null;
  // Worked out once per read: a form in progress must not start over when the clock moves on.
  // A sign-up sent after the close date is refused by the database, in its own words.
  const setup = useMemo(
    () => (read && !waitlist ? signUpSetup(read, viewer, group.groupId, new Date()) : null),
    // The viewer and the group are the screen's own and do not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [read, waitlist],
  );
  const title = waitlist ? WAITLIST_TITLE : "Sign up";
  const canJoin = waitlist && read?.rotation?.status === "published" && read.groupPeople !== null;

  if (setup) return <Form key={setup.existing?.partyId ?? "new"} setup={setup} aboutHosting={read?.aboutHosting ?? null} />;
  if (read && canJoin) return <Waitlist read={read} />;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the Supper club" /> : null}
        {state.status === "failed" ? <Failed what="the Supper club" reference={state.reference} onRetry={reload} /> : null}
        {read ? <Empty message={waitlist ? "You can't join the waiting list for this rotation." : "Sign-ups are closed."} /> : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.sm },
});
