"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { deleteImage, mintSignedUrl, uploadImage } from "@/lib/storage/upload";
import { relObjectPath } from "@/lib/storage/paths";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { Camera, Home, Plus, Pencil, Search, Trash2, X } from "lucide-react";
import type { FamilyUnit, Profile, FamilyMember, FamilyMemberRelationship } from "@/lib/types";
import { titleCaseName, formatPhone, formatPhoneAsYouType } from "@/lib/sanitize";
import { displayName } from "@/lib/names";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { nameFieldError } from "@/lib/nameField";
import { AnniversaryFields } from "@/components/profile/AnniversaryFields";
import { RecordsNote } from "@/components/profile/RecordsNote";
import {
  HOUSEHOLD_FIELD_COLUMNS,
  type HouseholdField as RecordsHouseholdField,
} from "@/supabase/functions/_shared/records-households";
import { type ProfileRecords, recordsLabel } from "@/lib/integrations/records/labels";
import { type Columns, FIELD_COLUMNS, type ValueState } from "@/supabase/functions/_shared/records-copy";
import { MonthSelect } from "@/components/profile/MonthSelect";
import { birthdayErrors, birthdayErrorsWithoutYear, type BirthdayErrors } from "@/components/profile/birthday";
import { ChildListingNotice, DirectoryNotice } from "@/components/profile/DirectoryNotice";
import { useRelabelToChild } from "@/components/household/useRelabelToChild";
import { isChildWithoutAccount } from "@/lib/household";
import { matchesSearch } from "@/components/admin/adminSearch";
import {
  HOUSEHOLD_FIELDS,
  validateHousehold,
  type HouseholdErrors,
  type HouseholdField,
  type HouseholdFormState,
} from "./householdForm";
import { logError } from "@/lib/log";

const MONTHS = [
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

const RELATIONSHIPS: { value: FamilyMemberRelationship; label: string }[] = [
  { value: "child", label: "Child" },
  { value: "spouse", label: "Spouse" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
];

interface FamilyWithMembers extends FamilyUnit {
  members: Pick<Profile, "id" | "first_name" | "last_name" | "preferred_name" | "suffix">[];
}

const FIELD_IDS: Record<HouseholdField, string> = {
  family_name: "family_name",
  state: "f_state",
  postal_code: "f_zip",
  phone_home: "f_phone",
  anniversary_month: "f_anniversary_month",
  anniversary_day: "f_anniversary_day",
  anniversary_year: "f_anniversary_year",
};

const EMPTY_FORM: HouseholdFormState = {
  family_name: "",
  address_line1: "",
  address_line2: "",
  city: "",
  state: "",
  postal_code: "",
  phone_home: "",
  phone_profile_id: null,
  anniversary_month: "",
  anniversary_day: "",
  anniversary_year: "",
};

function fromFamily(f: FamilyUnit): HouseholdFormState {
  return {
    family_name: f.family_name,
    address_line1: f.address_line1 || "",
    address_line2: f.address_line2 || "",
    city: f.city || "",
    state: f.state || "",
    postal_code: f.postal_code || "",
    phone_home: formatPhone(f.phone_home),
    phone_profile_id: f.phone_profile_id,
    anniversary_month: f.anniversary_month?.toString() || "",
    anniversary_day: f.anniversary_day?.toString() || "",
    anniversary_year: f.anniversary_year?.toString() || "",
  };
}

interface FamilyMemberFormState {
  first_name: string;
  last_name: string;
  relationship: FamilyMemberRelationship;
  birth_month: string;
  birth_day: string;
  birth_year: string;
}

const EMPTY_MEMBER_FORM: FamilyMemberFormState = {
  first_name: "",
  last_name: "",
  relationship: "child",
  birth_month: "",
  birth_day: "",
  birth_year: "",
};

export function HouseholdsManager() {
  const [families, setFamilies] = useState<FamilyWithMembers[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<FamilyUnit | null>(null);
  const [deletingFamily, setDeletingFamily] = useState<FamilyWithMembers | null>(null);
  const [removingMember, setRemovingMember] = useState<FamilyMember | null>(null);
  const [form, setForm] = useState<HouseholdFormState>(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState<HouseholdErrors>({});
  const [memberNameErrors, setMemberNameErrors] = useState<{ first?: string; last?: string }>({});
  const [memberBirthErrors, setMemberBirthErrors] = useState<BirthdayErrors>({});
  const [saving, setSaving] = useState(false);

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  // The household whose members `familyMembers` holds; delete stays disabled
  // until it matches, so the confirm never counts another household's people.
  const [membersFamilyId, setMembersFamilyId] = useState<string | null>(null);
  const membersRequestRef = useRef(0);
  const [memberForm, setMemberForm] = useState<FamilyMemberFormState>(EMPTY_MEMBER_FORM);
  const [editingMember, setEditingMember] = useState<FamilyMember | null>(null);
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [savingMember, setSavingMember] = useState(false);

  // Edit mode only: the photo's path needs the family id.
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [removingPhoto, setRemovingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  // Monotonic token for async photo-URL mints: each mint captures the token
  // at issue time and applies its result only if still current, so a stale
  // signing request can never overwrite a later family's photo (or a
  // just-uploaded/removed one).
  const photoRequestRef = useRef(0);

  const loadedOnce = useRef(false);
  const supabase = useMemo(() => createClient(), []);

  const loadFamilies = useCallback(async () => {
    const [
      { data: familyData, error: familyErr },
      { data: memberData, error: memberErr },
    ] = await Promise.all([
      supabase.from("family_units").select("*").order("family_name"),
      supabase
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, family_id")
        .not("family_id", "is", null),
    ]);

    if (familyErr || memberErr) {
      logError("Failed to load households", familyErr ?? memberErr, { route: "/admin/families" });
      if (loadedOnce.current) toast.error(failureMessage("load the latest households"));
      else setStatus("failed");
      return;
    }
    loadedOnce.current = true;

    const byFamily: Record<string, FamilyWithMembers["members"]> = {};
    (memberData || []).forEach((m) => {
      if (!m.family_id) return;
      (byFamily[m.family_id] ??= []).push({
        id: m.id,
        first_name: m.first_name,
        last_name: m.last_name,
        suffix: m.suffix,
        preferred_name: m.preferred_name,
      });
    });

    setFamilies(
      (familyData || []).map((f) => ({
        ...f,
        members: byFamily[f.id] || [],
      })),
    );
    setStatus("ready");
  }, [supabase]);

  useEffect(() => {
    loadFamilies();
  }, [loadFamilies]);

  async function loadFamilyMembers(familyId: string) {
    const requestId = ++membersRequestRef.current;
    setMembersFamilyId(null);
    const { data, error } = await supabase
      .from("family_members")
      .select("*")
      .eq("family_id", familyId)
      .order("relationship");
    const listed = (data || []) as FamilyMember[];
    // A listing tied to a member without an account is that member, who shows
    // among the household's members and may have left it since.
    const claimedIds = listed.flatMap((fm) => fm.claimed_profile_id ?? []);
    const { data: withoutAccount, error: withoutAccountError } =
      error || claimedIds.length === 0
        ? { data: [], error: null }
        : await supabase.from("profiles").select("id").in("id", claimedIds).eq("has_login", false);

    if (membersRequestRef.current !== requestId) return;
    if (error || withoutAccountError) {
      logError("Failed to load the household's members", error ?? withoutAccountError, { route: "/admin/families" });
      toast.error(failureMessage("load the household's members"));
      return;
    }
    const shownAsMembers = new Set(withoutAccount.map((p) => p.id));
    setFamilyMembers(listed.filter((fm) => !fm.claimed_profile_id || !shownAsMembers.has(fm.claimed_profile_id)));
    setMembersFamilyId(familyId);
  }

  function openCreate() {
    setEditing(null);
    recordsRequestRef.current++;
    setDetailRecords(null);
    setRestoring(false);
    setForm(EMPTY_FORM);
    setFormErrors({});
    photoRequestRef.current++; // invalidate any in-flight mint
    setPhotoUrl(null);
    membersRequestRef.current++; // invalidate any in-flight load
    setFamilyMembers([]);
    setMembersFamilyId(null);
    setShowMemberForm(false);
    setEditingMember(null);
    setMemberForm(EMPTY_MEMBER_FORM);
    setDialogOpen(true);
  }

  // Which of the edited household's details came from the church's records.
  const [detailRecords, setDetailRecords] = useState<ProfileRecords | null>(null);
  const [restoring, setRestoring] = useState(false);
  const recordsRequestRef = useRef(0);

  async function loadDetailRecords(family: FamilyWithMembers | undefined) {
    const requestId = ++recordsRequestRef.current;
    setDetailRecords(null);
    if (!family) return;
    const [anniversary, household] = await Promise.all([
      supabase.from("records_household_anniversary").select("state, church_value").eq("family_id", family.id).maybeSingle(),
      supabase.from("records_household_values").select("field, state, church_value").eq("family_id", family.id),
    ]);
    if (recordsRequestRef.current !== requestId) return;
    // None of these is ever locked, so without their state the dialog only loses the labels.
    const error = anniversary.error ?? household.error;
    if (error) {
      logError("Failed to load the household's sources", error, { route: "/admin/families" });
      return;
    }
    const values: ProfileRecords["values"] = anniversary.data
      ? { anniversary: { state: anniversary.data.state as ValueState, churchValue: anniversary.data.church_value as Columns } }
      : {};
    for (const row of household.data ?? []) {
      values[row.field as RecordsHouseholdField] = { state: row.state as ValueState, churchValue: row.church_value as Columns };
    }
    setDetailRecords(Object.keys(values).length > 0 ? { settings: {}, values, noticeDue: false } : null);
  }

  // Writing the church's value back is enough: the database marks the
  // detail as from the church's records again.
  async function restoreChurchValue(field: "anniversary" | RecordsHouseholdField) {
    const label = recordsLabel(detailRecords, field);
    if (!editing || label?.kind !== "changed" || !label.churchValue) return;
    const church = label.churchValue;
    const columns = field === "anniversary" ? FIELD_COLUMNS.anniversary : HOUSEHOLD_FIELD_COLUMNS[field];
    const family = editing;
    // Opening another household bumps this, so a late answer can't reach its form.
    const session = recordsRequestRef.current;
    setRestoring(true);
    const restored = Object.fromEntries(columns.map((column) => [column, church[column] ?? null])) as Partial<FamilyUnit>;
    // While a spouse's mobile stands in for the home phone, the database drops
    // any home phone written alongside it, so the church's number clears that choice.
    if (field === "phone_home" && church.phone_home != null) restored.phone_profile_id = null;
    const { data, error } = await supabase
      .from("family_units")
      .update(restored)
      .eq("id", family.id)
      .select("id");
    if (recordsRequestRef.current !== session) {
      loadFamilies();
      return;
    }
    setRestoring(false);
    if (error || !data?.length) {
      if (error) logError("Failed to use the church's value", error, { route: "/admin/families" });
      toast.error(failureMessage("use your church's value"));
      return;
    }
    const text = (column: string) =>
      church[column] == null ? "" : column === "phone_home" ? formatPhone(String(church[column])) : String(church[column]);
    setForm((prev) => ({ ...prev, ...Object.fromEntries(columns.map((column) => [column, text(column)])) }));
    toast.success("Your church's value is back.");
    loadDetailRecords(families.find((f) => f.id === family.id));
    loadFamilies();
  }

  function openEdit(family: FamilyUnit) {
    setEditing(family);
    setRestoring(false);
    loadDetailRecords(families.find((f) => f.id === family.id));
    setForm(fromFamily(family));
    setFormErrors({});
    // The stored value is a private-bucket public URL — exchange it
    // for a signed URL before it reaches an <img src>.
    const requestId = ++photoRequestRef.current;
    setPhotoUrl(null);
    if (family.photo_url) {
      mintSignedUrl(family.photo_url)
        .then((url) => {
          // Apply only if this is still the newest photo request — the
          // dialog may have moved to a different family, been closed, or the
          // photo replaced/removed while the mint was in flight.
          if (photoRequestRef.current === requestId) setPhotoUrl(url);
        })
        .catch((err) => {
          logError("openEdit: signing family photo failed", err, { route: "/admin/families" });
        });
    }
    setFamilyMembers([]);
    setMembersFamilyId(null);
    setShowMemberForm(false);
    setEditingMember(null);
    setMemberForm(EMPTY_MEMBER_FORM);
    setDialogOpen(true);
    loadFamilyMembers(family.id);
  }

  const phoneOwner = families
    .find((f) => f.id === editing?.id)
    ?.members.find((m) => m.id === form.phone_profile_id);
  const phoneOwnerName = phoneOwner?.preferred_name || phoneOwner?.first_name || "a spouse";

  async function handleSave() {
    const { errors, payload } = validateHousehold(form);
    setFormErrors(errors);
    const firstInvalid = HOUSEHOLD_FIELDS.find((field) => errors[field]);
    if (firstInvalid) {
      document.getElementById(FIELD_IDS[firstInvalid])?.focus();
      return;
    }

    setSaving(true);
    const { error } = editing
      ? await supabase
          .from("family_units")
          .update(payload)
          .eq("id", editing.id)
      : await supabase.from("family_units").insert(payload);
    setSaving(false);

    if (error) {
      logError("Failed to save the household", error, { route: "/admin/families" });
      toast.error(failureMessage("save the household"));
      return;
    }

    toast.success(editing ? "Household saved." : "Household added.");
    setDialogOpen(false);
    loadFamilies();
  }

  async function handleDelete(family: FamilyWithMembers) {
    const { error } = await supabase
      .from("family_units")
      .delete()
      .eq("id", family.id);
    if (error) {
      toast.error(failureMessage("delete the household"));
      return;
    }
    toast.success("Household deleted.");
    setDeletingFamily(null);
    setDialogOpen(false);
    loadFamilies();
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !editing) return;

    setUploadingPhoto(true);
    try {
      const url = await uploadImage(
        file,
        "family",
        relObjectPath("families", editing.id, "photo"),
      );
      const { error } = await supabase
        .from("family_units")
        .update({ photo_url: url })
        .eq("id", editing.id);
      if (error) throw error;
      // A freshly minted signed URL is already unique (its token), so the
      // new image shows immediately — no manual cache-busting needed.
      const requestId = ++photoRequestRef.current;
      const signed = await mintSignedUrl(url);
      if (photoRequestRef.current === requestId) setPhotoUrl(signed);
      toast.success("Household photo updated.");
      loadFamilies();
    } catch (err) {
      logError("Failed to upload the household photo", err, { route: "/admin/families" });
      toast.error(failureMessage("upload the household photo"));
    } finally {
      setUploadingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  }

  async function handlePhotoRemove() {
    if (!editing) return;
    setRemovingPhoto(true);
    try {
      // Delete the file first — removing a missing object doesn't error, so
      // a retry after a failed DB update stays safe. That same non-error
      // also means a legacy photo still keyed at the un-prefixed
      // `families/<id>/photo.jpg` (pre-org-partitioning) is silently left behind as
      // an orphan blob: RLS filters it from the org-prefixed remove(), the
      // photo_url update below still clears the UI, and
      // scripts/rekey-storage-objects.mjs is what re-keys the estate.
      try {
        await deleteImage("family", relObjectPath("families", editing.id, "photo"));
      } catch {
        toast.error(failureMessage("remove the household photo"));
        return;
      }
      const { error } = await supabase
        .from("family_units")
        .update({ photo_url: null })
        .eq("id", editing.id);
      if (error) {
        toast.error(failureMessage("remove the household photo"));
        return;
      }
      photoRequestRef.current++; // invalidate any in-flight mint
      setPhotoUrl(null);
      toast.success("Household photo removed.");
      loadFamilies();
    } finally {
      setRemovingPhoto(false);
    }
  }

  function closeMemberForm() {
    setMemberBirthErrors({});
    setShowMemberForm(false);
    setEditingMember(null);
    setMemberForm(EMPTY_MEMBER_FORM);
    setMemberNameErrors({});
  }

  function startAddMember() {
    setMemberNameErrors({});
    setMemberBirthErrors({});
    setEditingMember(null);
    setMemberForm(EMPTY_MEMBER_FORM);
    setShowMemberForm(true);
  }

  function startEditMember(fm: FamilyMember) {
    setMemberNameErrors({});
    setMemberBirthErrors({});
    setEditingMember(fm);
    setMemberForm({
      first_name: fm.first_name,
      last_name: fm.last_name || "",
      relationship: fm.relationship,
      birth_month: fm.birth_month?.toString() || "",
      birth_day: fm.birth_day?.toString() || "",
      birth_year: fm.birth_year?.toString() || "",
    });
    setShowMemberForm(true);
  }

  const memberIsChildWithoutAccount = isChildWithoutAccount({
    relationship: memberForm.relationship,
    claimed_profile_id: editingMember?.claimed_profile_id,
  });
  const relabel = useRelabelToChild({
    member: editingMember,
    relationship: memberForm.relationship,
    name: titleCaseName(memberForm.first_name) || "",
    setSaving: setSavingMember,
    save: saveMember,
  });

  async function handleSaveMember() {
    if (!editing) return;
    const firstName = titleCaseName(memberForm.first_name);
    const birthYear = memberIsChildWithoutAccount ? "" : memberForm.birth_year;
    const birthErrors = birthdayErrors({
      month: memberForm.birth_month,
      day: memberForm.birth_day,
      year: birthYear,
    });
    const nameErrors = {
      first: nameFieldError(firstName, "first name", true),
      last: nameFieldError(titleCaseName(memberForm.last_name), "last name", false),
    };
    setMemberNameErrors(nameErrors);
    setMemberBirthErrors(birthErrors);
    if (nameErrors.first || nameErrors.last) {
      document.getElementById(nameErrors.first ? "fm_first" : "fm_last")?.focus();
      return;
    }
    const firstBirthError = Object.keys(birthErrors)[0];
    if (firstBirthError) {
      document.getElementById(`fm_${firstBirthError}`)?.focus();
      return;
    }

    await relabel.submit();
  }

  async function saveMember(): Promise<boolean> {
    if (!editing) return false;
    const firstName = titleCaseName(memberForm.first_name);
    const birthYear = memberIsChildWithoutAccount ? "" : memberForm.birth_year;
    const payload = {
      family_id: editing.id,
      first_name: firstName,
      last_name: titleCaseName(memberForm.last_name) || null,
      relationship: memberForm.relationship,
      birth_month: memberForm.birth_month ? Number(memberForm.birth_month) : null,
      birth_day: memberForm.birth_day ? Number(memberForm.birth_day) : null,
      birth_year: birthYear ? Number(birthYear) : null,
    };

    setSavingMember(true);
    if (editingMember) {
      const res = await fetch(`/api/admin/family-members/${editingMember.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => null);
      if (!res?.ok) {
        toast.error(failureMessage(`save ${firstName}`, res ? res.status : "network"));
        setSavingMember(false);
        return false;
      }
      toast.success(`${firstName} saved.`);
    } else {
      const res = await fetch("/api/admin/family-members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => null);
      if (!res?.ok) {
        toast.error(failureMessage(`add ${firstName}`, res ? res.status : "network"));
        setSavingMember(false);
        return false;
      }
      toast.success(`${firstName} added.`);
    }
    setSavingMember(false);
    closeMemberForm();
    loadFamilyMembers(editing.id);
    return true;
  }

  async function handleDeleteMember(fm: FamilyMember) {
    const res = await fetch(`/api/admin/family-members/${fm.id}`, {
      method: "DELETE",
    }).catch(() => null);
    if (!res?.ok) {
      toast.error(
        failureMessage(`remove ${fm.first_name}`, res ? res.status : "network"),
      );
      // A dropped connection may have reached the server, and a 404 means the
      // person is already gone: either way the list is stale.
      if (!res || res.status === 404) {
        setRemovingMember(null);
        if (editing) loadFamilyMembers(editing.id);
      }
      return;
    }
    toast.success(`Removed ${fm.first_name} from the household.`);
    setRemovingMember(null);
    if (editing) loadFamilyMembers(editing.id);
  }

  const header = (
    <PageHeader
      title="Households"
      subtitle="People who live together share an address and home phone in the directory."
      actions={
        // An empty list's empty state carries Add household; holding it back
        // while loading keeps it from flashing in the header first.
        (status === "failed" || families.length > 0) && (
          <Button size="lg" onClick={openCreate}>
            <Plus className="mr-2 h-5 w-5" aria-hidden="true" />
            Add household
          </Button>
        )
      }
    />
  );

  if (status !== "ready") {
    return (
      <PageContainer size="wide">
        {header}
        {status === "loading" ? (
          <LoadingState thing="households" />
        ) : (
          <ErrorState
            thing="households"
            onRetry={() => {
              setStatus("loading");
              loadFamilies();
            }}
          />
        )}
      </PageContainer>
    );
  }

  const shownFamilies = families.filter((f) =>
    matchesSearch(query, [f.family_name, f.city, f.address_line1, ...f.members.map(displayName)]),
  );

  return (
    <PageContainer size="wide">
      {header}

      {families.length === 0 ? (
        <EmptyState
          icon={Home}
          message="No households yet."
          action={
            <Button onClick={openCreate}>
              <Plus aria-hidden="true" />
              Add household
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-6 max-w-md space-y-2">
            <Label htmlFor="household-search" className="text-base">
              Search households
            </Label>
            <div className="relative">
              <Search
                className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="household-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Household, member or address"
                autoComplete="off"
                className="pl-10 text-base"
              />
            </div>
            <p role="status" className="text-base text-muted-foreground">
              {query.trim()
                ? `${shownFamilies.length} of ${families.length} households`
                : families.length === 1
                  ? "1 household"
                  : `${families.length} households`}
            </p>
          </div>
          {shownFamilies.length === 0 ? (
            <EmptyState
              icon={Search}
              message="No households match that search."
              action={
                <Button variant="outline" onClick={() => setQuery("")}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Household</TableHead>
                  <TableHead className="hidden md:table-cell">Address</TableHead>
                  <TableHead className="hidden md:table-cell">Members</TableHead>
                  <TableHead>
                    <span className="sr-only">Edit</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shownFamilies.map((family) => {
                  const address = family.address_line1 && (
                    <p>
                      {family.address_line1}
                      {family.address_line2 && `, ${family.address_line2}`}
                      {family.city && `, ${family.city}`}
                      {family.state && `, ${family.state}`}
                      {family.postal_code && ` ${family.postal_code}`}
                    </p>
                  );
                  const phone = family.phone_home && <p>{formatPhone(family.phone_home)}</p>;
                  const members =
                    family.members.length === 0 ? (
                      <p className="text-muted-foreground">No members</p>
                    ) : (
                      <ul className="flex flex-wrap gap-x-4">
                        {family.members.map((m) => (
                          <li key={m.id}>
                            <Link
                              href={`/admin/members/${m.id}`}
                              className="inline-flex min-h-11 items-center text-brand-primary-text underline underline-offset-4 hover:text-foreground"
                            >
                              {displayName(m)}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    );
                  return (
                    <TableRow key={family.id}>
                      <TableCell className="py-2 align-top md:whitespace-nowrap">
                        <p className="flex min-h-11 items-center font-semibold">{family.family_name}</p>
                        {/* A phone has room for one column, so the other two sit under the name. */}
                        <div className="text-muted-foreground md:hidden">
                          {address}
                          {phone}
                        </div>
                        <div className="md:hidden">{members}</div>
                      </TableCell>
                      <TableCell className="hidden py-2 align-top text-muted-foreground md:table-cell">
                        <div className="flex min-h-11 flex-col justify-center">
                          {address}
                          {phone}
                        </div>
                      </TableCell>
                      <TableCell className="hidden py-2 align-top md:table-cell">{members}</TableCell>
                      <TableCell className="py-2 pl-0 align-top">
                        <Button
                          variant="outline"
                          onClick={() => openEdit(family)}
                          aria-label={`Edit ${family.family_name}`}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit household" : "Add household"}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <RequiredLegend />
            <div className="space-y-2">
              <Label htmlFor="family_name" required>Household name</Label>
              <Input
                id="family_name"
                aria-required="true"
                value={form.family_name}
                onChange={(e) =>
                  setForm({ ...form, family_name: e.target.value })
                }
                {...invalidFieldProps("family_name", formErrors.family_name)}
              />
              <FieldError fieldId="family_name" message={formErrors.family_name} />
            </div>

            {editing && (
              <div className="space-y-2">
                <Label>Household photo</Label>
                {photoUrl ? (
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photoUrl}
                      alt={`${form.family_name} household photo`}
                      className="w-full aspect-[4/3] object-cover rounded-lg"
                    />
                    <div className="absolute bottom-2 right-2 flex gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={uploadingPhoto || removingPhoto}
                        onClick={() => photoInputRef.current?.click()}
                      >
                        <Camera className="mr-1 h-4 w-4" />
                        {uploadingPhoto ? "Uploading…" : "Replace photo"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={uploadingPhoto || removingPhoto}
                        onClick={handlePhotoRemove}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span className="sr-only">Remove photo</span>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploadingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Camera className="mr-1 h-4 w-4" />
                    {uploadingPhoto ? "Uploading…" : "Add photo"}
                  </Button>
                )}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
                <p className="text-base text-muted-foreground">
                  Shown on the household&apos;s directory card in place of
                  individual avatars.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="f_address1">Street address</Label>
              <Input
                id="f_address1"
                value={form.address_line1}
                onChange={(e) =>
                  setForm({ ...form, address_line1: e.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="f_address2">Apt / unit</Label>
              <Input
                id="f_address2"
                value={form.address_line2}
                onChange={(e) =>
                  setForm({ ...form, address_line2: e.target.value })
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              <div className="col-span-2 space-y-2 sm:col-span-3">
                <Label htmlFor="f_city">City</Label>
                <Input
                  id="f_city"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                />
              </div>
              <div className="space-y-2 sm:col-span-1">
                <Label htmlFor="f_state">State</Label>
                <Input
                  id="f_state"
                  value={form.state}
                  onChange={(e) =>
                    setForm({ ...form, state: e.target.value.toUpperCase() })
                  }
                  maxLength={2}
                  className="uppercase"
                  {...invalidFieldProps("f_state", formErrors.state)}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="f_zip">ZIP</Label>
                <Input
                  id="f_zip"
                  value={form.postal_code}
                  onChange={(e) =>
                    setForm({ ...form, postal_code: e.target.value })
                  }
                  {...invalidFieldProps("f_zip", formErrors.postal_code)}
                />
              </div>
              <div className="col-span-2 sm:col-span-6">
                <FieldError fieldId="f_state" message={formErrors.state} />
                <FieldError fieldId="f_zip" message={formErrors.postal_code} />
              </div>
            </div>
            <RecordsNote records={detailRecords} field="address" onUseChurchValue={restoreChurchValue} busy={restoring || saving} />

            {form.phone_profile_id ? (
              <div className="space-y-2">
                <p className="text-base font-medium">Home phone</p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-base">Uses {phoneOwnerName}&apos;s mobile</p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setForm({ ...form, phone_profile_id: null })}
                  >
                    Clear
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="f_phone">Home phone</Label>
                <Input
                  id="f_phone"
                  type="tel"
                  value={form.phone_home}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      phone_home: formatPhoneAsYouType(e.target.value),
                    })
                  }
                  {...invalidFieldProps("f_phone", formErrors.phone_home)}
                />
                <FieldError fieldId="f_phone" message={formErrors.phone_home} />
                <RecordsNote records={detailRecords} field="phone_home" onUseChurchValue={restoreChurchValue} busy={restoring || saving} />
              </div>
            )}

            <div className="space-y-2">
              <p className="text-base font-medium">Anniversary</p>
              <AnniversaryFields
                idPrefix="f_"
                month={form.anniversary_month}
                day={form.anniversary_day}
                year={form.anniversary_year}
                onChange={(changes) => setForm({ ...form, ...changes })}
                errors={formErrors}
              />
              <RecordsNote
                records={detailRecords}
                field="anniversary"
                onUseChurchValue={restoreChurchValue}
                busy={restoring || saving}
              />
              <p className="text-base text-muted-foreground">
                Shown on the household&apos;s directory card only when a spouse is listed.
              </p>
            </div>

            {editing && (
              <>
                <Separator />
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-base font-semibold">Listed without an account</p>
                    {!showMemberForm && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={startAddMember}
                      >
                        <Plus aria-hidden="true" />
                        Add someone
                      </Button>
                    )}
                  </div>

                  {familyMembers.length > 0 && (
                    <ul className="space-y-2 mb-3">
                      {familyMembers.map((fm) => (
                        <li
                          key={fm.id}
                          className="flex items-center justify-between gap-2 text-base bg-muted/40 rounded-md px-3 py-2"
                        >
                          <div>
                            <span className="font-medium">
                              {fm.first_name}
                              {fm.last_name && ` ${fm.last_name}`}
                            </span>
                            <span className="text-muted-foreground ml-2">
                              · {RELATIONSHIPS.find((r) => r.value === fm.relationship)?.label ?? fm.relationship}
                            </span>
                            {fm.birth_month && fm.birth_day && (
                              <span className="text-muted-foreground ml-2">
                                · {MONTHS[fm.birth_month - 1]?.label} {fm.birth_day}
                              </span>
                            )}
                          </div>
                          <div className="flex gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => startEditMember(fm)}
                            >
                              <Pencil aria-hidden="true" />
                              <span className="sr-only">Edit {fm.first_name}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setRemovingMember(fm)}
                            >
                              <Trash2 className="text-destructive" aria-hidden="true" />
                              <span className="sr-only">Remove {fm.first_name}</span>
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {familyMembers.length === 0 && !showMemberForm && (
                    <p className="text-base text-muted-foreground mb-3">
                      No one is listed without an account yet.
                    </p>
                  )}

                  {showMemberForm && (
                    <div className="border rounded-md p-3 space-y-3 bg-muted/20">
                      <div className="flex items-center justify-between">
                        <p className="text-base font-medium">
                          {editingMember ? `Edit ${editingMember.first_name}` : "Add someone without an account"}
                        </p>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={closeMemberForm}
                        >
                          <X aria-hidden="true" />
                          <span className="sr-only">Cancel</span>
                        </Button>
                      </div>

                      <DirectoryNotice />
                      {memberIsChildWithoutAccount && <ChildListingNotice />}

                      <RequiredLegend />

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="fm_first" required>
                            First name
                          </Label>
                          <Input
                            id="fm_first"
                            aria-required="true"
                            value={memberForm.first_name}
                            onChange={(e) => {
                              setMemberForm({ ...memberForm, first_name: e.target.value });
                              setMemberNameErrors((errors) => ({ ...errors, first: undefined }));
                            }}
                            {...invalidFieldProps("fm_first", memberNameErrors.first)}
                          />
                          <FieldError fieldId="fm_first" message={memberNameErrors.first} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="fm_last">
                            Last name
                          </Label>
                          <Input
                            id="fm_last"
                            value={memberForm.last_name}
                            onChange={(e) => {
                              setMemberForm({ ...memberForm, last_name: e.target.value });
                              setMemberNameErrors((errors) => ({ ...errors, last: undefined }));
                            }}
                            {...invalidFieldProps("fm_last", memberNameErrors.last)}
                          />
                          <FieldError fieldId="fm_last" message={memberNameErrors.last} />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="fm_rel">
                          Relationship
                        </Label>
                        <Select
                          items={RELATIONSHIPS}
                          value={memberForm.relationship}
                          onValueChange={(v) => {
                            const relationship = v as FamilyMemberRelationship;
                            setMemberForm({ ...memberForm, relationship });
                            if (
                              isChildWithoutAccount({
                                relationship,
                                claimed_profile_id: editingMember?.claimed_profile_id,
                              })
                            ) {
                              setMemberBirthErrors((prev) =>
                                birthdayErrorsWithoutYear(prev, {
                                  month: memberForm.birth_month,
                                  day: memberForm.birth_day,
                                }),
                              );
                            }
                          }}
                        >
                          <SelectTrigger id="fm_rel" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {RELATIONSHIPS.map((r) => (
                              <SelectItem key={r.value} value={r.value}>
                                {r.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div>
                        <Label>Birthday</Label>
                        {editingMember?.claimed_profile_id && (
                          <p className="text-base text-muted-foreground mt-1">
                            The directory shows the birthday on {editingMember.first_name}&apos;s profile. Change that
                            one in Edit member.
                          </p>
                        )}
                        <div className={`grid gap-2 mt-1 ${memberIsChildWithoutAccount ? "grid-cols-2" : "grid-cols-3"}`}>
                          <MonthSelect
                            id="fm_birth_month"
                            aria-label="Birthday month"
                            className="w-full"
                            value={memberForm.birth_month}
                            onChange={(month) =>
                              setMemberForm({
                                ...memberForm,
                                birth_month: month,
                                ...(month ? {} : { birth_day: "", birth_year: "" }),
                              })
                            }
                            error={memberBirthErrors.birth_month}
                          />
                          <Input
                            type="number"
                            min="1"
                            max="31"
                            placeholder="Day"
                            id="fm_birth_day"
                            aria-label="Birthday day"
                            {...invalidFieldProps("fm_birth_day", memberBirthErrors.birth_day)}
                            value={memberForm.birth_day}
                            onChange={(e) =>
                              setMemberForm({ ...memberForm, birth_day: e.target.value })
                            }
                          />
                          {!memberIsChildWithoutAccount && (
                            <Input
                              type="number"
                              min="1900"
                              max="2100"
                              placeholder="Year"
                              id="fm_birth_year"
                              aria-label="Birthday year"
                              {...invalidFieldProps("fm_birth_year", memberBirthErrors.birth_year)}
                              value={memberForm.birth_year}
                              onChange={(e) =>
                                setMemberForm({ ...memberForm, birth_year: e.target.value })
                              }
                            />
                          )}
                        </div>
                        <FieldError fieldId="fm_birth_month" message={memberBirthErrors.birth_month} />
                        <FieldError fieldId="fm_birth_day" message={memberBirthErrors.birth_day} />
                        <FieldError fieldId="fm_birth_year" message={memberBirthErrors.birth_year} />
                      </div>

                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={closeMemberForm}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          disabled={savingMember}
                          onClick={handleSaveMember}
                        >
                          {savingMember ? "Saving…" : editingMember ? "Save" : "Add"}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <DialogFooter className="flex sm:justify-between">
            {editing && (
              <Button
                variant="destructive"
                disabled={membersFamilyId !== editing.id}
                onClick={() =>
                  setDeletingFamily(families.find((f) => f.id === editing.id) ?? null)
                }
              >
                <Trash2 aria-hidden="true" />
                Delete household
              </Button>
            )}
            <div className="flex gap-2 sm:ml-auto">
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving || restoring}
              >
                {saving ? "Saving…" : editing ? "Save changes" : "Add household"}
              </Button>
            </div>
          </DialogFooter>

          <ConfirmDialog
            open={deletingFamily !== null}
            onOpenChange={(open) => !open && setDeletingFamily(null)}
            title={`Delete ${deletingFamily?.family_name ?? ""}?`}
            description={deleteHouseholdConsequence(
              deletingFamily?.members.length ?? 0,
              familyMembers.length,
            )}
            confirmLabel="Delete household"
            pendingLabel="Deleting…"
            onConfirm={async () => {
              if (deletingFamily) await handleDelete(deletingFamily);
            }}
          />
          <ConfirmDialog
            open={removingMember !== null}
            onOpenChange={(open) => !open && setRemovingMember(null)}
            title={`Remove ${removingMember?.first_name ?? ""} from this household?`}
            description="They won't be listed with this household in the directory anymore."
            confirmLabel="Remove from household"
            pendingLabel="Removing…"
            onConfirm={async () => {
              if (removingMember) await handleDeleteMember(removingMember);
            }}
          />
          {relabel.dialog}
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}

function deleteHouseholdConsequence(memberCount: number, withoutAccountCount: number): string {
  const parts: string[] = [];
  if (memberCount > 0) {
    parts.push(
      memberCount === 1
        ? "Its 1 member is left without a household."
        : `Its ${memberCount} members are left without a household.`,
    );
  }
  if (withoutAccountCount > 0) {
    parts.push(
      withoutAccountCount === 1
        ? "The 1 person listed without an account is deleted."
        : `The ${withoutAccountCount} people listed without an account are deleted.`,
    );
  }
  parts.push("This can't be undone.");
  return parts.join(" ");
}
