import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import type { FamilyMemberRelationship, OwnHousehold, OwnProfile } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { HouseholdPersonForm } from "@/screens/HouseholdPersonFields";
import { ProfileEditForm } from "@/screens/ProfileEditForm";
import { showMessage } from "@/screens/showMessage";
import { useCloseForm } from "@/screens/useCloseForm";
import { useHoldForm } from "@/screens/useHoldForm";
import { backend } from "@/services";
import { canEditSpouseProfiles } from "@/shared/household";
import { displayName } from "@/shared/names";
import type { ProfileRecords } from "@/shared/recordsTypes";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { pageTitle } from "@/ui/pageTitle";

const ROUTE = "/household/member";

const RELATIONSHIPS: { value: FamilyMemberRelationship; label: string }[] = [
  { value: "primary", label: "Primary" },
  { value: "spouse", label: "Spouse" },
  { value: "child", label: "Child" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
];

/** Saved on its own, as soon as it is chosen: the profile form below doesn't carry it. */
function Relationship({ member, onSaved }: { member: OwnProfile; onSaved: () => void }) {
  const colors = useColors();
  const viewer = useViewer();
  const [relationship, setRelationship] = useState(member.relationship);
  const [saving, setSaving] = useState(false);
  useHoldForm(saving);
  const [failure, setFailure] = useState<string | null>(null);

  async function change(next: FamilyMemberRelationship) {
    if (saving || next === relationship) return;
    const before = relationship;
    setRelationship(next);
    setSaving(true);
    setFailure(null);
    const saved = await backend.setMemberRelationship(viewer, member.id, next);
    setSaving(false);
    if (saved.ok) {
      showMessage("Relationship saved.");
      onSaved();
    } else {
      setRelationship(before);
      setFailure(saved.message);
    }
  }

  return (
    <Card>
      <Text variant="heading">Relationship</Text>
      <Text variant="label" color={colors.subtle}>
        Relationship to household
      </Text>
      <Segmented options={RELATIONSHIPS} value={relationship} onChange={(next) => void change(next)} />
      {saving ? (
        <Text variant="callout" color={colors.muted}>
          Saving…
        </Text>
      ) : null}
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
    </Card>
  );
}

type Loaded =
  | { kind: "refused" }
  | { kind: "gone"; household: OwnHousehold }
  | { kind: "member"; household: OwnHousehold; member: OwnProfile; records: ProfileRecords }
  | { kind: "person"; household: OwnHousehold; person: NonNullable<Awaited<ReturnType<typeof backend.householdPersonForEdit>>> };

/**
 * Edit household member, for the household's primary and spouse: someone with
 * an account gets their relationship and the profile form, someone without one
 * the form they were added with.
 */
export default function EditHouseholdMember() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const viewer = useViewer();
  const close = useCloseForm();
  const { state, reload, refresh } = useLoad<Loaded>(
    async () => {
      const own = await backend.ownProfile(viewer);
      const household = own ? await backend.ownHousehold(viewer, own.profile) : null;
      if (!own || !household || !canEditSpouseProfiles(own.profile) || id === viewer.userId) return { kind: "refused" };
      if (kind === "person") {
        const person = await backend.householdPersonForEdit(viewer, household.id, id);
        return person ? { kind: "person", household, person } : { kind: "gone", household };
      }
      const [member, records] = await Promise.all([
        backend.householdMemberProfile(viewer, household.id, id),
        backend.ownProfileRecords(viewer, id),
      ]);
      return member ? { kind: "member", household, member, records } : { kind: "gone", household };
    },
    [viewer.userId, id, kind],
    ROUTE,
  );
  const data = state.status === "ready" ? state.data : null;
  const title =
    data?.kind === "member" ? `Edit ${displayName(data.member)}` : data?.kind === "person" ? `Edit ${displayName(data.person)}` : "Edit household member";

  return (
    <>
      <Stack.Screen options={pageTitle(title)} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading their details" /> : null}
        {state.status === "failed" ? <Failed what="their details" reference={state.reference} onRetry={reload} /> : null}
        {data?.kind === "refused" ? <Empty message="The household’s primary member or spouse edits these details." /> : null}
        {data?.kind === "gone" ? <Empty message="They're no longer in your household." /> : null}
        {data?.kind === "person" ? (
          <HouseholdPersonForm household={data.household} person={data.person} onDone={close} />
        ) : null}
        {data?.kind === "member" ? (
          <>
            <Relationship member={data.member} onSaved={refresh} />
            <ProfileEditForm
              editingOther
              profile={data.member}
              email={null}
              household={data.household}
              records={data.records}
              save={(update) => backend.saveHouseholdMemberProfile(viewer, data.member.id, update)}
              onChanged={refresh}
              onDone={close}
            />
          </>
        ) : null}
      </Screen>
    </>
  );
}
