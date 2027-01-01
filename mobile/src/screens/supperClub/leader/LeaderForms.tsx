import { Stack } from "expo-router";
import { useState } from "react";
import { StyleSheet } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { hostingErrors, NO_ADDRESS, type AddressFields, type HostingErrors } from "@/shared/hostingFields";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { localToUTCISO } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "../ChoiceRows";
import { Failure, FormToolbar } from "../HostScreens";
import { supperSession } from "../supperSession";
import { partyNames, rotationPage } from "./rotationPage";

const ROUTE = "/g/[groupId]/group/supper-club/rotation";
const GONE = "This rotation can't be changed any more.";
const NO_ONE = "none";

/** Reads the rotation a leader form was opened for. */
function useRotation(rotationId: string) {
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(() => backend.supperRotation(viewer, group, rotationId), [group.groupId, rotationId], ROUTE);
  const read = state.status === "ready" && state.data.rotation && state.data.data ? state.data : null;
  const page =
    read && read.rotation && read.data && read.rotation.status !== "ended"
      ? rotationPage({ ...read, rotation: read.rotation, data: read.data }, viewer.timeZone, new Date())
      : null;
  return { state, reload, read, page };
}

function Waiting({
  title,
  state,
  reload,
  gone = GONE,
}: Pick<ReturnType<typeof useRotation>, "state" | "reload"> & { title: string; gone?: string }) {
  return (
    <Screen>
      <FormTitle title={title} />
      {state.status === "loading" ? <Loading rows={2} label="Loading the rotation" /> : null}
      {state.status === "failed" ? <Failed what="this rotation" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" ? <Empty message={gone} /> : null}
    </Screen>
  );
}

/** Move date with a date, Add date without: the native picker shows and sets the church's clock. */
export function DateScreen({ rotationId, dateId }: { rotationId: string; dateId?: string }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const back = useBackWhileOpen();
  const { state, reload, read, page } = useRotation(rotationId);
  const date = dateId ? page?.dates.find((d) => d.id === dateId) : undefined;
  const ready = page && (!dateId || date);
  const zone = viewer.timeZone;
  const title = dateId ? "Move date" : "Add date";
  const [value, setValue] = useState<Date | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rotation = read?.rotation;
  const start =
    value ??
    (date
      ? new Date(date.startsAt)
      : rotation
        ? new Date(localToUTCISO(`${rotation.starts_on}T${rotation.default_start_time.slice(0, 5)}`, zone))
        : new Date());

  async function save() {
    setSaving(true);
    setFailure(null);
    const startsAt = start.toISOString();
    if (dateId) {
      const result = await backend.supperDateMove(dateId, startsAt);
      setSaving(false);
      if (!result.ok) return setFailure(result.message);
      supperSession.wrote(result.notice);
    } else {
      const result = await backend.supperDateAdd(viewer, rotationId, group.groupId, startsAt);
      setSaving(false);
      if (!result.ok) return setFailure(result.message);
      supperSession.wrote({
        kind: "success",
        text: page?.published ? "Date added. Publish the tables again to add its suppers." : "Date added.",
      });
    }
    back();
  }

  return (
    <>
      <Stack.Screen options={{ title }} />
      {ready ? (
        <>
          <FormToolbar action={dateId ? "Save date" : "Add date"} disabled={saving} onAction={() => void save()} />
          <Screen>
            <FormTitle title={title} />
            {dateId ? <Text>{page.moveDescription}</Text> : null}
            <Text variant="label" color={colors.subtle}>
              {dateId ? "New date and time" : "New date"}
            </Text>
            <DatePicker
              testID="rotation-date-picker"
              accessibilityLabel={dateId ? "New date and time" : "New date"}
              value={start}
              mode="datetime"
              display="inline"
              timeZoneName={zone}
              disabled={saving}
              onValueChange={(_event, picked) => setValue(picked)}
            />
            <Failure message={failure} />
          </Screen>
        </>
      ) : (
        <Waiting title={title} state={state} reload={reload} gone={dateId ? "This date was deleted." : GONE} />
      )}
    </>
  );
}

/** Add party: one person, and who they sign up with, from the group's members in no party yet. */
export function AddPartyScreen({ rotationId }: { rotationId: string }) {
  const colors = useColors();
  const back = useBackWhileOpen();
  const { state, reload, page } = useRotation(rotationId);
  const [first, setFirst] = useState<string | null>(null);
  const [second, setSecond] = useState(NO_ONE);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const title = "Add party";
  const canChange = page?.signUps.canChange ?? false;
  const people = page?.signUps.available.map((p) => ({ value: p.id, label: p.name })) ?? [];

  async function save() {
    if (!first) return;
    setSaving(true);
    setFailure(null);
    const result = await backend.supperPartyAdd(rotationId, second === NO_ONE ? [first] : [first, second]);
    setSaving(false);
    if (!result.ok) return setFailure(result.message);
    supperSession.wrote({
      kind: "success",
      text: page?.published ? "Party added to the waiting list. Seat them on the Tables page." : "Party added.",
    });
    back();
  }

  return (
    <>
      <Stack.Screen options={{ title }} />
      {page && canChange ? (
        <>
          <FormToolbar action="Add party" disabled={saving || !first} onAction={() => void save()} />
          <Screen>
            <FormTitle title={title} />
            {people.length === 0 ? (
              <Empty message="Everyone in the group has signed up." />
            ) : (
              <>
                <Text variant="label" color={colors.subtle}>
                  Person *
                </Text>
                <ChoiceRows
                  options={people}
                  value={first}
                  disabled={saving}
                  onChange={(next) => {
                    setFirst(next);
                    if (next === second) setSecond(NO_ONE);
                  }}
                />
                {first ? (
                  <>
                    <Text variant="label" color={colors.subtle}>
                      Signing up with
                    </Text>
                    <ChoiceRows
                      options={[{ value: NO_ONE, label: "No one" }, ...people.filter((p) => p.value !== first)]}
                      value={second}
                      disabled={saving}
                      onChange={setSecond}
                    />
                  </>
                ) : null}
                <Text variant="caption" color={colors.muted}>
                  * Required
                </Text>
              </>
            )}
            <Failure message={failure} />
          </Screen>
        </>
      ) : (
        <Waiting title={title} state={state} reload={reload} />
      )}
    </>
  );
}

/**
 * Add hosting details: lets a party that didn't offer to host stand in or take
 * over a table, once they've agreed. Publish seats only a host that offered,
 * with seats and an address, and a member can't add those after sign-ups close.
 */
export function HostingDetailsScreen({ rotationId, partyId }: { rotationId: string; partyId: string }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const back = useBackWhileOpen();
  const { state, reload, read } = useRotation(rotationId);
  const names = read?.data ? partyNames(read.data, read.partyPeople).get(partyId) : undefined;
  const title = "Add hosting details";
  const [seats, setSeats] = useState("8");
  const [address, setAddress] = useState<AddressFields>(NO_ADDRESS);
  const [errors, setErrors] = useState<HostingErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const setLine = (key: keyof AddressFields) => (value: string) => {
    setAddress((a) => ({ ...a, [key]: value }));
    if (key === "address_line1") setErrors((e) => ({ ...e, line1: undefined }));
  };

  async function save() {
    if (!names) return;
    const found = hostingErrors(seats, address);
    setErrors(found);
    if (found.seats || found.line1) return;
    setSaving(true);
    setFailure(null);
    const result = await backend.supperHostingDetails(viewer, {
      party: { id: partyId, names },
      rotationId,
      groupId: group.groupId,
      seats,
      address,
    });
    setSaving(false);
    if (!result.ok) return setFailure(result.message);
    supperSession.wrote({ kind: "success", text: `${names} can host now.` });
    back();
  }

  return (
    <>
      <Stack.Screen options={{ title }} />
      {names && read?.rotation?.status !== "ended" ? (
        <>
          <FormToolbar action="Save" disabled={saving} onAction={() => void save()} />
          <Screen>
            <FormTitle title={title} />
            <Text>{`${names}: add these once they've agreed to host. The people at their table see the address once you publish.`}</Text>
            <Card style={styles.group}>
              <Field
                editable={!saving}
                label="Seats *"
                value={seats}
                keyboardType="number-pad"
                error={errors.seats}
                onChangeText={(value) => {
                  setSeats(value);
                  setErrors((e) => ({ ...e, seats: undefined }));
                }}
              />
              <Text variant="bodyStrong">Address for the suppers *</Text>
              <Field
                editable={!saving}
                label="Street address"
                value={address.address_line1}
                maxLength={200}
                error={errors.line1}
                onChangeText={setLine("address_line1")}
              />
              <Field
                editable={!saving}
                label="Apartment or unit"
                value={address.address_line2}
                maxLength={200}
                onChangeText={setLine("address_line2")}
              />
              <Field editable={!saving} label="City" value={address.city} maxLength={100} onChangeText={setLine("city")} />
              <Field editable={!saving} label="State" value={address.state} maxLength={100} onChangeText={setLine("state")} />
              <Field editable={!saving} label="ZIP code" value={address.postal_code} maxLength={20} onChangeText={setLine("postal_code")} />
            </Card>
            <Text variant="caption" color={colors.muted}>
              * Required
            </Text>
            <Failure message={failure} />
          </Screen>
        </>
      ) : (
        <Waiting title={title} state={state} reload={reload} gone="This party has left the rotation." />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
});

