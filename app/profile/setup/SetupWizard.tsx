"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { mintSignedUrl, uploadImage } from "@/lib/storage/upload";
import { relObjectPath } from "@/lib/storage/paths";
import {
  titleCaseName,
  normalizePhone,
  formatPhoneAsYouType,
} from "@/lib/sanitize";
import { failureMessage } from "@/lib/errorCopy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { CheckRow } from "@/components/profile/CheckRow";
import { ShareDetailsRow } from "@/components/profile/ShareDetailsRow";
import { AnniversaryFields, type AnniversaryField } from "@/components/profile/AnniversaryFields";
import { ChildListingNotice, DirectoryNotice } from "@/components/profile/DirectoryNotice";
import {
  JOIN_RELATIONSHIPS,
  canChangeHousehold,
  isChildWithoutAccount,
  type JoinRelationship,
} from "@/lib/household";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LockedValue } from "@/components/profile/RecordsNote";
import { isLocked, type ProfileRecords } from "@/lib/integrations/records/labels";
import { anniversaryColumns, birthdayColumns } from "@/components/profile/birthday";
import { MonthSelect } from "@/components/profile/MonthSelect";
import { useAvatarCrop } from "@/components/profile/useAvatarCrop";
import { CLAIMED_BIRTHDAY_KEPT, clearClaimedBirthday, removesBirthday } from "@/components/profile/claimedBirthday";
import { relLabel } from "@/components/directory/utils";
import { toast } from "sonner";
import { Camera, Check, Plus } from "lucide-react";
import type { Profile, FamilyMemberRelationship, Gender } from "@/lib/types";
import { GenderChoice } from "@/components/profile/GenderChoice";
import {
  aboutYouErrors,
  contactErrors,
  householdErrors,
  personErrors,
  type PersonDraft,
  type StepErrors,
} from "./setupValidation";
import { logError, logWarn } from "@/lib/log";
import { EmailChangeHint } from "@/components/profile/EmailChangeHint";
import { forgetSetupRedirects } from "./actions";
import { FamilyQuestion } from "./FamilyQuestion";
import { questionHouseholds, SETUP_FAILED, type FamilyChoices, type FoundHousehold } from "@/lib/family/links";
import { askFamilyInSetup } from "@/lib/family/reads";

interface PendingPerson extends PersonDraft {
  tempId: string;
  relationship: FamilyMemberRelationship;
}

/** Each step's label in the progress list is also its heading. */
const INTAKE_TIMEOUT_MS = 10_000;

const STEPS = ["About you", "Gender", "Contact", "Household", "Work"] as const;
type StepName = (typeof STEPS)[number];

const ADDABLE: { relationship: FamilyMemberRelationship; label: string }[] = [
  { relationship: "spouse", label: "Add spouse" },
  { relationship: "child", label: "Add child" },
  { relationship: "parent", label: "Add parent" },
  { relationship: "other", label: "Add someone else" },
];

const NO_ANNIVERSARY = { month: "", day: "", year: "" };

const EMPTY_DRAFT: PersonDraft = {
  first_name: "",
  last_name: "",
  birth_month: "",
  birth_day: "",
  birth_year: "",
};

const ANNIVERSARY_PART: Record<AnniversaryField, "month" | "day" | "year"> = {
  anniversary_month: "month",
  anniversary_day: "day",
  anniversary_year: "year",
};

function StepHeading({ name, intro }: { name: StepName; intro: string }) {
  return (
    <div>
      <h2 className="mb-1 text-2xl">{name}</h2>
      <p className="text-base text-muted-foreground">{intro}</p>
    </div>
  );
}

function BirthdayFields({
  idPrefix,
  month,
  day,
  year,
  hideYear = false,
  onChange,
  errors,
}: {
  idPrefix: string;
  month: string;
  day: string;
  year: string;
  hideYear?: boolean;
  onChange: (field: "birth_month" | "birth_day" | "birth_year", value: string) => void;
  errors: StepErrors;
}) {
  const id = (field: string) => `${idPrefix}${field}`;
  return (
    <>
      <div className={hideYear ? "grid grid-cols-[1.6fr_1fr] gap-3" : "grid grid-cols-[1.6fr_1fr_1fr] gap-3"}>
        <MonthSelect
          id={id("birth_month")}
          aria-label="Month"
          value={month}
          onChange={(value) => {
            onChange("birth_month", value);
            if (!value) {
              onChange("birth_day", "");
              onChange("birth_year", "");
            }
          }}
          error={errors[id("birth_month")]}
        />
        <Input
          id={id("birth_day")}
          type="number"
          min="1"
          max="31"
          placeholder="Day"
          aria-label="Day"
          value={day}
          onChange={(e) => onChange("birth_day", e.target.value)}
          className="py-5 text-base"
          {...invalidFieldProps(id("birth_day"), errors[id("birth_day")])}
        />
        {!hideYear && (
          <Input
            id={id("birth_year")}
            type="number"
            min="1900"
            placeholder="Year"
            aria-label="Year"
            value={year}
            onChange={(e) => onChange("birth_year", e.target.value)}
            className="py-5 text-base"
            {...invalidFieldProps(id("birth_year"), errors[id("birth_year")])}
          />
        )}
      </div>
      <FieldError fieldId={id("birth_month")} message={errors[id("birth_month")]} />
      <FieldError fieldId={id("birth_day")} message={errors[id("birth_day")]} />
      <FieldError fieldId={id("birth_year")} message={errors[id("birth_year")]} />
    </>
  );
}

// Module level so a parent re-render never remounts it and drops focus.
function PersonAddForm({
  label,
  relationship,
  draft,
  setDraft,
  lastNameFallback,
  legendAbove,
  errors,
  onAdd,
  onCancel,
}: {
  label: string;
  relationship: FamilyMemberRelationship;
  draft: PersonDraft;
  setDraft: React.Dispatch<React.SetStateAction<PersonDraft>>;
  lastNameFallback: string;
  /** The step already says what the asterisk means. */
  legendAbove: boolean;
  errors: StepErrors;
  onAdd: () => void;
  onCancel: () => void;
}) {
  const childWithoutAccount = isChildWithoutAccount({ relationship });
  return (
    <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
      <h3 className="text-xl">{label}</h3>
      {childWithoutAccount && <ChildListingNotice />}
      {!legendAbove && <RequiredLegend />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="add_first_name" className="text-base" required>
            First name
          </Label>
          <Input
            id="add_first_name"
            aria-required="true"
            value={draft.first_name}
            onChange={(e) => setDraft((d) => ({ ...d, first_name: e.target.value }))}
            className="py-5 text-base"
            {...invalidFieldProps("add_first_name", errors.add_first_name)}
          />
          <FieldError fieldId="add_first_name" message={errors.add_first_name} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="add_last_name" className="text-base">
            Last name
          </Label>
          <Input
            id="add_last_name"
            value={draft.last_name}
            onChange={(e) => setDraft((d) => ({ ...d, last_name: e.target.value }))}
            placeholder={titleCaseName(lastNameFallback) ?? ""}
            className="py-5 text-base"
            {...invalidFieldProps("add_last_name", errors.add_last_name)}
          />
          <FieldError fieldId="add_last_name" message={errors.add_last_name} />
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-base font-medium">Birthday</p>
        <BirthdayFields
          idPrefix="add_"
          month={draft.birth_month}
          day={draft.birth_day}
          year={draft.birth_year}
          hideYear={childWithoutAccount}
          onChange={(field, value) => setDraft((d) => ({ ...d, [field]: value }))}
          errors={errors}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={onAdd}>
          {label}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

interface SetupWizardProps {
  profile: Profile;
  userEmail: string;
  /** The name of the household the profile already belongs to, if any */
  householdName: string | null;
  /** Which of their details came from the church's records, so a locked one isn't offered for editing. */
  records?: ProfileRecords | null;
  /** Offered when the church sends new people to its records; `consented` when they ticked the box at sign-up. */
  share?: { churchName: string; consented: boolean } | null;
}

export function SetupWizard({
  profile,
  userEmail,
  householdName: initialHouseholdName,
  records = null,
  share = null,
}: SetupWizardProps) {
  const nameLocked = isLocked(records, "name");
  const genderLocked = isLocked(records, "gender");
  const router = useRouter();
  const supabase = createClient();

  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<StepErrors>({});
  // An object, so a second attempt with the same first error still refocuses.
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const headingRef = useRef<HTMLDivElement>(null);
  const headingFrame = useRef(0);
  const householdRef = useRef<HTMLDivElement>(null);

  // About you
  const [firstName, setFirstName] = useState(profile.first_name ?? "");
  const [lastName, setLastName] = useState(profile.last_name ?? "");
  const [preferredName, setPreferredName] = useState(profile.preferred_name ?? "");
  const [birthMonth, setBirthMonth] = useState(profile.birth_month?.toString() ?? "");
  const [birthDay, setBirthDay] = useState(profile.birth_day?.toString() ?? "");
  const [birthYear, setBirthYear] = useState(profile.birth_year?.toString() ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile.avatar_url);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Contact
  const [phoneMobile, setPhoneMobile] = useState(profile.phone_mobile ?? "");
  const [phoneHome, setPhoneHome] = useState(profile.phone_home ?? "");
  const [phoneWork, setPhoneWork] = useState(profile.phone_work ?? "");
  const [showExtraPhones, setShowExtraPhones] = useState(
    !!(profile.phone_home || profile.phone_work),
  );
  const [hideEmail, setHideEmail] = useState(profile.hide_email ?? false);
  const [shareDetails, setShareDetails] = useState(share?.consented ?? false);

  const [gender, setGender] = useState<Gender | null>(profile.gender);

  // Household
  const [searchDone, setSearchDone] = useState(false);
  const [matches, setMatches] = useState<FoundHousehold[]>([]);
  // The last name the households were found by, which the server checks each family choice against.
  const [searchedName, setSearchedName] = useState("");
  const [familyChoices, setFamilyChoices] = useState<FamilyChoices>({});
  const [householdId, setHouseholdId] = useState<string | null>(profile.family_id ?? null);
  const [householdName, setHouseholdName] = useState<string | null>(initialHouseholdName);
  const [householdAdded, setHouseholdAdded] = useState(false);
  // A household found and joined here, which isn't stored until Finish setup.
  const [joined, setJoined] = useState(false);
  const [relationship, setRelationship] = useState<JoinRelationship | null>(null);
  // The people entered belong to the join as stored, so it can't change after that.
  const [joinStored, setJoinStored] = useState(false);
  // Counts the finishes and checks that settle joinStored, so only the latest one's answer is used.
  const joinCheck = useRef(0);
  const householdSearch = useRef(0);
  // Waits on the question before the people entered are cleared.
  const [heldChange, setHeldChange] = useState<{ relationship: JoinRelationship } | "leave" | null>(null);
  const [creatingHousehold, setCreatingHousehold] = useState(false);
  const [pendingPeople, setPendingPeople] = useState<PendingPerson[]>([]);
  // A retry after a later write fails must not insert these people again.
  const [savedPeople, setSavedPeople] = useState<ReadonlySet<string>>(new Set());
  const [anniversary, setAnniversary] = useState(NO_ANNIVERSARY);
  const [adding, setAdding] = useState<FamilyMemberRelationship | null>(null);
  const [draft, setDraft] = useState<PersonDraft>(EMPTY_DRAFT);

  // Work
  const [occupation, setOccupation] = useState(profile.occupation ?? "");
  const [employer, setEmployer] = useState(profile.employer ?? "");

  const current: StepName = STEPS[step - 1];
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase() || "?";
  const hasSpouse = pendingPeople.some((m) => m.relationship === "spouse");
  const surname = titleCaseName(lastName) ?? lastName.trim();
  // The database refuses anyone else's additions, which would leave them stuck
  // in setup. Whoever adds a household is its primary.
  const canAddPeople =
    householdId !== null &&
    (joined ? relationship === "spouse" : householdAdded || canChangeHousehold(profile));

  // Only beside households two42 found, and never after joining one: a household
  // is added here only with "I have my own household" or when none was found.
  const asksAboutFamily = householdAdded && matches.length > 0;

  // Focus waits for the render that ties the message to the field, so a
  // screen reader reads the message when focus lands.
  useEffect(() => {
    if (!focusTarget) return;
    // The new step's heading may still be waiting to take focus.
    cancelAnimationFrame(headingFrame.current);
    document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  /** Shows the errors and moves focus to the first; true when there are none. */
  const accept = (found: StepErrors) => {
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) setFocusTarget({ id: first });
    return !first;
  };

  const clearError = (id: string) =>
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

  const uploadAvatar = async (file: File) => {
    setUploadingAvatar(true);
    try {
      const url = await uploadImage(file, "avatar", relObjectPath("profiles", profile.id, "avatar"));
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
      logError("Failed to upload the photo", err, { route: "/profile/setup" });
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

  const openAddForm = (relationship: FamilyMemberRelationship) => {
    setAdding(relationship);
    setDraft(EMPTY_DRAFT);
    setErrors({});
    setFocusTarget({ id: "add_first_name" });
  };

  /** Adds the open form's person; false when the form still needs fixing. */
  const addPendingPerson = () => {
    if (!adding) return true;
    if (!accept(personErrors(draft))) return false;
    setPendingPeople((prev) => [
      ...prev,
      {
        ...draft,
        tempId: crypto.randomUUID(),
        first_name: titleCaseName(draft.first_name) ?? "",
        last_name: titleCaseName(draft.last_name) ?? "",
        relationship: adding,
      },
    ]);
    setAdding(null);
    setDraft(EMPTY_DRAFT);
    return true;
  };

  const findHousehold = async () => {
    if (!surname) {
      setStep(1);
      accept({ last_name: "Enter a last name." });
      return;
    }
    const turn = ++householdSearch.current;
    try {
      const res = await fetch("/api/profile/resolve-family", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ last_name: surname }),
      });
      if (!res.ok) {
        toast.error(failureMessage("search for your household", res.status));
        return;
      }
      const json = await res.json();
      if (turn !== householdSearch.current) return;
      setMatches(json.matches ?? []);
      // The server checks each choice against the surname searched.
      setFamilyChoices({});
      setSearchedName(surname);
      setSearchDone(true);
      clearError("household");
    } catch {
      toast.error(failureMessage("search for your household", "network"));
    }
  };

  const joinHousehold = (match: FoundHousehold) => {
    setHouseholdId(match.id);
    setHouseholdName(match.family_name);
    setHouseholdAdded(false);
    setJoined(true);
    setRelationship(null);
    setErrors({});
    setFocusTarget({ id: "relationship" });
  };

  /** Clears the people entered, then makes the change. */
  const applyJoinChange = (change: NonNullable<typeof heldChange>) => {
    setPendingPeople([]);
    setAnniversary(NO_ANNIVERSARY);
    setAdding(null);
    setDraft(EMPTY_DRAFT);
    setErrors({});
    if (change !== "leave") {
      setRelationship(change.relationship);
      return;
    }
    setHouseholdId(null);
    setHouseholdName(null);
    setJoined(false);
    setRelationship(null);
    setFocusTarget({ id: "household" });
  };

  const changeJoin = (change: NonNullable<typeof heldChange>) => {
    if (change !== "leave" && change.relationship === relationship) return;
    if (pendingPeople.length > 0) setHeldChange(change);
    else applyJoinChange(change);
  };

  const addHousehold = async () => {
    if (!surname || creatingHousehold) return;
    setCreatingHousehold(true);
    // The household search matches names of this form.
    const name = `${surname} Family`;
    // Also puts the profile in the household, so it is never left empty.
    const { data: id, error } = await supabase.rpc("create_own_household", { _family_name: name });
    setCreatingHousehold(false);
    if (error || !id) {
      logError("Failed to add the household", error, { route: "/profile/setup" });
      toast.error(failureMessage("add the household"));
      return;
    }
    setHouseholdId(id);
    setHouseholdName(name);
    setHouseholdAdded(true);
    setJoined(false);
    clearError("household");
  };

  const stepErrors = (): StepErrors => {
    if (current === "About you") return aboutYouErrors({ firstName, lastName, preferredName, birthMonth, birthDay, birthYear });
    if (current === "Contact") {
      return contactErrors({ phoneMobile, phoneHome, phoneWork });
    }
    if (current === "Household") {
      return householdErrors(
        householdId !== null,
        hasSpouse ? anniversary : undefined,
        joined ? relationship : undefined,
      );
    }
    return {};
  };

  const goTo = (next: number) => {
    setErrors({});
    setStep(next);
    window.scrollTo({ top: 0 });
    // Moves a screen reader to the new step's heading.
    cancelAnimationFrame(headingFrame.current);
    headingFrame.current = requestAnimationFrame(() => headingRef.current?.focus());
  };

  const goNext = () => {
    // An open add form is added, not silently dropped.
    if (current === "Household" && !addPendingPerson()) return;
    if (accept(stepErrors())) goTo(step + 1);
  };

  /**
   * Whether a profile update that failed may have stored the join anyway: its
   * answer can be lost after the write. Unless the server says it isn't
   * stored, it counts as stored, and Finish setup can still send it again.
   */
  const joinMayBeStored = async () => {
    const { data, error } = await supabase.from("profiles").select("family_id").eq("id", profile.id).maybeSingle();
    return error || !data ? true : data.family_id === householdId;
  };

  /**
   * A finish that failed offline holds the join without knowing it was stored,
   * so going back to the Household step asks the server again.
   */
  const goBack = async () => {
    goTo(step - 1);
    if (STEPS[step - 2] !== "Household" || !joinStored || savedPeople.size > 0) return;
    const check = ++joinCheck.current;
    const held = await joinMayBeStored();
    if (check === joinCheck.current) setJoinStored(held);
  };

  const handleFinish = async () => {
    joinCheck.current++;
    setSaving(true);
    try {
      // The church manages a locked detail; the form leaves it out of the save.
      const updates = {
        ...(nameLocked ? {} : { first_name: titleCaseName(firstName) ?? "", last_name: titleCaseName(lastName) ?? "" }),
        preferred_name: titleCaseName(preferredName),
        ...birthdayColumns({ month: birthMonth, day: birthDay, year: birthYear }),
        phone_mobile: phoneMobile ? normalizePhone(phoneMobile) : null,
        phone_home: phoneHome ? normalizePhone(phoneHome) : null,
        phone_work: phoneWork ? normalizePhone(phoneWork) : null,
        hide_email: hideEmail,
        ...(genderLocked ? {} : { gender }),
        family_id: householdId,
        // Written with the household: a new account starts as Primary, which
        // would give the person a Primary's rights in one they joined.
        ...(joined && relationship ? { relationship } : {}),
        occupation: occupation.trim() || null,
        employer: employer.trim() || null,
      };
      const claimed = removesBirthday(profile, updates) ? await clearClaimedBirthday(profile.id) : null;
      if (claimed?.error) throw claimed.error;

      const { data: savedProfile, error: profileError } = await supabase
        .from("profiles")
        .update(updates)
        .eq("id", profile.id)
        .select("id");
      if (profileError || savedProfile.length === 0) {
        // People are stored only after the join, so once any are it stays held.
        if (joined) setJoinStored(savedPeople.size > 0 || (await joinMayBeStored()));
        throw profileError ?? new Error("the profile update matched no row");
      }
      setJoinStored(joined);

      if (householdId && hasSpouse && anniversary.month) {
        const { error } = await supabase
          .from("family_units")
          .update(anniversaryColumns(anniversary))
          .eq("id", householdId);
        if (error) throw error;
      }

      const unsavedPeople = pendingPeople.filter((m) => !savedPeople.has(m.tempId));
      if (householdId && unsavedPeople.length > 0) {
        // A lost response leaves these people unmarked, so Finish can send them
        // again: the key makes the database skip anyone it already stored.
        const { error } = await supabase.from("family_members").upsert(
          unsavedPeople.map((m) => ({
            family_id: householdId,
            first_name: m.first_name,
            last_name: m.last_name || null,
            ...birthdayColumns({ month: m.birth_month, day: m.birth_day, year: m.birth_year }),
            relationship: m.relationship,
            is_class_member: false,
            setup_key: m.tempId,
          })),
          { onConflict: "org_id,family_id,setup_key", ignoreDuplicates: true },
        );
        if (error) throw error;
        setSavedPeople(new Set([...savedPeople, ...unsavedPeople.map((m) => m.tempId)]));
      }

      // Sent by the server after the response; setup finishes whatever happens
      // to a send, but a withdrawal must be confirmed before setup is marked
      // complete, since a finished setup can't be reopened to withdraw it.
      let alreadySent = false;
      if (share && (shareDetails || share.consented)) {
        let saved = false;
        try {
          const res = await fetch("/api/church-records/intake", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ share: shareDetails }),
            signal: AbortSignal.timeout(INTAKE_TIMEOUT_MS),
          });
          // 409 on a withdrawal: a send already started and can't be stopped.
          alreadySent = !shareDetails && res.status === 409;
          saved = res.ok || alreadySent;
        } catch (err) {
          logWarn("Sharing details with the church office failed", err, { route: "/profile/setup" });
        }
        if (!saved && !shareDetails) throw new Error("church records consent withdraw failed");
      }

      // Marked complete only after every dependent write succeeds.
      const { error: setupError } = await supabase
        .from("profiles")
        .update({ setup_completed: true })
        .eq("id", profile.id);
      if (setupError) throw setupError;

      const asked = asksAboutFamily ? Object.entries(familyChoices) : [];
      const answers = await Promise.all(
        asked.map(([personId, side]) => askFamilyInSetup(personId, side, searchedName)),
      );
      const refused = answers.filter((answer) => !answer.ok);
      for (const answer of refused) {
        logError("Failed to send a family request from setup", answer.ok ? null : answer.error, { route: "/profile/setup" });
      }

      const also = [
        alreadySent
          ? `Your details may already be on their way to ${share?.churchName}'s office.`
          : claimed?.kept && CLAIMED_BIRTHDAY_KEPT,
        refused.length > 0 && SETUP_FAILED,
      ].filter(Boolean);
      if (also.length > 0) toast.info(["Profile set up.", ...also].join(" "));
      else toast.success("Profile set up.");
      await forgetSetupRedirects();
      router.push("/dashboard");
    } catch (err) {
      logError("Failed to finish setting up the profile", err, { route: "/profile/setup" });
      toast.error(failureMessage("finish setting up your profile"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <ol aria-label="Setup steps" className="grid grid-cols-5 gap-2">
        {STEPS.map((label, i) => {
          const num = i + 1;
          const done = num < step;
          const active = num === step;
          return (
            <li
              key={label}
              aria-current={active ? "step" : undefined}
              className="flex flex-col items-center gap-2 text-center"
            >
              <span
                aria-hidden="true"
                className={`flex h-10 w-10 items-center justify-center rounded-full text-base font-semibold ${
                  done || active
                    ? "bg-primary text-primary-foreground"
                    : "border border-border bg-card text-foreground"
                } ${active ? "ring-4 ring-primary/25" : ""}`}
              >
                {done ? <Check className="h-5 w-5" /> : num}
              </span>
              {/* Five labels don't fit a narrow screen; the step's heading names it there. */}
              <span
                className={`text-base leading-tight max-sm:sr-only ${
                  active ? "font-semibold text-foreground" : "text-muted-foreground"
                }`}
              >
                <span className="sr-only">{`Step ${num}: `}</span>
                {label}
                {done && <span className="sr-only"> (done)</span>}
              </span>
            </li>
          );
        })}
      </ol>

      <Card className="py-6">
        <CardContent className="space-y-6">
          <DirectoryNotice
            also="Gender shows there only as Son or Daughter, for someone listed as a child in a household or under Family."
            short={current === "Household"}
          />

          <div ref={headingRef} tabIndex={-1} className="outline-none">
            {current === "About you" && (
              <StepHeading name={current} intro="Your name and photo, as the directory shows them." />
            )}
            {current === "Gender" && (
              <StepHeading
                name={current}
                intro="Lets people filter the directory by Male or Female. If a household or a Family section lists you as a child, your entry says Son or Daughter."
              />
            )}
            {current === "Gender" && (
            <>
              <p id="gender-label" className="sr-only">
                Gender
              </p>
              {genderLocked ? (
                <LockedValue id="gender-value" label="Gender" value={gender === "male" ? "Male" : gender === "female" ? "Female" : ""} />
              ) : (
                <GenderChoice labelledBy="gender-label" value={gender} onChange={setGender} />
              )}
            </>
          )}

          {current === "Contact" && (
              <StepHeading name={current} intro="Only signed-in members of your church can see these." />
            )}
            {current === "Household" && (
              <StepHeading name={current} intro="The people you live with, listed together in the directory." />
            )}
            {current === "Work" && (
              <StepHeading
                name={current}
                intro="Sharing what you do helps people in your groups find help from someone they know."
              />
            )}
          </div>

          {current === "About you" && (
            <>
              {!nameLocked && <RequiredLegend />}
              <div className="flex flex-wrap items-center gap-5">
                <Avatar className="h-20 w-20 shrink-0">
                  {avatarUrl && <AvatarImage src={avatarUrl} alt="Profile photo" />}
                  <AvatarFallback className="bg-brand-primary text-2xl text-white">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="space-y-2">
                  <Button
                    ref={avatarButtonRef}
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingAvatar}
                  >
                    <Camera className="mr-2 h-5 w-5" aria-hidden="true" />
                    {uploadingAvatar ? "Uploading…" : avatarUrl ? "Change photo" : "Add photo"}
                  </Button>
                  <p className="text-base text-muted-foreground">A photo is optional.</p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={pickAvatar}
                  className="hidden"
                />
                {avatarCropStep}
              </div>

              <Separator />

              {nameLocked ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <LockedValue id="first_name" label="First name" value={firstName} />
                  <LockedValue id="last_name" label="Last name" value={lastName} />
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="first_name" className="text-base" required>
                      First name
                    </Label>
                    <Input
                      id="first_name"
                      aria-required="true"
                      value={firstName}
                      onChange={(e) => {
                        setFirstName(e.target.value);
                        clearError("first_name");
                      }}
                      onBlur={(e) => setFirstName(titleCaseName(e.target.value) ?? "")}
                      autoComplete="given-name"
                      className="py-5 text-base"
                      {...invalidFieldProps("first_name", errors.first_name)}
                    />
                    <FieldError fieldId="first_name" message={errors.first_name} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="last_name" className="text-base" required>
                      Last name
                    </Label>
                    <Input
                      id="last_name"
                      aria-required="true"
                      value={lastName}
                      onChange={(e) => {
                        setLastName(e.target.value);
                        clearError("last_name");
                      }}
                      onBlur={(e) => setLastName(titleCaseName(e.target.value) ?? "")}
                      autoComplete="family-name"
                      className="py-5 text-base"
                      {...invalidFieldProps("last_name", errors.last_name)}
                    />
                    <FieldError fieldId="last_name" message={errors.last_name} />
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="preferred_name" className="text-base">
                  Preferred name
                </Label>
                <Input
                  id="preferred_name"
                  value={preferredName}
                  onChange={(e) => {
                    setPreferredName(e.target.value);
                    clearError("preferred_name");
                  }}
                  onBlur={(e) => setPreferredName(titleCaseName(e.target.value) ?? "")}
                  className="py-5 text-base"
                  {...invalidFieldProps("preferred_name", errors.preferred_name)}
                />
                <FieldError fieldId="preferred_name" message={errors.preferred_name} />
                <p className="text-base text-muted-foreground">
                  The name people call you, if it isn&apos;t your first name.
                </p>
              </div>

              <Separator />

              <div className="space-y-2">
                <p className="text-base font-medium">Birthday</p>
                <BirthdayFields
                  idPrefix=""
                  month={birthMonth}
                  day={birthDay}
                  year={birthYear}
                  onChange={(field, value) => {
                    if (field === "birth_month") setBirthMonth(value);
                    if (field === "birth_day") setBirthDay(value);
                    if (field === "birth_year") setBirthYear(value);
                    clearError(field);
                  }}
                  errors={errors}
                />
                <p className="text-base text-muted-foreground">The year is optional.</p>
              </div>
            </>
          )}

          {current === "Contact" && (
            <>
              <div className="space-y-2">
                <Label htmlFor="phone_mobile" className="text-base">
                  Mobile phone
                </Label>
                <Input
                  id="phone_mobile"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phoneMobile}
                  onChange={(e) => {
                    setPhoneMobile(formatPhoneAsYouType(e.target.value));
                    clearError("phone_mobile");
                  }}
                  className="py-5 text-base"
                  {...invalidFieldProps("phone_mobile", errors.phone_mobile)}
                />
                <FieldError fieldId="phone_mobile" message={errors.phone_mobile} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="email" className="text-base">
                  Email
                </Label>
                <Input id="email" value={userEmail} disabled className="py-5 text-base" />
                <EmailChangeHint duringSetup />
                <CheckRow
                  id="hide_email"
                  label="Hide my email from the directory"
                  checked={hideEmail}
                  onChange={setHideEmail}
                />
              </div>

              {!showExtraPhones ? (
                <Button type="button" variant="outline" onClick={() => setShowExtraPhones(true)}>
                  <Plus className="mr-2 h-5 w-5" aria-hidden="true" />
                  Add home or work phone
                </Button>
              ) : (
                <>
                  <Separator />
                  <div className="space-y-2">
                    <Label htmlFor="phone_home" className="text-base">
                      Home phone
                    </Label>
                    <Input
                      id="phone_home"
                      type="tel"
                      inputMode="tel"
                      value={phoneHome}
                      onChange={(e) => {
                        setPhoneHome(formatPhoneAsYouType(e.target.value));
                        clearError("phone_home");
                      }}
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
                      value={phoneWork}
                      onChange={(e) => {
                        setPhoneWork(formatPhoneAsYouType(e.target.value));
                        clearError("phone_work");
                      }}
                      className="py-5 text-base"
                      {...invalidFieldProps("phone_work", errors.phone_work)}
                    />
                    <FieldError fieldId="phone_work" message={errors.phone_work} />
                  </div>
                </>
              )}

              {share && (
                <>
                  <Separator />
                  <ShareDetailsRow churchName={share.churchName} checked={shareDetails} onChange={setShareDetails} />
                </>
              )}
            </>
          )}

          {current === "Household" && (
            <div ref={householdRef} tabIndex={-1} className="space-y-6 outline-none">
              {joined && <RequiredLegend />}
              {householdId === null ? (
                <div className="space-y-4">
                  {!searchDone ? (
                    <>
                      <p className="text-base">
                        We&apos;ll look for a household under your last name, {surname}.
                      </p>
                      <Button
                        id="household"
                        type="button"
                        onClick={findHousehold}
                        {...invalidFieldProps("household", errors.household)}
                      >
                        Find my household
                      </Button>
                    </>
                  ) : matches.length > 0 ? (
                    <>
                      <p className="text-base font-medium">Is one of these your household?</p>
                      {matches.map((match, i) => (
                        <div key={match.id} className="space-y-3 rounded-lg border border-border p-4">
                          <p className="text-lg font-semibold text-foreground">{match.family_name}</p>
                          {match.members.length > 0 && (
                            <p className="text-base text-muted-foreground">
                              {match.members.map((m) => m.name).join(", ")}
                            </p>
                          )}
                          <Button
                            id={i === 0 ? "household" : undefined}
                            type="button"
                            onClick={() => joinHousehold(match)}
                            {...(i === 0 ? invalidFieldProps("household", errors.household) : {})}
                          >
                            Join this household
                          </Button>
                        </div>
                      ))}
                      <div className="space-y-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={addHousehold}
                          disabled={creatingHousehold}
                          aria-describedby="own_household_help"
                        >
                          I have my own household
                        </Button>
                        <p id="own_household_help" className="text-base text-muted-foreground">
                          For a home of your own. You can add the people you live with next.
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-base">
                        No household was found under {surname}. Add one, and you can add the
                        people you live with next.
                      </p>
                      <Button
                        id="household"
                        type="button"
                        onClick={addHousehold}
                        disabled={creatingHousehold}
                        {...invalidFieldProps("household", errors.household)}
                      >
                        Add household
                      </Button>
                    </>
                  )}
                  <FieldError fieldId="household" message={errors.household} />
                </div>
              ) : (
                <div className="flex items-center gap-3 rounded-lg border border-border bg-brand-warm p-4">
                  <Check className="h-6 w-6 shrink-0 text-brand-primary-text" aria-hidden="true" />
                  <div>
                    <p className="text-lg font-semibold text-foreground">{householdName ?? "Your household"}</p>
                    {(!joined || joinStored) && (
                      <p className="text-base text-muted-foreground">
                        {householdAdded ? "Household added." : "You're in this household."}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {asksAboutFamily && (
                <FamilyQuestion
                  households={questionHouseholds(matches)}
                  choices={familyChoices}
                  onChange={setFamilyChoices}
                  gender={gender}
                />
              )}

              {joined && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="relationship" className="text-base" required>
                      Relationship
                    </Label>
                    <Select
                      items={JOIN_RELATIONSHIPS}
                      value={relationship}
                      onValueChange={(v) => {
                        if (v) changeJoin({ relationship: v });
                      }}
                      disabled={joinStored}
                    >
                      <SelectTrigger
                        id="relationship"
                        className="w-full text-base"
                        aria-required="true"
                        {...invalidFieldProps("relationship", errors.relationship, "relationship_help")}
                      >
                        <SelectValue placeholder="Choose a relationship" />
                      </SelectTrigger>
                      <SelectContent>
                        {JOIN_RELATIONSHIPS.map((r) => (
                          <SelectItem key={r.value} value={r.value}>
                            {r.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p id="relationship_help" className="text-base text-muted-foreground">
                      Choose Child if you live with your parents, whatever your age.
                    </p>
                    <FieldError fieldId="relationship" message={errors.relationship} />
                  </div>
                  {!joinStored && (
                    <Button type="button" variant="outline" onClick={() => changeJoin("leave")}>
                      Choose a different household
                    </Button>
                  )}
                </div>
              )}

              {canAddPeople && (
                <div className="space-y-4">
                  <Separator />
                  <div>
                    <h3 className="text-xl">People in your household</h3>
                    <p className="text-base text-muted-foreground">
                      Optional. Add anyone who lives with you and doesn&apos;t have their own
                      account.
                    </p>
                  </div>

                  {pendingPeople.length > 0 && (
                    <ul className="space-y-2">
                      {pendingPeople.map((m) => (
                        <li
                          key={m.tempId}
                          className="flex items-center justify-between gap-3 rounded-lg border border-border px-4 py-2"
                        >
                          <span className="min-w-0">
                            <span className="block text-base font-medium">
                              {m.first_name} {m.last_name || surname}
                            </span>
                            <span className="block text-base text-muted-foreground">
                              {relLabel(m.relationship)}
                            </span>
                          </span>
                          {/* A failed finish may already have saved this person; removing them here wouldn't delete the row. */}
                          {!savedPeople.has(m.tempId) && (
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() =>
                                setPendingPeople((prev) => prev.filter((p) => p.tempId !== m.tempId))
                              }
                              aria-label={`Remove ${m.first_name}`}
                            >
                              Remove
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {hasSpouse && (
                    <div className="space-y-2">
                      <p className="text-base font-medium">Anniversary</p>
                      <AnniversaryFields
                        month={anniversary.month}
                        day={anniversary.day}
                        year={anniversary.year}
                        onChange={(changes) => {
                          for (const [field, value] of Object.entries(changes) as [AnniversaryField, string][]) {
                            setAnniversary((a) => ({ ...a, [ANNIVERSARY_PART[field]]: value }));
                            clearError(field);
                          }
                        }}
                        errors={errors}
                      />
                    </div>
                  )}

                  {adding ? (
                    <PersonAddForm
                      label={ADDABLE.find((a) => a.relationship === adding)?.label ?? "Add person"}
                      relationship={adding}
                      draft={draft}
                      setDraft={(next) => {
                        setDraft(next);
                        setErrors({});
                      }}
                      lastNameFallback={lastName}
                      legendAbove={joined}
                      errors={errors}
                      onAdd={() => void addPendingPerson()}
                      onCancel={() => {
                        setAdding(null);
                        setErrors({});
                      }}
                    />
                  ) : (
                    <div className="flex flex-wrap gap-3">
                      {ADDABLE.filter((a) => a.relationship !== "spouse" || !hasSpouse).map((a) => (
                        <Button
                          key={a.relationship}
                          type="button"
                          variant="outline"
                          onClick={() => openAddForm(a.relationship)}
                        >
                          <Plus className="mr-2 h-5 w-5" aria-hidden="true" />
                          {a.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {current === "Work" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="occupation" className="text-base">
                  Occupation
                </Label>
                <Input
                  id="occupation"
                  value={occupation}
                  onChange={(e) => setOccupation(e.target.value)}
                  className="py-5 text-base"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="employer" className="text-base">
                  Employer
                </Label>
                <Input
                  id="employer"
                  value={employer}
                  onChange={(e) => setEmployer(e.target.value)}
                  className="py-5 text-base"
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap-reverse items-center justify-between gap-3">
        {step > 1 ? (
          <Button type="button" variant="outline" onClick={goBack} disabled={saving}>
            Back
          </Button>
        ) : (
          <span />
        )}
        {step < STEPS.length ? (
          <div className="flex flex-wrap gap-3">
            {current === "Gender" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setGender(null);
                  goNext();
                }}
              >
                Skip
              </Button>
            )}
            <Button type="button" onClick={goNext}>
              Continue
            </Button>
          </div>
        ) : (
          <Button type="button" onClick={handleFinish} disabled={saving}>
            {saving ? "Saving…" : "Finish setup"}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={heldChange !== null}
        onOpenChange={(open) => !open && setHeldChange(null)}
        title="Remove the people you added?"
        description="The people you entered here won't be saved."
        confirmLabel="Remove them"
        onConfirm={async () => {
          if (heldChange) applyJoinChange(heldChange);
          setHeldChange(null);
        }}
        // The way back to the list takes the button that asked with it.
        finalFocus={householdId === null ? householdRef : undefined}
      />
    </div>
  );
}
