import { useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View, type TextInputInstance } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { HouseholdChoice as Household, MemberSave, MemberSaved, SamePerson } from "@/data/churchAdminBackend";
import { photoLinks } from "@/data/photoLinks";
import type { FamilyMemberRelationship, Gender, OwnHousehold, OwnProfile, ProfileUpdate } from "@/data/types";
import { logError } from "@/log";
import { useMember, useViewer } from "@/member/MemberContext";
import { askToRemove } from "@/screens/askToRemove";
import { emailChange, householdChange } from "@/screens/churchAdmin/adminProfile";
import { HouseholdChoice } from "@/screens/churchAdmin/HouseholdChoice";
import { RelationshipChoice } from "@/screens/churchAdmin/RelationshipChoice";
import { useSamePerson } from "@/screens/churchAdmin/useSamePerson";
import { pickSquareJpeg } from "@/screens/pickPhoto";
import { MemberSinceFields } from "@/screens/MemberSinceFields";
import {
  householdHasAddress,
  memberSinceChanges,
  memberSinceDraft,
  profileForm,
  profileLocks,
  profileUpdate,
  withoutErrorsFor,
  type OwnMemberSince,
  type ProfileForm,
  type ProfileFormErrors,
} from "@/screens/profileForm";
import { MoreDetailsCard, moreDetailsInputOrder } from "@/screens/MoreDetailsCard";
import { changedDetails } from "@/screens/moreDetailsChanges";
import { showMessage } from "@/screens/showMessage";
import { RecordsNote } from "@/screens/RecordsNote";
import { HOLD_MS, PHOTO_HOLD_MS } from "@/screens/holdLimits";
import { useHoldForm } from "@/screens/useHoldForm";
import { useInvalidFocus } from "@/screens/useInvalidFocus";
import { useShortCell } from "@/screens/useShortCell";
import { backend } from "@/services";
import { HIDDEN_OWN_HELP, MEMBER_SINCE_LABEL, ownHelp, type MemberSince, type MemberSinceErrors } from "@/shared/memberSince";
import {
  moreDetailsFromProfile,
  moreDetailsUpdates,
  type MoreDetailsErrors,
  type MoreDetailsState,
} from "@/shared/moreDetailsForm";
import { initials } from "@/shared/names";
import { FIELD_COLUMNS, type ValueField } from "@/shared/recordsCopy";
import { recordsLabel } from "@/shared/recordsLabels";
import type { ProfileRecords } from "@/shared/recordsTypes";
import { matchingListings, samePersonSaved, type HouseholdListing } from "@/shared/samePerson";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

const FIELD_ORDER = [
  "first_name",
  "last_name",
  "preferred_name",
  "title",
  "suffix",
  "phone_mobile",
  "phone_home",
  "phone_work",
  "birth_month",
  "birth_day",
  "birth_year",
  "address_line1",
  "address_line2",
  "city",
  "state",
  "postal_code",
] as const satisfies readonly (keyof ProfileForm)[];

const MEMBER_READ_FIELDS: ValueField[] = ["photo", "name", "preferred_name", "suffix"];

const GENDERS: { value: Gender; label: string }[] = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];

/** Two large choices; pressing the chosen one again clears it. */
function GenderChoice({ value, onChange }: { value: Gender | null; onChange: (value: Gender | null) => void }) {
  return (
    <AdaptiveRow style={styles.choices}>
      {GENDERS.map((option) => {
        const chosen = value === option.value;
        return (
          <Button
            key={option.value}
            label={option.label}
            kind={chosen ? "primary" : "secondary"}
            accessibilityState={{ selected: chosen }}
            onPress={() => onChange(chosen ? null : option.value)}
            style={styles.choice}
          />
        );
      })}
    </AdaptiveRow>
  );
}

/** A detail the church's records lock, shown as text: there is nothing to edit. */
function LockedValue({ label, value }: { label?: string; value: string }) {
  const colors = useColors();
  return (
    <View style={styles.locked}>
      {label ? <Text variant="callout">{label}</Text> : null}
      <Text variant="body">{value || "Not given"}</Text>
      <Text variant="caption" color={colors.muted}>
        Managed by your church
      </Text>
    </View>
  );
}

const genderLabel = (gender: Gender | null) => GENDERS.find((option) => option.value === gender)?.label ?? "";

const UPLOAD_FAILED = "Couldn't upload the photo. Try again.";
const RESTORE_FAILED = "Couldn't use your church's value. Try again.";
/** Follows the saved message when the household record kept the date. */
export const CLAIMED_BIRTHDAY_KEPT = "The household still lists this birthday. A church admin can remove it.";

type PhotoStep = "pick" | "upload" | "remove";

/** Change and remove save at once and reload, as they do on the web. */
function PhotoCard({
  profile,
  onChanged,
  disabled,
  onBusy,
}: {
  profile: OwnProfile;
  onChanged: () => void;
  disabled: boolean;
  /** A photo write is in flight, which a restore of the church's photo must not race. */
  onBusy: (busy: PhotoStep | null) => void;
}) {
  const colors = useColors();
  const viewer = useViewer();
  const { reload: reloadMember } = useMember();
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function run(
    action: "upload" | "remove",
    write: () => Promise<WriteResult | null>,
  ) {
    setBusy(action);
    onBusy(action === "upload" ? "pick" : action);
    setFailure(null);
    const result = await write();
    setBusy(null);
    onBusy(null);
    if (!result) return;
    if (!result.ok) setFailure(result.message);
    if (!result.ok && !result.changed) return;
    // The new photo is stored under the same value, so its old link must not be reused.
    if (profile.avatar_url) photoLinks.forget(profile.avatar_url);
    onChanged();
    // The photo in every tab's header comes from the member read once per sign-in.
    reloadMember();
  }

  const change = () =>
    void run("upload", async () => {
      try {
        const jpeg = await pickSquareJpeg();
        if (!jpeg) return null;
        onBusy("upload");
        return await backend.uploadOwnPhoto(viewer, jpeg);
      } catch (error) {
        logError("Photo choice failed", error, { route: "/profile/edit", step: "pick_photo" });
        return { ok: false, message: UPLOAD_FAILED };
      }
    });

  const remove = () =>
    askToRemove("Remove your photo?", "Initials show in its place.", "Remove photo", () => void run("remove", () => backend.removeOwnPhoto(viewer)));

  return (
    <Card style={styles.photo}>
      <Avatar initials={initials(profile)} size={96} photo={profile.avatar_url} />
      <Button
        kind="secondary"
        label={busy === "upload" ? "Uploading…" : "Change photo"}
        busy={busy === "upload"}
        disabled={!!busy || disabled}
        onPress={change}
      />
      {profile.avatar_url ? (
        <Button
          kind="danger"
          label={busy === "remove" ? "Removing…" : "Remove photo"}
          busy={busy === "remove"}
          disabled={!!busy || disabled}
          onPress={remove}
        />
      ) : null}
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
    </Card>
  );
}

/** What a church admin's edit adds to the form: the person's email and household. */
export type AdminEdit = {
  households: Household[];
  /** Someone a leader added who can't sign in: no address is required, and going into a household asks whether it already lists them. */
  withoutAccount: boolean;
  /** Where someone else with an account is Primary; null for someone without an account. */
  householdsWithPrimary: string[] | null;
  /** Everyone the household lists without an account; throws when it can't be read. */
  listings: (householdId: string) => Promise<HouseholdListing[]>;
  /** Scrolls the screen to a part of the form that has no text field to focus. */
  scrollTo: (y: number) => void;
};

/**
 * The profile form, for the member's own profile or, with `editingOther`, for
 * another member of the household its primary or spouse edits: no email, no
 * photo, and that person's own records locks. With `admin` as well, a church
 * admin edits anyone in the church, their email and household included.
 */
export function ProfileEditForm({
  profile,
  email,
  household,
  records,
  editingOther = false,
  admin,
  save: write,
  onDone,
  onChanged,
  memberSince,
}: {
  /** Given only for the member's own profile: a Member since block for each of their groups. */
  memberSince?: OwnMemberSince;
  profile: OwnProfile;
  email: string | null;
  household: Pick<OwnHousehold, "address_line1" | "city"> | null;
  records: ProfileRecords | null;
  editingOther?: boolean;
  admin?: AdminEdit;
  save: (update: ProfileUpdate & Pick<MemberSave, "email" | "family_id" | "relationship">, same?: SamePerson) => Promise<WriteResult | MemberSaved>;
  /** The form is finished; `saved` is false when nothing had changed, and `message` says more than "Profile saved.". */
  onDone: (saved: boolean, message?: string) => void;
  /** Something was written outside a save, so what the screen read is stale. */
  onChanged: () => void;
}) {
  const colors = useColors();
  const viewer = useViewer();
  const { reload: reloadMember } = useMember();
  // The draft is compared with the values it started from: a photo change reloads the profile, and
  // comparing with the reloaded values would write back fields changed elsewhere that were not edited here.
  const [base, setBase] = useState(() => ({ profile, household, email }));
  const [form, setForm] = useState<ProfileForm>(() => profileForm(base.profile, base.household));
  const [errors, setErrors] = useState<ProfileFormErrors>({});
  // Only the person adds these, so they are left out of anyone else's edit.
  const ownDetails = !editingOther && !admin;
  const [more, setMore] = useState<MoreDetailsState>(() => moreDetailsFromProfile(base.profile));
  const [moreErrors, setMoreErrors] = useState<MoreDetailsErrors>({});
  const [since, setSince] = useState(() => (memberSince ? memberSinceDraft(memberSince) : {}));
  // What is saved, which moves with each date that lands so a second try sends only the rest.
  const [sinceSaved, setSinceSaved] = useState(() => memberSince?.saved ?? {});
  const [sinceErrors, setSinceErrors] = useState<Record<string, MemberSinceErrors>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [photoStep, setPhotoStep] = useState<PhotoStep | null>(null);
  const photoBusy = photoStep !== null;
  // The upload has its own limit, so the time spent choosing the photo never counts against it.
  useHoldForm(!admin && (busy || restoring || photoBusy), photoStep === "upload" ? PHOTO_HOLD_MS : HOLD_MS);
  const { inputRef, focusFirst } = useInvalidFocus<keyof ProfileForm>(FIELD_ORDER);
  const shortCell = useShortCell();
  const [emailDraft, setEmailDraft] = useState(base.email ?? "");
  const [familyId, setFamilyId] = useState(profile.family_id);
  // Every new member is stored as Primary, so the stored value means nothing until they are in a household.
  const savedRelationship = base.profile.family_id ? base.profile.relationship : null;
  const [relationship, setRelationship] = useState<FamilyMemberRelationship | null>(savedRelationship);
  const [relationshipError, setRelationshipError] = useState<string | null>(null);
  const householdTop = useRef(0);
  const { ask, sheet } = useSamePerson();
  const [emailError, setEmailError] = useState<string | null>(null);
  const emailInput = useRef<TextInputInstance>(null);
  const moreInputs = useRef<Record<string, TextInputInstance | null>>({});
  const moreInputRef = (id: string) => (input: TextInputInstance | null) => {
    moreInputs.current[id] = input;
  };
  const focusFirstMore = (found: MoreDetailsErrors) => {
    const first = moreDetailsInputOrder(more).find((id) => found[id] && moreInputs.current[id]);
    if (first) moreInputs.current[first]?.focus();
  };
  const set =
    <K extends keyof ProfileForm>(field: K) =>
    (value: ProfileForm[K]) =>
      setForm({ ...form, [field]: value });
  const ownAddress = !householdHasAddress(base.household) || form.different_address;
  const locks = profileLocks(records);
  const saveFailed = editingOther ? "Couldn't save the profile. Try again." : "Couldn't save your profile. Try again.";

  /** Clears the date on a household record this profile claimed, which keeps its own copy, before the profile's goes. */
  async function clearClaimed(nextMonth: unknown) {
    if (base.profile.birth_month === null || nextMonth !== null) return null;
    return backend.clearClaimedBirthday(viewer, profile.id);
  }

  // Writing the church's value back is enough: the database marks the detail as from the church's records again.
  async function restoreChurchValue(field: ValueField) {
    const label = recordsLabel(records, field);
    // A save in flight would write the form's older value over the restored one.
    if (busy || (field === "photo" && photoBusy) || label?.kind !== "changed" || !label.churchValue) return;
    const value = label.churchValue as ProfileUpdate;
    setRestoring(true);
    setFailure(null);
    const claimed = field === "birthday" ? await clearClaimed(value.birth_month ?? null) : null;
    const saved = claimed && !claimed.ok ? null : await write(value);
    setRestoring(false);
    if (!saved?.ok) {
      setFailure(RESTORE_FAILED);
      return;
    }
    const restored = { ...base.profile, ...value } as OwnProfile;
    const fresh = profileForm(restored, base.household);
    const columns = FIELD_COLUMNS[field].filter((column) => column in fresh) as (keyof ProfileForm)[];
    setBase({ ...base, profile: restored });
    setErrors((shown) => withoutErrorsFor(shown, FIELD_COLUMNS[field]));
    // Functional, so an edit made to another field while the write was in flight is kept.
    setForm((draft) => ({ ...draft, ...Object.fromEntries(columns.map((column) => [column, fresh[column]])) }));
    showMessage(claimed?.ok && claimed.kept ? `Your church's value is back. ${CLAIMED_BIRTHDAY_KEPT}` : "Your church's value is back.");
    onChanged();
    if (field === "photo" && profile.avatar_url) photoLinks.forget(profile.avatar_url);
    // The photo in every tab's header and the name Home greets come from the member read once per sign-in.
    if (!editingOther && MEMBER_READ_FIELDS.includes(field)) reloadMember();
  }

  const note = (field: ValueField) => (
    <RecordsNote records={records} field={field} onUseChurchValue={restoreChurchValue} busy={busy || restoring || (field === "photo" && photoBusy)} />
  );

  /** Saves each changed date in turn; false once one is refused, with its message shown. */
  async function saveMemberSince(changes: { groupId: string; date: MemberSince | null }[]) {
    for (const { groupId, date } of changes) {
      const saved = await backend.saveMemberSince(viewer, groupId, viewer.userId, date).catch(() => null);
      if (!saved) {
        setFailure(saveFailed);
        return false;
      }
      if (!saved.ok) {
        if (saved.errors) setSinceErrors({ [groupId]: saved.errors });
        else setFailure(saved.message);
        return false;
      }
      setSinceSaved((held) => ({ ...held, [groupId]: date }));
    }
    return true;
  }

  async function save() {
    const result = profileUpdate(form, base.profile, base.household, locks);
    const emailPart = admin ? emailChange(emailDraft, base.email, admin.withoutAccount) : {};
    setEmailError("error" in emailPart ? emailPart.error : null);
    const unrelated = !!admin && !!familyId && !relationship;
    setRelationshipError(unrelated ? "Choose their relationship." : null);
    const moreResult = ownDetails ? moreDetailsUpdates(more) : null;
    setMoreErrors(moreResult?.errors ?? {});
    if ("errors" in result) {
      setErrors(result.errors);
      focusFirst(result.errors);
      return;
    }
    setErrors({});
    if (moreResult && Object.keys(moreResult.errors).length > 0) {
      focusFirstMore(moreResult.errors);
      return;
    }
    const sinceResult =
      memberSince && ownDetails ? memberSinceChanges(memberSince.groups, since, sinceSaved, memberSince.today) : { changes: [] };
    setSinceErrors("errors" in sinceResult ? sinceResult.errors : {});
    if ("errors" in sinceResult) {
      AccessibilityInfo.announceForAccessibility(Object.values(Object.values(sinceResult.errors)[0])[0] ?? "");
      return;
    }
    const moreChanged = moreResult ? changedDetails(moreResult.columns, base.profile) : {};
    if ("error" in emailPart) {
      emailInput.current?.focus();
      return;
    }
    if (unrelated) {
      admin?.scrollTo(householdTop.current);
      AccessibilityInfo.announceForAccessibility("Choose their relationship.");
      return;
    }
    const place = admin
      ? householdChange({ familyId, relationship }, { familyId: base.profile.family_id, relationship: savedRelationship })
      : {};
    let update: Parameters<typeof write>[0] = admin
      ? { ...result.update, ...emailPart, ...place }
      : { ...result.update, ...moreChanged };
    if (Object.keys(update).length === 0) {
      if (sinceResult.changes.length === 0) {
        onDone(false);
        return;
      }
      setBusy(true);
      setFailure(null);
      const landed = await saveMemberSince(sinceResult.changes);
      setBusy(false);
      if (landed) onDone(true);
      return;
    }
    setBusy(true);
    setFailure(null);
    const named = { ...base.profile, ...result.update };
    let same: SamePerson | undefined;
    if (admin?.withoutAccount && relationship && place.family_id) {
      const matches = await admin.listings(place.family_id).then(
        (listings) => matchingListings(named, listings),
        () => null,
      );
      if (!matches) {
        setBusy(false);
        setFailure(saveFailed);
        return;
      }
      if (matches.length > 0) {
        const householdName = admin.households.find((h) => h.id === place.family_id)?.family_name ?? "";
        const answer = await ask({ member: named, householdName, matches });
        if (!answer) {
          setBusy(false);
          return;
        }
        if (answer !== "different") {
          same = { listingId: answer.listingId, householdId: place.family_id, relationship };
          update = { ...result.update, ...emailPart };
        }
      }
    }
    const claimed = "birth_month" in update ? await clearClaimed(update.birth_month) : null;
    const saved = claimed && !claimed.ok ? { ok: false as const, message: saveFailed } : await (same ? write(update, same) : write(update));
    setBusy(false);
    if (!saved.ok && "field" in saved && saved.field === "email") {
      setEmailError(saved.message);
      emailInput.current?.focus();
      return;
    }
    if (!saved.ok && "fields" in saved && saved.fields) {
      setMoreErrors(saved.fields);
      focusFirstMore(saved.fields);
      return;
    }
    if (!saved.ok) {
      setFailure(saved.message);
      return;
    }
    if (sinceResult.changes.length > 0) {
      // The profile is written; a date that fails leaves the form open with it.
      setBase((held) => ({ ...held, profile: { ...held.profile, ...result.update, ...moreChanged } as OwnProfile }));
      setBusy(true);
      const landed = await saveMemberSince(sinceResult.changes);
      setBusy(false);
      if (!landed) {
        onChanged();
        return;
      }
    }
    if (claimed?.ok && claimed.kept) showMessage(`Profile saved. ${CLAIMED_BIRTHDAY_KEPT}`);
    if (same) onDone(true, samePersonSaved(named.first_name ?? ""));
    else onDone(true);
  }

  const field = (key: keyof ProfileForm, label: string, extra: object = {}) => (
    <Field ref={inputRef(key)} label={label} value={form[key] as string} onChangeText={set(key)} error={errors[key]} {...extra} />
  );

  return (
    <>
      {editingOther ? null : (
        <>
          <PhotoCard profile={profile} onChanged={onChanged} disabled={restoring} onBusy={setPhotoStep} />
          {note("photo")}
        </>
      )}
      <Text variant="callout" color={colors.muted}>
        Everything you add here shows in the directory, except a birth year, which can only go into a phone contact
        someone saves. Title isn’t shown there. Gender shows only as Son or Daughter, for someone listed as a child in a
        household. Leave out anything you don’t want shown.
      </Text>
      <Card>
        <Text variant="heading">Name</Text>
        {locks.name ? (
          <>
            <LockedValue label="First name" value={form.first_name} />
            <LockedValue label="Last name" value={form.last_name} />
          </>
        ) : (
          <>
            {field("first_name", "First name *", { autoComplete: "given-name" })}
            {field("last_name", "Last name", { autoComplete: "family-name" })}
            {note("name")}
          </>
        )}
        {field("preferred_name", "Preferred name")}
        {note("preferred_name")}
        {locks.title ? (
          <LockedValue label="Title" value={form.title} />
        ) : (
          <>
            {field("title", "Title", { autoCapitalize: "none" })}
            {note("title")}
          </>
        )}
        {locks.suffix ? (
          <LockedValue label="Suffix" value={form.suffix} />
        ) : (
          <>
            {field("suffix", "Suffix", { autoCapitalize: "none" })}
            {note("suffix")}
          </>
        )}
        <Text variant="caption" color={colors.muted}>
          A title, like Dr. or Pastor, shows only on this profile and a group’s Leadership list. A suffix, like Jr. or
          III, shows after the name everywhere.
        </Text>
      </Card>
      <Card>
        <Text variant="heading">Phone</Text>
        {field("phone_mobile", "Mobile phone", { keyboardType: "phone-pad", autoComplete: "tel" })}
        {note("phone_mobile")}
        {field("phone_home", "Home phone", { keyboardType: "phone-pad" })}
        {field("phone_work", "Work phone", { keyboardType: "phone-pad" })}
        {note("phone_work")}
      </Card>
      <Card>
        <Text variant="heading">Email</Text>
        {admin ? (
          <Field
            ref={emailInput}
            label={admin.withoutAccount ? "Email" : "Email *"}
            value={emailDraft}
            onChangeText={(value) => {
              setEmailDraft(value);
              setEmailError(null);
            }}
            error={emailError}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            clearButtonMode="while-editing"
            testID="profile-email"
          />
        ) : null}
        {editingOther ? null : (
          <>
            <Text variant="body">{email ?? "No email on file"}</Text>
            <Text variant="caption" color={colors.muted}>
              To change your email, go to Settings on the web.
            </Text>
          </>
        )}
        {admin?.withoutAccount ? null : (
          <SwitchRow
            label={editingOther ? "Hide email from the directory" : "Hide my email from the directory"}
            value={form.hide_email}
            onChange={set("hide_email")}
          />
        )}
      </Card>
      {admin ? (
        <View onLayout={(e) => (householdTop.current = e.nativeEvent.layout.y)}>
          <Card>
            <Text variant="heading">Household</Text>
            <HouseholdChoice
              households={admin.households}
              value={familyId}
              onChange={(id) => {
                if (id === familyId) return;
                setFamilyId(id);
                setRelationship(id === base.profile.family_id ? savedRelationship : null);
                setRelationshipError(null);
              }}
              disabled={busy}
            />
            {familyId ? (
              <RelationshipChoice
                value={relationship}
                offerPrimary={
                  (savedRelationship === "primary" && familyId === base.profile.family_id) ||
                  (admin.householdsWithPrimary !== null && !admin.householdsWithPrimary.includes(familyId))
                }
                error={relationshipError}
                onChange={(next) => {
                  setRelationship(next);
                  setRelationshipError(null);
                }}
                disabled={busy}
              />
            ) : null}
          </Card>
        </View>
      ) : null}
      <Card>
        <Text variant="heading">Birthday</Text>
        <View style={styles.row}>
          <View style={[styles.cell, shortCell]}>{field("birth_month", "Month", { keyboardType: "number-pad" })}</View>
          <View style={[styles.cell, shortCell]}>{field("birth_day", "Day", { keyboardType: "number-pad" })}</View>
          <View style={[styles.cell, shortCell]}>{field("birth_year", "Year", { keyboardType: "number-pad" })}</View>
        </View>
        <Text variant="caption" color={colors.muted}>
          The year is optional.
        </Text>
        {note("birthday")}
      </Card>
      <Card>
        <Text variant="heading">Gender</Text>
        {locks.gender ? (
          <LockedValue value={genderLabel(form.gender)} />
        ) : (
          <>
            <GenderChoice value={form.gender} onChange={set("gender")} />
            {note("gender")}
          </>
        )}
        <Text variant="caption" color={colors.muted}>
          Lets people filter the directory by Male or Female. Someone listed as a child in a household shows as Son or
          Daughter.
        </Text>
      </Card>
      <Card>
        <Text variant="heading">Address</Text>
        {householdHasAddress(base.household) ? (
          <SwitchRow
            label={editingOther ? "Their address is different from the household’s" : "My address is different from my household’s"}
            value={form.different_address}
            onChange={set("different_address")}
          />
        ) : null}
        {ownAddress ? (
          <>
            {field("address_line1", "Street address", { autoComplete: "street-address" })}
            {field("address_line2", "Apt / unit")}
            {field("city", "City")}
            {field("state", "State", { autoCapitalize: "characters", maxLength: 2 })}
            {field("postal_code", "ZIP", { keyboardType: "number-pad" })}
          </>
        ) : null}
      </Card>
      <Card>
        <Text variant="heading">What you do</Text>
        {field("occupation", "Occupation")}
        {field("employer", "Employer")}
        <Text variant="caption" color={colors.muted}>
          Sharing what you do helps people in your groups find help from someone they know.
        </Text>
      </Card>
      {ownDetails ? (
        <MoreDetailsCard
          state={more}
          onChange={(next) => {
            setMore(next);
            setMoreErrors({});
          }}
          errors={moreErrors}
          inputRef={moreInputRef}
        />
      ) : null}
      {memberSince && ownDetails
        ? memberSince.groups.map((g) => (
            <Card key={g.groupId} testID={`member-since-${g.groupId}`}>
              <Text variant="heading">{MEMBER_SINCE_LABEL}</Text>
              <Text variant="bodyStrong">{g.name}</Text>
              <MemberSinceFields
                parts={since[g.groupId] ?? { month: "", day: "", year: "" }}
                errors={sinceErrors[g.groupId] ?? {}}
                disabled={busy}
                testID={`member-since-${g.groupId}`}
                spokenFor={`${MEMBER_SINCE_LABEL}, ${g.name}`}
                onChange={(parts) => {
                  setSince((held) => ({ ...held, [g.groupId]: parts }));
                  setSinceErrors((held) => ({ ...held, [g.groupId]: {} }));
                }}
              />
              <Text variant="caption" color={colors.muted}>
                {form.is_unlisted ? HIDDEN_OWN_HELP : ownHelp(g.name)}
              </Text>
            </Card>
          ))
        : null}
      <Card>
        <SwitchRow
          label={editingOther ? "Hide details from the directory" : "Hide my details from the directory"}
          value={form.is_unlisted}
          onChange={set("is_unlisted")}
          testID="hide-details"
        />
        <Text variant="caption" color={colors.muted}>
          {editingOther
            ? "People in their groups still see their name and photo, and that they're in the group. Nothing else from their profile shows in the directory. When everyone in the household who has an account and isn't pending is hidden, the household leaves the directory too."
            : "People in your groups still see your name and photo, and that you're in the group. Nothing else from your profile shows in the directory. When everyone in your household who has an account and isn't pending is hidden, the household leaves the directory too."}
        </Text>
      </Card>
      {locks.name ? null : (
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      )}
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <Button label="Save profile" busy={busy} disabled={restoring} onPress={() => void save()} />
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
  locked: { gap: space.xs },
  photo: { alignItems: "center", gap: space.md },
  choices: { gap: space.sm },
  choice: { flexGrow: 1 },
});
