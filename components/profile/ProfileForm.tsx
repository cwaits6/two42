"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { deleteImage, mintSignedUrl, uploadImage } from "@/lib/storage/upload";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { relObjectPath } from "@/lib/storage/paths";
import {
  titleCaseName,
  titleCaseStreet,
  titleCaseCity,
  normalizePhone,
  normalizeState,
  normalizePostalCode,
  normalizeEmail,
  trimText,
  formatPhone,
  formatPhoneAsYouType,
} from "@/lib/sanitize";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { initials } from "@/lib/names";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { nameAffixError, nameFieldError } from "@/lib/nameField";
import { GenderChoice } from "@/components/profile/GenderChoice";
import { Camera, Check, Trash2 } from "lucide-react";
import { CheckRow } from "@/components/profile/CheckRow";
import { EmailChangeHint } from "@/components/profile/EmailChangeHint";
import { birthdayColumns, birthdayErrors } from "@/components/profile/birthday";
import { MonthSelect } from "@/components/profile/MonthSelect";
import { CLAIMED_BIRTHDAY_KEPT, clearClaimedBirthday, removesBirthday } from "@/components/profile/claimedBirthday";
import { DirectoryNotice } from "@/components/profile/DirectoryNotice";
import { MoreDetails } from "@/components/profile/MoreDetails";
import { MemberSinceFields } from "@/components/profile/MemberSinceFields";
import { saveMemberSince } from "@/components/directory/memberSinceSave";
import {
  HIDDEN_OWN_HELP,
  MEMBER_SINCE_LABEL,
  memberSinceErrors,
  memberSinceParts,
  memberSinceValue,
  ownHelp,
  sameMemberSince,
  type MemberSince,
  type MemberSinceErrors,
  type MemberSinceParts,
} from "@/lib/directory/memberSince";
import {
  moreDetailsDatabaseError,
  moreDetailsFromProfile,
  moreDetailsUpdates,
  type MoreDetailsErrors,
  type MoreDetailsState,
} from "@/components/profile/moreDetailsForm";
import { SamePersonDialog } from "@/components/profile/SamePersonDialog";
import { useAvatarCrop } from "@/components/profile/useAvatarCrop";
import {
  canManageAvatar,
  type AvatarEligibilityCaller,
} from "@/lib/members/avatar-eligibility";
import {
  LISTING_COLUMNS,
  matchingListings,
  samePersonSaved,
  type HouseholdListing,
} from "@/lib/households/samePerson";
import { JOIN_RELATIONSHIPS } from "@/lib/household";
import type { Profile, FamilyUnit, FamilyMemberRelationship, Gender } from "@/lib/types";
import { logError } from "@/lib/log";
import { isLocked, type ProfileRecords, recordsLabel } from "@/lib/integrations/records/labels";
import { LockedValue, RecordsNote } from "@/components/profile/RecordsNote";
import { FIELD_COLUMNS, type ValueField } from "@/supabase/functions/_shared/records-copy";

interface ProfileFormProps {
  profile: Profile;
  families: FamilyUnit[];
  /**
   * The member's own household. When set, last name and address default to
   * the household's and only appear as fields behind a "different from my
   * household" checkbox.
   */
  family?: FamilyUnit | null;
  /** Admin mode allows editing family assignment and the email */
  isAdmin?: boolean;
  /**
   * Identity + household context of the person editing, used to decide
   * whether they can write this profile's avatar object — see
   * lib/members/avatar-eligibility.ts for the exact predicate, which
   * mirrors the storage RLS policy's two write arms (self, and a household
   * leader with relationship primary/spouse editing another member of the
   * same household). Only the admin route needs to pass it — self- and
   * household-leader edits always have a matching storage write arm, so
   * when omitted the photo control is always shown. When provided and the
   * predicate fails, the control is hidden rather than shown and left to
   * fail (no matching storage write arm exists). The
   * form re-evaluates the predicate against the last *saved* family
   * assignment, so reassigning the member's family in this form updates
   * the control's visibility on save without a page refresh.
   */
  avatarCaller?: AvatarEligibilityCaller | null;
  /** A household primary/spouse is editing another member's profile. */
  editingOther?: boolean;
  /** Called after successful save so parent can refresh/redirect */
  onSaved?: () => void;
  /** Which details came from the church's records, for their labels and locks. */
  records?: ProfileRecords | null;
  /**
   * The person has no sign-in: an email is not required, hiding it is left
   * out, and a church admin who puts them in a household is asked whether they
   * are someone it already lists.
   */
  withoutAccount?: boolean;
  /**
   * The households where someone else with an account is Primary, which a church
   * admin can't make this person Primary of. Given for a person with an account.
   */
  householdsWithPrimary?: string[] | null;
  /**
   * The person's own Member since in each of their groups, and the church's
   * calendar day ("YYYY-MM-DD"). Given only by My profile: the church admin and
   * household forms leave it out, and so show no such field.
   */
  memberSince?: OwnMemberSince;
}

export interface OwnMemberSince {
  today: string;
  groups: { id: string; name: string; since: MemberSince | null }[];
}

const sincePrefix = (groupId: string) => `member_since_${groupId}_`;
const sinceFieldId = (groupId: string, field: keyof MemberSinceParts) => `${sincePrefix(groupId)}${field}`;

/** Form state — strings for all inputs (conversion happens on save) */
interface FormState {
  first_name: string;
  last_name: string;
  preferred_name: string;
  title: string;
  suffix: string;
  gender: Gender | null;
  email: string;
  phone_mobile: string;
  phone_home: string;
  phone_work: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  birth_month: string;
  birth_day: string;
  birth_year: string;
  occupation: string;
  employer: string;
  family_id: string;
  hide_email: boolean;
  is_unlisted: boolean;
}

function initialState(profile: Profile): FormState {
  return {
    first_name: profile.first_name || "",
    last_name: profile.last_name || "",
    preferred_name: profile.preferred_name || "",
    title: profile.title || "",
    suffix: profile.suffix || "",
    gender: profile.gender,
    email: profile.email || "",
    phone_mobile: formatPhone(profile.phone_mobile),
    phone_home: formatPhone(profile.phone_home),
    phone_work: formatPhone(profile.phone_work),
    address_line1: profile.address_line1 || "",
    address_line2: profile.address_line2 || "",
    city: profile.city || "",
    state: profile.state || "",
    postal_code: profile.postal_code || "",
    birth_month: profile.birth_month?.toString() || "",
    birth_day: profile.birth_day?.toString() || "",
    birth_year: profile.birth_year?.toString() || "",
    occupation: profile.occupation || "",
    employer: profile.employer || "",
    family_id: profile.family_id || "",
    hide_email: profile.hide_email ?? false,
    is_unlisted: profile.is_unlisted ?? false,
  };
}

/** Fields that can be marked invalid, keyed by their element id. */
type FieldErrors = Partial<
  Record<
    | "first_name"
    | "last_name"
    | "preferred_name"
    | "title"
    | "suffix"
    | "email"
    | "phone_mobile"
    | "phone_home"
    | "phone_work"
    | "birth_month"
    | "birth_day"
    | "birth_year"
    | "state"
    | "postal_code"
    | "relationship",
    string
  >
>;

/** A save waiting on whether the member is someone the household lists. */
interface SamePersonQuestion {
  /** Counts the questions asked, so each opens with nothing picked. */
  asked: number;
  member: { first_name: string | null; preferred_name: string | null };
  householdName: string;
  matches: HouseholdListing[];
  save: (listingId?: string) => Promise<void>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
// Raised by the database when a member without an account is given an address
// someone in the church already has or was invited at.
const EMAIL_IN_USE = "NA003";

export function ProfileForm({
  profile,
  families,
  family = null,
  isAdmin = false,
  editingOther = false,
  avatarCaller = null,
  onSaved,
  records = null,
  withoutAccount = false,
  householdsWithPrimary = null,
  memberSince,
}: ProfileFormProps) {
  const router = useRouter();
  const [state, setState] = useState<FormState>(initialState(profile));
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile.avatar_url);
  // The family assignment as last persisted — what the storage RLS policy
  // actually evaluates on an avatar write. The live state.family_id can
  // differ while the admin has an unsaved selection in the Household select,
  // so avatar-write eligibility is derived from this value, updated only
  // after a successful save.
  const [savedFamilyId, setSavedFamilyId] = useState<string | null>(
    profile.family_id,
  );
  // Every new member is stored as Primary, so the stored value means nothing
  // until they are in a household.
  const [savedRelationship, setSavedRelationship] = useState<FamilyMemberRelationship | "">(
    profile.family_id ? profile.relationship : "",
  );
  const [relationship, setRelationship] = useState(savedRelationship);
  const [question, setQuestion] = useState<SamePersonQuestion | null>(null);
  const [asking, setAsking] = useState(false);
  // Where focus goes when the question closes over a refused field.
  const refusedField = useRef<string | null>(null);

  // Household defaults: last name falls back to the household surname and
  // address to the household's address unless the member marks theirs different.
  const familySurname =
    (!isAdmin && family?.family_name?.replace(/\s+family$/i, "").trim()) || "";
  const [differentLastName, setDifferentLastName] = useState(
    !familySurname || (profile.last_name || "") !== familySurname,
  );
  const familyHasAddress = !!(family?.address_line1 || family?.city);
  const [differentAddress, setDifferentAddress] = useState(
    !familyHasAddress ||
      !!(profile.address_line1 || profile.address_line2 || profile.city),
  );
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [more, setMore] = useState<MoreDetailsState>(() => moreDetailsFromProfile(profile));
  const [moreErrors, setMoreErrors] = useState<MoreDetailsErrors>({});
  const sinceGroups = memberSince?.groups ?? [];
  const [sinceParts, setSinceParts] = useState<Record<string, MemberSinceParts>>(() =>
    Object.fromEntries(sinceGroups.map((g) => [g.id, memberSinceParts(g.since)])),
  );
  // What the database holds, so a second save sends only what changed since the first.
  const [savedSince, setSavedSince] = useState<Record<string, MemberSince | null>>(() =>
    Object.fromEntries(sinceGroups.map((g) => [g.id, g.since])),
  );
  const [sinceErrors, setSinceErrors] = useState<Record<string, MemberSinceErrors>>({});
  // A group joined while the form is open arrives with a refresh and has no draft yet: it starts from its own date.
  const partsOf = (group: OwnMemberSince["groups"][number]) => sinceParts[group.id] ?? memberSinceParts(group.since);
  const savedOf = (group: OwnMemberSince["groups"][number]) =>
    group.id in savedSince ? savedSince[group.id] : group.since;
  // An object, so a second submit with the same first error still refocuses.
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirmingRemovePhoto, setConfirmingRemovePhoto] = useState(false);
  const someoneElse = editingOther || isAdmin;
  const nameLocked = isLocked(records, "name");
  const titleLocked = isLocked(records, "title");
  const suffixLocked = isLocked(records, "suffix");
  const genderLocked = isLocked(records, "gender");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const supabase = createClient();

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setState((prev) => ({ ...prev, [key]: value }));
    // Blur rewrites the value through the same path; an unchanged value is not a fix.
    if (key in errors && value !== state[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key as keyof FieldErrors];
        return next;
      });
    }
  };

  // Focus waits for the render that ties the message to the field, so a
  // screen reader reads the message when focus lands.
  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  const uploadAvatar = async (file: File) => {
    setUploadingAvatar(true);
    try {
      const url = await uploadImage(
        file,
        "avatar",
        relObjectPath("profiles", profile.id, "avatar"),
      );
      // Persist on the profile so a refresh keeps the change even if the
      // user doesn't save the rest of the form.
      const { error } = await supabase
        .from("profiles")
        .update({ avatar_url: url })
        .eq("id", profile.id);
      if (error) throw error;
      // A freshly minted signed URL is already unique (its token), so the
      // new image shows immediately — no manual cache-busting needed.
      setAvatarUrl(await mintSignedUrl(url));
      toast.success("Photo updated.");
      // The frame shows the signed-in person's own photo and name.
      router.refresh();
    } catch (err) {
      logError("Failed to upload the photo", err);
      toast.error(failureMessage("upload the photo"));
    } finally {
      setUploadingAvatar(false);
    }
  };
  const {
    onPick: pickAvatar,
    triggerRef: avatarButtonRef,
    cropStep: avatarCropStep,
  } = useAvatarCrop(uploadAvatar);

  // Writing the church's value back is enough: the database marks the detail
  // as from the church's records again.
  const useChurchValue = async (field: ValueField) => {
    const label = recordsLabel(records, field);
    // A save in flight would write the form's older value over the restored one.
    if (saving) return;
    if (label?.kind !== "changed" || !label.churchValue) return;
    const value = label.churchValue;
    setRestoring(true);
    const claimed =
      field === "birthday" && removesBirthday(profile, { birth_month: (value.birth_month as number | null) ?? null })
        ? await clearClaimedBirthday(profile.id)
        : null;
    if (claimed?.error) {
      setRestoring(false);
      logError("Failed to clear the claimed birthday", claimed.error);
      toast.error(failureMessage("use your church's value"));
      return;
    }
    const { data: saved, error } = await supabase
      .from("profiles")
      .update(value)
      .eq("id", profile.id)
      .select("id");
    if (error || !saved?.length) {
      setRestoring(false);
      if (error) logError("Failed to use the church's value", error);
      toast.error(failureMessage("use your church's value"));
      return;
    }
    const text = (column: string) => (value[column] === null || value[column] === undefined ? "" : String(value[column]));
    const formValue = (column: string) =>
      column === "gender" ? value.gender ?? null : column.startsWith("phone_") ? formatPhone(text(column)) : text(column);
    setState((prev) => ({
      ...prev,
      ...(Object.fromEntries(
        FIELD_COLUMNS[field].filter((column) => column in prev).map((column) => [column, formValue(column)]),
      ) as Partial<FormState>),
    }));
    // Otherwise the next save swaps a restored surname for the household's.
    if (familySurname && FIELD_COLUMNS[field].includes("last_name")) {
      setDifferentLastName(text("last_name") !== familySurname);
    }
    // Still restoring until the photo shows, so Remove photo can't run in between.
    if (field === "photo") setAvatarUrl(await mintSignedUrl(text("avatar_url")));
    setRestoring(false);
    if (claimed?.kept) toast.info(`Your church's value is back. ${CLAIMED_BIRTHDAY_KEPT}`);
    else toast.success("Your church's value is back.");
    router.refresh();
  };

  const removePhoto = async () => {
    setUploadingAvatar(true);
    try {
      // Cleared first, so a failed write never leaves the profile pointing at a deleted image;
      // the dialog stays open on any failure, and confirming again retries both steps.
      const { data: saved, error } = await supabase
        .from("profiles")
        .update({ avatar_url: null })
        .eq("id", profile.id)
        .select("id");
      if (error || !saved?.length) throw error ?? new Error("No profile row updated");
      // The profile no longer shows the photo even if the delete below fails.
      setAvatarUrl(null);
      router.refresh();
      // Only the person's own upload: the church's photo is stored under its own key,
      // so "Use your church's value" can bring it back.
      await deleteImage("avatar", relObjectPath("profiles", profile.id, "avatar"));
    } catch (err) {
      logError("Failed to remove the photo", err);
      toast.error(failureMessage("remove the photo"));
      return;
    } finally {
      setUploadingAvatar(false);
    }
    setConfirmingRemovePhoto(false);
    toast.success("Photo removed.");
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (restoring) return;
    setSaving(true);

    // Sanitize + normalize everything before writing.
    const firstName = titleCaseName(state.first_name);
    const lastName =
      familySurname && !differentLastName
        ? familySurname
        : titleCaseName(state.last_name);
    const preferredName = titleCaseName(state.preferred_name);
    // Not title-cased: that would turn "MD" into "Md".
    const title = trimText(state.title);
    const suffix = trimText(state.suffix);
    // Unchecked "different address" means: use the family's address (blank).
    const ownAddress = !familyHasAddress || differentAddress;
    const city = ownAddress ? titleCaseCity(state.city) : null;
    const stateCode = ownAddress ? normalizeState(state.state) : null;
    const postal =
      ownAddress && state.postal_code
        ? normalizePostalCode(state.postal_code)
        : null;

    const phoneMobile = state.phone_mobile
      ? normalizePhone(state.phone_mobile)
      : null;
    const phoneHome = state.phone_home
      ? normalizePhone(state.phone_home)
      : null;
    const phoneWork = state.phone_work
      ? normalizePhone(state.phone_work)
      : null;

    const birthday = {
      month: state.birth_month,
      day: state.birth_day,
      year: state.birth_year,
    };

    // Collected in the order the fields appear, so the first key is the
    // field focus moves to.
    const found: FieldErrors = {};
    const firstNameError = nameLocked ? undefined : nameFieldError(firstName, "first name", true);
    if (firstNameError) found.first_name = firstNameError;
    const lastNameError = nameLocked ? undefined : nameFieldError(lastName, "last name", true);
    if (lastNameError) found.last_name = lastNameError;
    const preferredNameError = nameFieldError(preferredName, "preferred name", false);
    if (preferredNameError) found.preferred_name = preferredNameError;
    const titleError = titleLocked ? undefined : nameAffixError(title, "title");
    if (titleError) found.title = titleError;
    const suffixError = suffixLocked ? undefined : nameAffixError(suffix, "suffix");
    if (suffixError) found.suffix = suffixError;
    // Only admins can edit the email; a member's own is managed in Settings.
    const email = state.email.trim();
    if (isAdmin && !email) {
      if (!withoutAccount) found.email = "Enter an email address.";
    } else if (isAdmin && !EMAIL_PATTERN.test(email)) {
      found.email = "Enter an email address like name@example.com.";
    }

    if (state.phone_mobile && !phoneMobile) {
      found.phone_mobile = "Enter a valid phone number.";
    }
    if (state.phone_home && !phoneHome) {
      found.phone_home = "Enter a valid phone number.";
    }
    if (state.phone_work && !phoneWork) {
      found.phone_work = "Enter a valid phone number.";
    }

    Object.assign(found, birthdayErrors(birthday));

    // state/zip normalize to null on malformed input.
    if (ownAddress && state.state && !stateCode) {
      found.state = "Enter a 2-letter state, like TX.";
    }
    if (ownAddress && state.postal_code && !postal) {
      found.postal_code = "Enter a 5-digit ZIP code, or ZIP+4.";
    }
    const placed = isAdmin && !!state.family_id;
    if (placed && !relationship) found.relationship = "Choose their relationship.";

    // Only the person adds these, so someone else's save leaves them as they are.
    const moreResult = someoneElse ? null : moreDetailsUpdates(more);
    setMoreErrors(moreResult?.errors ?? {});

    const sinceFound: Record<string, MemberSinceErrors> = {};
    let sinceInvalid: string | undefined;
    for (const group of sinceGroups) {
      const groupErrors = memberSinceErrors(partsOf(group), memberSince!.today);
      const field = (Object.keys(groupErrors) as (keyof MemberSinceParts)[])[0];
      if (!field) continue;
      sinceFound[group.id] = groupErrors;
      sinceInvalid ??= sinceFieldId(group.id, field);
    }
    setSinceErrors(sinceFound);
    const sinceChanges = sinceGroups
      .map((group) => ({ groupId: group.id, value: memberSinceValue(partsOf(group)), saved: savedOf(group) }))
      .filter((change) => !sameMemberSince(change.value, change.saved));

    setErrors(found);
    const firstInvalid = Object.keys(found)[0] ?? Object.keys(moreResult?.errors ?? {})[0] ?? sinceInvalid;
    if (firstInvalid) {
      setSaving(false);
      setFocusTarget({
        id:
          firstInvalid === "last_name" && familySurname && !differentLastName
            ? "different_last_name"
            : firstInvalid,
      });
      return;
    }

    // A locked detail is the church's: it isn't sent, and the database would keep it anyway.
    const updates = {
      ...(nameLocked ? {} : { first_name: firstName, last_name: lastName }),
      preferred_name: preferredName,
      ...(titleLocked ? {} : { title }),
      ...(suffixLocked ? {} : { suffix }),
      ...(genderLocked ? {} : { gender: state.gender }),
      // The email field is disabled for non-admins (changed via Settings),
      // and the database refuses profiles.email on non-admin updates (RLS pins
      // your own, a trigger refuses anyone else's) — don't send it.
      ...(isAdmin ? { email: normalizeEmail(state.email) } : {}),
      phone_mobile: phoneMobile,
      phone_home: phoneHome,
      phone_work: phoneWork,
      address_line1: ownAddress ? titleCaseStreet(state.address_line1) : null,
      address_line2: ownAddress ? titleCaseStreet(state.address_line2) : null,
      city,
      state: stateCode,
      postal_code: postal,
      ...birthdayColumns(birthday),
      occupation: trimText(state.occupation),
      employer: trimText(state.employer),
      hide_email: state.hide_email,
      is_unlisted: state.is_unlisted,
      ...(moreResult?.columns ?? {}),
    };

    // Sent only when changed here, so a form left open can't undo a newer change.
    const familyId = state.family_id || null;
    const moved = isAdmin && familyId !== savedFamilyId;
    const household = {
      ...(moved ? { family_id: familyId } : {}),
      ...(placed && relationship && (moved || relationship !== savedRelationship) ? { relationship } : {}),
    };

    const save = async (listingId?: string) => {
      setSaving(true);
      refusedField.current = null;
      const claimed = removesBirthday(profile, updates) ? await clearClaimedBirthday(profile.id) : null;
      if (claimed?.error) {
        setSaving(false);
        logError("Failed to clear the claimed birthday", claimed.error);
        toast.error(failureMessage("save the profile"));
        return;
      }

      // A write a policy filters out answers with no error and no row. The
      // details go before a tie, so a refused one leaves the household as it was.
      const { data: saved, error } = await supabase
        .from("profiles")
        .update(listingId ? updates : { ...updates, ...household })
        .eq("id", profile.id)
        .select("id");
      const placing =
        listingId && !error && saved.length > 0
          ? await supabase.rpc("place_member_as_listing", {
              _member_id: profile.id,
              _listing_id: listingId,
              _household_id: familyId!,
              _relationship: relationship,
            })
          : null;

      // Each date is its own write, after the details: a refused detail leaves the dates as they were.
      let sinceRefused: { groupId: string; errors: MemberSinceErrors | null } | null = null;
      if (!error && saved.length > 0 && !placing?.error) {
        for (const change of sinceChanges) {
          const result = await saveMemberSince(supabase, change.groupId, profile.id, change.value);
          if (!result.ok) {
            sinceRefused = { groupId: change.groupId, errors: result.errors };
            break;
          }
          setSavedSince((current) => ({ ...current, [change.groupId]: change.value }));
        }
      }

      setSaving(false);

      if (error?.code === EMAIL_IN_USE) {
        setErrors({ email: "Someone in this church already uses that email." });
        refusedField.current = "email";
        setFocusTarget({ id: "email" });
        return;
      }
      const refused = moreDetailsDatabaseError(error);
      if (refused) {
        setMoreErrors(refused);
        setFocusTarget({ id: Object.keys(refused)[0] });
        return;
      }
      if (error || saved.length === 0) {
        if (error) logError("Failed to save the profile", error);
        toast.error(failureMessage("save the profile"));
        return;
      }
      if (placing?.error) {
        logError("Failed to put the member in the household", placing.error);
        toast.error(failureMessage("save the profile"));
        return;
      }

      if (sinceRefused) {
        const { groupId, errors: refusedErrors } = sinceRefused;
        const field = refusedErrors ? (Object.keys(refusedErrors) as (keyof MemberSinceParts)[])[0] : undefined;
        if (refusedErrors && field) {
          setSinceErrors({ [groupId]: refusedErrors });
          setFocusTarget({ id: sinceFieldId(groupId, field) });
        } else {
          toast.error(failureMessage("save Member since"));
        }
        return;
      }

      if (isAdmin) {
        setSavedFamilyId(familyId);
        setSavedRelationship(placed ? relationship : "");
      }
      // A detail saved blank was removed, so it goes back to its Add button; an edit
      // made while the write was in flight is kept instead.
      if (moreResult) setMore((current) => (current === more ? moreDetailsFromProfile(moreResult.columns) : current));
      if (listingId) toast.success(samePersonSaved(updates.first_name ?? state.first_name));
      else if (claimed?.kept) toast.info(`Profile saved. ${CLAIMED_BIRTHDAY_KEPT}`);
      else toast.success("Profile saved.");
      router.refresh();
      onSaved?.();
    };

    if (withoutAccount && placed && moved) {
      const { data: listings, error } = await supabase
        .from("family_members")
        .select(LISTING_COLUMNS)
        .eq("family_id", state.family_id)
        .order("first_name")
        .order("id")
        .returns<HouseholdListing[]>();
      if (error) {
        setSaving(false);
        logError("Failed to read who the household lists", error);
        toast.error(failureMessage("save the profile"));
        return;
      }
      const member = { id: profile.id, first_name: firstName, last_name: lastName, preferred_name: preferredName };
      const matches = matchingListings(member, listings);
      if (matches.length > 0) {
        setSaving(false);
        refusedField.current = null;
        setQuestion((last) => ({
          asked: (last?.asked ?? 0) + 1,
          member,
          householdName: families.find((f) => f.id === state.family_id)?.family_name ?? "",
          matches,
          save,
        }));
        setAsking(true);
        return;
      }
    }
    await save();
  };

  const answer = async (listingId?: string) => {
    await question?.save(listingId);
    setAsking(false);
  };

  // Recomputed per render so a saved family reassignment immediately
  // shows or hides the photo control. No caller context means a route
  // whose write arm is guaranteed (self-edit, household-leader edit).
  const avatarWritable =
    !avatarCaller ||
    canManageAvatar(avatarCaller, { id: profile.id, family_id: savedFamilyId });

  // Someone else's address is a church admin's to read, not the household's.
  const canSeeEmail = isAdmin || !editingOther;

  const householdItems = [
    { value: "none", label: "No household" },
    ...families.map((f) => ({ value: f.id, label: f.family_name })),
  ];
  const savedAsPrimary = savedRelationship === "primary" && state.family_id === savedFamilyId;
  const needsPrimary =
    !withoutAccount && householdsWithPrimary !== null && !householdsWithPrimary.includes(state.family_id);
  const relationshipItems: readonly { value: FamilyMemberRelationship; label: string }[] =
    savedAsPrimary || needsPrimary
      ? [{ value: "primary", label: "Primary" }, ...JOIN_RELATIONSHIPS]
      : JOIN_RELATIONSHIPS;

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Card>
        <CardContent className="space-y-5 pt-6">
          {!isAdmin && <DirectoryNotice also="Title isn't shown there. Gender shows only as Son or Daughter, for someone listed as a child in a household or under Family." />}

          {(!nameLocked || isAdmin) && <RequiredLegend />}

          {/* Photo — hidden for admins editing a profile they have no
              storage write arm for: not themselves, and not a household
              they lead (relationship primary/spouse) with the target.
              Follows the last saved family assignment, so reassigning
              the family in this form updates it on save. */}
          {avatarWritable && (
            <div id="profile-photo" className="flex flex-wrap items-center gap-5">
              <Avatar className="h-20 w-20 shrink-0">
                {avatarUrl && <AvatarImage src={avatarUrl} alt="Profile photo" />}
                <AvatarFallback className="bg-brand-primary text-2xl text-white">
                  {initials(state)}
                </AvatarFallback>
              </Avatar>
              <Button
                ref={avatarButtonRef}
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingAvatar}
              >
                <Camera className="mr-2 h-5 w-5" aria-hidden="true" />
                {uploadingAvatar ? "Uploading…" : "Change photo"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={pickAvatar}
                className="hidden"
              />
              {avatarCropStep}
              {avatarUrl && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmingRemovePhoto(true)}
                  disabled={uploadingAvatar || restoring}
                >
                  <Trash2 className="mr-2 h-5 w-5" aria-hidden="true" />
                  Remove photo
                </Button>
              )}
              <ConfirmDialog
                open={confirmingRemovePhoto}
                onOpenChange={setConfirmingRemovePhoto}
                title={someoneElse ? "Remove this photo?" : "Remove your photo?"}
                description="Initials show in its place."
                confirmLabel="Remove photo"
                pendingLabel="Removing…"
                onConfirm={removePhoto}
                finalFocus={avatarUrl ? undefined : avatarButtonRef}
              />
              <div className="basis-full">
                <RecordsNote records={records} field="photo" onUseChurchValue={useChurchValue} busy={restoring || saving} />
              </div>
            </div>
          )}

          {/* Name */}
          {nameLocked ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <LockedValue id="first_name" label="First name" value={state.first_name} />
              <LockedValue id="last_name" label="Last name" value={state.last_name} />
            </div>
          ) : (
          <div className={familySurname ? "space-y-2" : "grid gap-4 sm:grid-cols-2"}>
            <div className="space-y-2">
              <Label htmlFor="first_name" className="text-base" required>
                First name
              </Label>
              <Input
                id="first_name"
                value={state.first_name}
                onChange={(e) => update("first_name", e.target.value)}
                onBlur={(e) =>
                  update("first_name", titleCaseName(e.target.value) || "")
                }
                required
                className="py-5 text-base"
                {...invalidFieldProps("first_name", errors.first_name)}
              />
              <FieldError fieldId="first_name" message={errors.first_name} />
            </div>
            {familySurname && (
              <CheckRow
                id="different_last_name"
                label={`My last name is different from my household's (${familySurname})`}
                checked={differentLastName}
                onChange={(checked) => {
                  setDifferentLastName(checked);
                  setErrors((prev) => {
                    const next = { ...prev };
                    delete next.last_name;
                    return next;
                  });
                }}
                error={!differentLastName ? errors.last_name : undefined}
              />
            )}
            {(!familySurname || differentLastName) && (
              <div className="space-y-2">
                <Label htmlFor="last_name" className="text-base" required>
                  Last name
                </Label>
                <Input
                  id="last_name"
                  value={state.last_name}
                  onChange={(e) => update("last_name", e.target.value)}
                  onBlur={(e) =>
                    update("last_name", titleCaseName(e.target.value) || "")
                  }
                  required
                  className="py-5 text-base"
                  {...invalidFieldProps("last_name", errors.last_name)}
                />
                <FieldError fieldId="last_name" message={errors.last_name} />
              </div>
            )}
            <div className="sm:col-span-2">
              <RecordsNote records={records} field="name" onUseChurchValue={useChurchValue} busy={restoring || saving} />
            </div>
          </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="preferred_name" className="text-base">
              Preferred name
            </Label>
            <Input
              id="preferred_name"
              value={state.preferred_name}
              onChange={(e) => update("preferred_name", e.target.value)}
              onBlur={(e) =>
                update("preferred_name", titleCaseName(e.target.value) || "")
              }
              className="py-5 text-base"
              {...invalidFieldProps("preferred_name", errors.preferred_name)}
            />
            <FieldError fieldId="preferred_name" message={errors.preferred_name} />
            <RecordsNote records={records} field="preferred_name" onUseChurchValue={useChurchValue} busy={restoring || saving} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {titleLocked ? (
              <LockedValue id="title" label="Title" value={state.title} />
            ) : (
            <div className="space-y-2">
              <Label htmlFor="title" className="text-base">
                Title
              </Label>
              <Input
                id="title"
                value={state.title}
                onChange={(e) => update("title", e.target.value)}
                className="py-5 text-base"
                {...invalidFieldProps("title", errors.title)}
              />
              <FieldError fieldId="title" message={errors.title} />
              <RecordsNote records={records} field="title" onUseChurchValue={useChurchValue} busy={restoring || saving} />
            </div>
            )}
            {suffixLocked ? (
              <LockedValue id="suffix" label="Suffix" value={state.suffix} />
            ) : (
            <div className="space-y-2">
              <Label htmlFor="suffix" className="text-base">
                Suffix
              </Label>
              <Input
                id="suffix"
                value={state.suffix}
                onChange={(e) => update("suffix", e.target.value)}
                className="py-5 text-base"
                {...invalidFieldProps("suffix", errors.suffix)}
              />
              <FieldError fieldId="suffix" message={errors.suffix} />
              <RecordsNote records={records} field="suffix" onUseChurchValue={useChurchValue} busy={restoring || saving} />
            </div>
            )}
          </div>
          <p className="text-base text-muted-foreground">
            A title, like Dr. or Pastor, shows only on this profile and a group&apos;s Leadership
            list. A suffix, like Jr. or III, shows after the name everywhere.
          </p>

          <Separator />

          {/* Email */}
          <div className="space-y-2">
            {canSeeEmail && (
              <>
                <Label htmlFor="email" className="text-base" required={isAdmin && !withoutAccount}>
                  Email
                </Label>
                <Input
                  id="email"
                  type="email"
                  value={state.email}
                  onChange={(e) => update("email", e.target.value)}
                  disabled={!isAdmin}
                  aria-required={(isAdmin && !withoutAccount) || undefined}
                  className="py-5 text-base"
                  {...invalidFieldProps("email", errors.email)}
                />
                <FieldError fieldId="email" message={errors.email} />
                {!isAdmin && <EmailChangeHint />}
              </>
            )}
            {!withoutAccount && (
              <CheckRow
                id="hide_email"
                label={someoneElse ? "Hide email from the directory" : "Hide my email from the directory"}
                checked={state.hide_email}
                onChange={(v) => update("hide_email", v)}
              />
            )}
          </div>

          {/* Phones */}
          <div className="space-y-2">
            <Label htmlFor="phone_mobile" className="text-base">
              Mobile phone
            </Label>
            <Input
              id="phone_mobile"
              type="tel"
              inputMode="tel"
              value={state.phone_mobile}
              onChange={(e) =>
                update("phone_mobile", formatPhoneAsYouType(e.target.value))
              }
              className="py-5 text-base"
              {...invalidFieldProps("phone_mobile", errors.phone_mobile)}
            />
            <FieldError fieldId="phone_mobile" message={errors.phone_mobile} />
            <RecordsNote records={records} field="phone_mobile" onUseChurchValue={useChurchValue} busy={restoring || saving} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone_home" className="text-base">
              Home phone
            </Label>
            <Input
              id="phone_home"
              type="tel"
              inputMode="tel"
              value={state.phone_home}
              onChange={(e) =>
                update("phone_home", formatPhoneAsYouType(e.target.value))
              }
              className="py-5 text-base"
              {...invalidFieldProps("phone_home", errors.phone_home)}
            />
            <FieldError fieldId="phone_home" message={errors.phone_home} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone_work" className="text-base">
              Work phone
            </Label>
            <Input
              id="phone_work"
              type="tel"
              inputMode="tel"
              value={state.phone_work}
              onChange={(e) =>
                update("phone_work", formatPhoneAsYouType(e.target.value))
              }
              className="py-5 text-base"
              {...invalidFieldProps("phone_work", errors.phone_work)}
            />
            <FieldError fieldId="phone_work" message={errors.phone_work} />
            <RecordsNote records={records} field="phone_work" onUseChurchValue={useChurchValue} busy={restoring || saving} />
          </div>

          <Separator />

          {/* Birthday */}
          <div className="space-y-2">
            <Label className="text-base">
              Birthday
            </Label>
            <div className="grid grid-cols-[1.6fr_1fr_1fr] gap-3">
              <MonthSelect
                id="birth_month"
                aria-label="Month"
                value={state.birth_month}
                onChange={(month) => {
                  update("birth_month", month);
                  if (!month) {
                    update("birth_day", "");
                    update("birth_year", "");
                    // An already-empty day or year is no change to `update`, so its message would stay.
                    setErrors((prev) => {
                      const next = { ...prev };
                      delete next.birth_day;
                      delete next.birth_year;
                      return next;
                    });
                  }
                }}
                error={errors.birth_month}
              />
              <Input
                id="birth_day"
                type="number"
                min="1"
                max="31"
                placeholder="Day"
                value={state.birth_day}
                onChange={(e) => update("birth_day", e.target.value)}
                className="py-5 text-base"
                aria-label="Day"
                {...invalidFieldProps("birth_day", errors.birth_day)}
              />
              <Input
                id="birth_year"
                type="number"
                min="1900"
                max="2100"
                placeholder="Year"
                value={state.birth_year}
                onChange={(e) => update("birth_year", e.target.value)}
                className="py-5 text-base"
                aria-label="Year"
                {...invalidFieldProps("birth_year", errors.birth_year)}
              />
            </div>
            <FieldError fieldId="birth_month" message={errors.birth_month} />
            <FieldError fieldId="birth_day" message={errors.birth_day} />
            <FieldError fieldId="birth_year" message={errors.birth_year} />
            <p className="text-base text-muted-foreground">
              The year is optional.
            </p>
            <RecordsNote records={records} field="birthday" onUseChurchValue={useChurchValue} busy={restoring || saving} />
          </div>

          {genderLocked ? (
            <LockedValue
              id="gender-label"
              label="Gender"
              value={state.gender === "male" ? "Male" : state.gender === "female" ? "Female" : ""}
            />
          ) : (
          <div className="space-y-2">
            <p id="gender-label" className="text-base font-medium">
              Gender
            </p>
            <GenderChoice
              labelledBy="gender-label"
              value={state.gender}
              onChange={(v) => update("gender", v)}
            />
            <RecordsNote records={records} field="gender" onUseChurchValue={useChurchValue} busy={restoring || saving} />
            <p className="text-base text-muted-foreground">
              Lets people filter the directory by Male or Female. Someone listed as a child in a
              household or under Family shows as Son or Daughter.
            </p>
          </div>
          )}

          <Separator />

          {/* Address */}
          {familyHasAddress && (
            <CheckRow
              id="different_address"
              label="My address is different from my household's"
              checked={differentAddress}
              onChange={setDifferentAddress}
            />
          )}
          {(!familyHasAddress || differentAddress) && (
            <>
              <div className="space-y-2">
                <Label htmlFor="address_line1" className="text-base">
                  Street address
                </Label>
                <Input
                  id="address_line1"
                  value={state.address_line1}
                  onChange={(e) => update("address_line1", e.target.value)}
                  onBlur={(e) =>
                    update(
                      "address_line1",
                      titleCaseStreet(e.target.value) || "",
                    )
                  }
                  className="py-5 text-base"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="address_line2" className="text-base">
                  Apt / unit
                </Label>
                <Input
                  id="address_line2"
                  value={state.address_line2}
                  onChange={(e) => update("address_line2", e.target.value)}
                  onBlur={(e) =>
                    update(
                      "address_line2",
                      titleCaseStreet(e.target.value) || "",
                    )
                  }
                  className="py-5 text-base"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                <div className="space-y-2 sm:col-span-3">
                  <Label htmlFor="city" className="text-base">
                    City
                  </Label>
                  <Input
                    id="city"
                    value={state.city}
                    onChange={(e) => update("city", e.target.value)}
                    onBlur={(e) =>
                      update("city", titleCaseCity(e.target.value) || "")
                    }
                    className="py-5 text-base"
                  />
                </div>
                <div className="space-y-2 sm:col-span-1">
                  <Label htmlFor="state" className="text-base">
                    State
                  </Label>
                  <Input
                    id="state"
                    value={state.state}
                    onChange={(e) =>
                      update("state", e.target.value.toUpperCase())
                    }
                    maxLength={2}
                    className="py-5 text-base uppercase"
                    {...invalidFieldProps("state", errors.state)}
                  />
                  <FieldError fieldId="state" message={errors.state} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="postal_code" className="text-base">
                    ZIP
                  </Label>
                  <Input
                    id="postal_code"
                    value={state.postal_code}
                    onChange={(e) => update("postal_code", e.target.value)}
                    className="py-5 text-base"
                    {...invalidFieldProps("postal_code", errors.postal_code)}
                  />
                  <FieldError fieldId="postal_code" message={errors.postal_code} />
                </div>
              </div>
            </>
          )}

          <Separator />

          {/* Occupation */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="occupation" className="text-base">
                Occupation
              </Label>
              <Input
                id="occupation"
                value={state.occupation}
                onChange={(e) => update("occupation", e.target.value)}
                className="py-5 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="employer" className="text-base">
                Employer
              </Label>
              <Input
                id="employer"
                value={state.employer}
                onChange={(e) => update("employer", e.target.value)}
                className="py-5 text-base"
              />
            </div>
          </div>
          <p className="text-base text-muted-foreground">
            {someoneElse
              ? "Sharing what they do helps people in their groups find help from someone they know."
              : "Sharing what you do helps people in your groups find help from someone they know."}
          </p>

          <Separator />

          {!someoneElse && (
            <>
              <MoreDetails
                state={more}
                onChange={(next) => {
                  setMore(next);
                  setMoreErrors({});
                }}
                errors={moreErrors}
                onFocus={(id) => setFocusTarget({ id })}
              />
              <Separator />
            </>
          )}

          {sinceGroups.map((group) => (
            <div key={group.id} className="space-y-4">
              <fieldset className="space-y-2">
                <legend className="mb-2 text-base font-medium">
                  {MEMBER_SINCE_LABEL}
                  {sinceGroups.length > 1 && (
                    <span className="block font-normal text-muted-foreground">{group.name}</span>
                  )}
                </legend>
                <MemberSinceFields
                  idPrefix={sincePrefix(group.id)}
                  parts={partsOf(group)}
                  errors={sinceErrors[group.id] ?? {}}
                  onChange={(next) => {
                    setSinceParts((current) => ({ ...current, [group.id]: next }));
                    setSinceErrors((current) => ({ ...current, [group.id]: {} }));
                  }}
                />
                <p className="text-base text-muted-foreground">
                  {state.is_unlisted ? HIDDEN_OWN_HELP : ownHelp(group.name)}
                </p>
              </fieldset>
              <Separator />
            </div>
          ))}

          {/* Directory listing */}
          <div className="space-y-1">
            <CheckRow
              id="is_unlisted"
              label={someoneElse ? "Hide details from the directory" : "Hide my details from the directory"}
              checked={state.is_unlisted}
              onChange={(v) => update("is_unlisted", v)}
            />
            <p className="text-base text-muted-foreground">
              {someoneElse
                ? "People in their groups still see their name and photo, and that they're in the group. Nothing else from their profile shows in the directory. When everyone in the household who has an account and isn't pending is hidden, the household leaves the directory too."
                : "People in your groups still see your name and photo, and that you're in the group. Nothing else from your profile shows in the directory. When everyone in your household who has an account and isn't pending is hidden, the household leaves the directory too."}
            </p>
            <p className="text-base text-muted-foreground">
              {someoneElse
                ? "Their family links don't show while they are hidden."
                : "Your family links don't show while you are hidden."}
            </p>
          </div>

          {/* Household assignment (admin only) */}
          {isAdmin && (
            <>
              <Separator />
              <div className="space-y-2">
                <Label htmlFor="family_id" className="text-base">
                  Household
                </Label>
                <Select
                  items={householdItems}
                  value={state.family_id || "none"}
                  onValueChange={(v) => {
                    const next = !v || v === "none" ? "" : v;
                    if (next === state.family_id) return;
                    update("family_id", next);
                    setRelationship(next && next === savedFamilyId ? savedRelationship : "");
                    setErrors((prev) => ({ ...prev, relationship: undefined }));
                  }}
                >
                  <SelectTrigger id="family_id" className="py-5 text-base">
                    <SelectValue placeholder="No household" />
                  </SelectTrigger>
                  <SelectContent>
                    {householdItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Link
                  href="/admin/families"
                  className="inline-flex min-h-11 items-center text-base font-semibold text-brand-primary-text underline underline-offset-4"
                >
                  Manage households
                </Link>
              </div>
              {state.family_id && (
                <div className="space-y-2">
                  <Label htmlFor="relationship" className="text-base" required>
                    Relationship
                  </Label>
                  <Select
                    items={relationshipItems}
                    value={relationship || null}
                    onValueChange={(v) => {
                      if (!v) return;
                      setRelationship(v);
                      setErrors((prev) => ({ ...prev, relationship: undefined }));
                    }}
                  >
                    <SelectTrigger
                      id="relationship"
                      className="w-full py-5 text-base"
                      aria-required="true"
                      {...invalidFieldProps("relationship", errors.relationship)}
                    >
                      <SelectValue placeholder="Choose a relationship" />
                    </SelectTrigger>
                    <SelectContent>
                      {relationshipItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError fieldId="relationship" message={errors.relationship} />
                </div>
              )}
            </>
          )}

          <div className="border-t pt-5">
            <Button
              type="submit"
              size="lg"
              disabled={saving || restoring}
              className="text-base"
            >
              <Check className="mr-2 h-5 w-5" aria-hidden="true" />
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </CardContent>
      </Card>
      {question && (
        <SamePersonDialog
          key={question.asked}
          open={asking}
          member={question.member}
          householdName={question.householdName}
          matches={question.matches}
          saving={saving}
          onSame={(listingId) => void answer(listingId)}
          onDifferent={() => void answer()}
          onCancel={() => setAsking(false)}
          finalFocus={() => (refusedField.current && document.getElementById(refusedField.current)) || true}
        />
      )}
    </form>
  );
}
