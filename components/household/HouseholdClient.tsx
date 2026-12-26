"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { HouseholdMemberEditClient } from "@/components/household/HouseholdMemberEditClient";
import { FamilyMemberForm } from "@/components/household/FamilyMemberForm";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { toast } from "sonner";
import { failureMessage, NETWORK_ERROR } from "@/lib/errorCopy";
import { Pencil, Plus, User, UserPlus, Users } from "lucide-react";
import { DirectoryNotice } from "@/components/profile/DirectoryNotice";
import { NoAccountBadge } from "@/components/people/NoAccountBadge";
import { EmptyState } from "@/components/states/EmptyState";
import { AnniversaryFields } from "@/components/profile/AnniversaryFields";
import { RecordsNote } from "@/components/profile/RecordsNote";
import { SuggestedChildren } from "@/components/household/SuggestedChildren";
import { HouseholdDetails } from "@/components/household/HouseholdDetails";
import type { SuggestedChild } from "@/lib/integrations/records/profileRecords";
import { HOUSEHOLD_FIELD_COLUMNS, type HouseholdField } from "@/supabase/functions/_shared/records-households";
import { type ProfileRecords, recordsLabel } from "@/lib/integrations/records/labels";
import { FIELD_COLUMNS } from "@/supabase/functions/_shared/records-copy";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { householdFieldErrors, type HouseholdFieldErrors } from "@/app/api/household/householdUpdates";
import { calendarDate, relLabel } from "@/components/directory/utils";
import { childGradeLabel } from "@/lib/grade";
import {
  formatPhone,
  formatPhoneAsYouType,
  titleCaseName,
  titleCaseStreet,
  titleCaseCity,
} from "@/lib/sanitize";
import { displayName, initials } from "@/lib/names";
import {
  canChangeHousehold,
  canEditSpouseProfiles as computeCanEditSpouseProfiles,
  HOUSEHOLD_CHANGED,
  type HasLogin,
  type HouseholdSummary,
} from "@/lib/household";
import type { Profile, FamilyUnit, FamilyMember, FamilyMemberRelationship } from "@/lib/types";

const LINK_RELATIONSHIPS: { value: FamilyMemberRelationship; label: string }[] = [
  { value: "spouse", label: "Spouse" },
  { value: "primary", label: "Primary" },
  { value: "child", label: "Child (adult)" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
];

interface HouseholdInfo {
  family_name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  /** SHARED_PHONE, or the id of the spouse whose mobile is the household phone. */
  phone_choice: string;
  phone_home: string;
  anniversary_month: string;
  anniversary_day: string;
  anniversary_year: string;
}

const SHARED_PHONE = "shared";

interface SearchResult {
  id: string;
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  avatar_url: string | null;
  email: string | null;
}

interface HouseholdClientProps {
  currentProfile: Profile;
  family: FamilyUnit;
  initialFamilyMembers: FamilyMember[];
  householdProfiles: ((Profile & HasLogin) | HouseholdSummary)[];
  /** The church's calendar date, YYYY-MM-DD. */
  today: string;
  /** Called when the user clicks "Edit" on their own row — the parent switches to the Me tab */
  onEditSelf: () => void;
  /** Each household member's records state, by profile id. */
  householdRecords?: Record<string, ProfileRecords>;
  /** Which of the household's own details came from the church's records: address, home phone, anniversary. */
  householdDetailRecords?: ProfileRecords | null;
  /** Children the church's records suggest, shown to the household's primary and spouse. */
  suggestedChildren?: SuggestedChild[];
}

type HouseholdDetailField = "anniversary" | HouseholdField;

function fromFamily(f: FamilyUnit): HouseholdInfo {
  return {
    family_name: f.family_name,
    address_line1: f.address_line1 ?? "",
    address_line2: f.address_line2 ?? "",
    city: f.city ?? "",
    state: f.state ?? "",
    postal_code: f.postal_code ?? "",
    phone_choice: f.phone_profile_id ?? SHARED_PHONE,
    phone_home: formatPhone(f.phone_home) ?? "",
    anniversary_month: f.anniversary_month?.toString() ?? "",
    anniversary_day: f.anniversary_day?.toString() ?? "",
    anniversary_year: f.anniversary_year?.toString() ?? "",
  };
}

function MemberRow({
  profile,
  isYou,
  badge,
  action,
}: {
  profile: Pick<Profile, "avatar_url" | "relationship" | "gender" | "first_name" | "last_name" | "preferred_name">;
  isYou?: boolean;
  badge?: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar className="h-12 w-12 shrink-0">
          {profile.avatar_url && (
            <AvatarImage src={profile.avatar_url} alt={displayName(profile)} />
          )}
          <AvatarFallback className="bg-brand-primary text-base text-white">
            {initials(profile)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="text-base font-medium">{displayName(profile)}</p>
          <p className="text-base text-muted-foreground">
            {[relLabel(profile.relationship, profile.gender), isYou && "You"].filter(Boolean).join(" · ")}
          </p>
          {badge}
        </div>
      </div>
      {action}
    </div>
  );
}

export function HouseholdClient({
  currentProfile,
  family,
  initialFamilyMembers,
  householdProfiles,
  today,
  onEditSelf,
  householdRecords = {},
  householdDetailRecords = null,
  suggestedChildren = [],
}: HouseholdClientProps) {
  const router = useRouter();
  const todayDate = calendarDate(today);
  const [info, setInfo] = useState<HouseholdInfo>(fromFamily(family));
  const [savingInfo, setSavingInfo] = useState(false);
  const [errors, setErrors] = useState<HouseholdFieldErrors>({});
  // An object, so a second save with the same first error still refocuses.
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);

  // Focus waits for the render that ties the message to the field, so a
  // screen reader reads the message when focus lands.
  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  /** A person's edit, which clears the message on each field it changes. */
  function edit(changes: Partial<HouseholdInfo>) {
    setInfo((prev) => ({ ...prev, ...changes }));
    setErrors((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([field]) => !(field in changes))),
    );
  }

  // "Add a member" dialog
  const [addDialogOpen, setAddDialogOpen] = useState(false);

  // Edit sheets for another member of the household / someone only listed in it
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [fmSheetState, setFmSheetState] = useState<
    { mode: "new" } | { mode: "edit"; member: FamilyMember } | null
  >(null);
  const [removingMember, setRemovingMember] = useState<FamilyMember | null>(null);

  // "Link existing account" search within the dialog
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkRelationship, setLinkRelationship] = useState<FamilyMemberRelationship>("spouse");
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canEditSpouseProfiles = computeCanEditSpouseProfiles(currentProfile);
  const canSaveHousehold = canChangeHousehold(currentProfile);
  const withAccount = householdProfiles.filter((p) => p.has_login);
  const membersWithoutAccount = householdProfiles.filter((p) => !p.has_login);

  // Another spouse's number can only be kept or cleared here; the server lets
  // nobody else choose it.
  const savedOwner = householdProfiles.find((p) => p.id === family.phone_profile_id);
  const phoneChoices = [
    { value: SHARED_PHONE, label: "Shared home phone" },
    ...(canEditSpouseProfiles && (currentProfile.phone_mobile || family.phone_profile_id === currentProfile.id)
      ? [
          {
            value: currentProfile.id,
            label: currentProfile.phone_mobile
              ? `My mobile, ${formatPhone(currentProfile.phone_mobile)}`
              : "My mobile",
          },
        ]
      : []),
    ...(family.phone_profile_id && family.phone_profile_id !== currentProfile.id
      ? [
          {
            value: family.phone_profile_id,
            label: `${savedOwner?.preferred_name || savedOwner?.first_name || "Spouse"}'s mobile`,
          },
        ]
      : []),
  ];

  // ---- Household info ----
  async function handleSaveInfo(e: React.FormEvent) {
    e.preventDefault();
    if (restoring) return;

    const choice = info.phone_choice === SHARED_PHONE ? null : info.phone_choice;
    const body = {
      family_name: info.family_name,
      address_line1: info.address_line1,
      address_line2: info.address_line2,
      city: info.city,
      state: info.state,
      postal_code: info.postal_code,
      anniversary_month: info.anniversary_month,
      anniversary_day: info.anniversary_day,
      anniversary_year: info.anniversary_year,
      ...(choice === null ? { phone_home: info.phone_home } : {}),
      ...(choice !== family.phone_profile_id ? { phone_profile_id: choice } : {}),
    };

    // Each key is the id of its field, in the order the fields appear.
    const found = householdFieldErrors(body);
    setErrors(found);
    const firstInvalid = Object.keys(found)[0];
    if (firstInvalid) {
      setFocusTarget({ id: firstInvalid });
      return;
    }

    setSavingInfo(true);
    const res = await fetch("/api/household", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, household_id: family.id }),
    }).catch(() => null);
    setSavingInfo(false);

    if (!res?.ok) {
      toast.error(
        failureMessage("save the household", res?.status ?? "network", {
          403: "Only that spouse can choose their own number. Choose a shared home phone, or ask them to.",
          409: HOUSEHOLD_CHANGED,
        }),
      );
      return;
    }

    toast.success("Household saved.");
    router.refresh();
  }

  // Writing the church's value back is enough: the database marks the
  // detail as from the church's records again.
  const [restoring, setRestoring] = useState(false);
  async function restoreChurchValue(field: HouseholdDetailField) {
    const label = recordsLabel(householdDetailRecords, field);
    if (label?.kind !== "changed" || !label.churchValue) return;
    const columns = field === "anniversary" ? FIELD_COLUMNS.anniversary : HOUSEHOLD_FIELD_COLUMNS[field];
    const church = Object.fromEntries(
      columns.map((column) => [column, label.churchValue?.[column] == null ? "" : String(label.churchValue[column])]),
    ) as Partial<HouseholdInfo>;
    setRestoring(true);
    const res = await fetch("/api/household", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...church, household_id: family.id }),
    }).catch(() => null);
    setRestoring(false);
    if (!res?.ok) {
      toast.error(failureMessage("use your church's value", res?.status ?? "network", { 409: HOUSEHOLD_CHANGED }));
      return;
    }
    edit(field === "phone_home" ? { phone_home: formatPhone(church.phone_home) ?? "" } : church);
    toast.success("Your church's value is back.");
    router.refresh();
  }

  // ---- Remove someone without an account ----
  async function handleDeleteMember(fm: FamilyMember) {
    const res = await fetch(`/api/household/members/${fm.id}`, { method: "DELETE" }).catch(
      () => null,
    );
    if (!res?.ok) {
      toast.error(res ? failureMessage(`remove ${fm.first_name}`, res.status) : NETWORK_ERROR);
      // The request may have reached the server before the connection dropped.
      if (!res) {
        setRemovingMember(null);
        router.refresh();
      }
      return;
    }
    toast.success(`Removed ${fm.first_name} from your household.`);
    setRemovingMember(null);
    router.refresh();
  }

  // ---- Link existing account ----
  useEffect(() => {
    if (searchQuery.length < 2) {
      setSearchResults([]);
      return;
    }

    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(async () => {
      setSearchLoading(true);
      setSearchFailed(false);
      try {
        const res = await fetch(
          `/api/household/search-members?q=${encodeURIComponent(searchQuery)}`,
        );
        if (res.ok) {
          const body = await res.json();
          setSearchResults(body.data ?? []);
        } else {
          setSearchFailed(true);
          toast.error(failureMessage("search for members", res.status));
        }
      } catch {
        setSearchFailed(true);
        toast.error(failureMessage("search for members", "network"));
      } finally {
        setSearchLoading(false);
      }
    }, 300);

    return () => {
      if (searchTimeout.current) clearTimeout(searchTimeout.current);
    };
  }, [searchQuery]);

  async function handleLinkMember(profileId: string) {
    setLinkingId(profileId);

    const res = await fetch("/api/household/link-member", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile_id: profileId, relationship: linkRelationship }),
    });

    setLinkingId(null);

    if (!res.ok) {
      toast.error(
        failureMessage("add them to your household", res.status, {
          409: "They're already in a household. Ask a church admin to move them.",
        }),
      );
      return;
    }

    toast.success("Member added to your household.");
    setAddDialogOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setLinkRelationship("spouse");
    router.refresh();
  }

  return (
    <div className="space-y-8">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-2xl">Household details</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!canSaveHousehold ? (
            <HouseholdDetails
              family={family}
              phoneOwner={
                family.phone_profile_id === currentProfile.id ? currentProfile : (savedOwner ?? null)
              }
              ownerIsViewer={family.phone_profile_id === currentProfile.id}
            />
          ) : (
          <form onSubmit={handleSaveInfo} noValidate className="space-y-4">
            <DirectoryNotice />
            <RequiredLegend />
            <div className="space-y-2">
              <Label htmlFor="family_name" className="text-base" required>
                Household name
              </Label>
              <Input
                id="family_name"
                value={info.family_name}
                onChange={(e) => edit({ family_name: e.target.value })}
                onBlur={(e) =>
                  setInfo({ ...info, family_name: titleCaseName(e.target.value) || "" })
                }
                required
                className="text-base py-5"
                {...invalidFieldProps("family_name", errors.family_name)}
              />
              <FieldError fieldId="family_name" message={errors.family_name} />
            </div>

            <Separator />

            <div className="space-y-2">
              <Label htmlFor="address_line1" className="text-base">
                Street address
              </Label>
              <Input
                id="address_line1"
                value={info.address_line1}
                onChange={(e) => setInfo({ ...info, address_line1: e.target.value })}
                onBlur={(e) =>
                  setInfo({ ...info, address_line1: titleCaseStreet(e.target.value) || "" })
                }
                className="text-base py-5"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="address_line2" className="text-base">
                Apt / unit
              </Label>
              <Input
                id="address_line2"
                value={info.address_line2}
                onChange={(e) => setInfo({ ...info, address_line2: e.target.value })}
                onBlur={(e) =>
                  setInfo({ ...info, address_line2: titleCaseStreet(e.target.value) || "" })
                }
                className="text-base py-5"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
              <div className="sm:col-span-3 space-y-2">
                <Label htmlFor="city" className="text-base">
                  City
                </Label>
                <Input
                  id="city"
                  value={info.city}
                  onChange={(e) => setInfo({ ...info, city: e.target.value })}
                  onBlur={(e) =>
                    setInfo({ ...info, city: titleCaseCity(e.target.value) || "" })
                  }
                  className="text-base py-5"
                />
              </div>
              <div className="sm:col-span-1 space-y-2">
                <Label htmlFor="state" className="text-base">
                  State
                </Label>
                <Input
                  id="state"
                  value={info.state}
                  onChange={(e) => edit({ state: e.target.value.toUpperCase() })}
                  maxLength={2}
                  className="text-base py-5 uppercase"
                  {...invalidFieldProps("state", errors.state)}
                />
                <FieldError fieldId="state" message={errors.state} />
              </div>
              <div className="sm:col-span-2 space-y-2">
                <Label htmlFor="postal_code" className="text-base">
                  ZIP
                </Label>
                <Input
                  id="postal_code"
                  value={info.postal_code}
                  onChange={(e) => edit({ postal_code: e.target.value })}
                  className="text-base py-5"
                  {...invalidFieldProps("postal_code", errors.postal_code)}
                />
                <FieldError fieldId="postal_code" message={errors.postal_code} />
              </div>
            </div>

            <RecordsNote
              records={householdDetailRecords}
              field="address"
              onUseChurchValue={() => restoreChurchValue("address")}
              busy={restoring || savingInfo}
            />

            <Separator />

            {phoneChoices.length > 1 && (
              <div className="space-y-2">
                <Label htmlFor="phone_choice" className="text-base">
                  Household phone
                </Label>
                <Select
                  items={phoneChoices}
                  value={info.phone_choice}
                  onValueChange={(v) => setInfo({ ...info, phone_choice: v ?? SHARED_PHONE })}
                >
                  <SelectTrigger id="phone_choice" className="w-full py-5 text-base">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {phoneChoices.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {info.phone_choice === SHARED_PHONE && (
              <div className="space-y-2">
                <Label htmlFor="phone_home" className="text-base">
                  Home phone
                </Label>
                <Input
                  id="phone_home"
                  type="tel"
                  inputMode="tel"
                  value={info.phone_home}
                  onChange={(e) => edit({ phone_home: formatPhoneAsYouType(e.target.value) })}
                  className="text-base py-5"
                  {...invalidFieldProps("phone_home", errors.phone_home)}
                />
                <FieldError fieldId="phone_home" message={errors.phone_home} />
                <RecordsNote
                  records={householdDetailRecords}
                  field="phone_home"
                  onUseChurchValue={() => restoreChurchValue("phone_home")}
                  busy={restoring || savingInfo}
                />
              </div>
            )}

            <div className="space-y-2">
              <p className="text-base font-medium">
                Anniversary
              </p>
              <AnniversaryFields
                month={info.anniversary_month}
                day={info.anniversary_day}
                year={info.anniversary_year}
                onChange={edit}
                errors={errors}
              />
              <RecordsNote
                records={householdDetailRecords}
                field="anniversary"
                onUseChurchValue={() => restoreChurchValue("anniversary")}
                busy={restoring || savingInfo}
              />
            </div>

            <div className="border-t pt-5">
              <Button type="submit" size="lg" disabled={savingInfo || restoring}>
                {savingInfo ? "Saving…" : "Save household"}
              </Button>
            </div>
          </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>
              <h2 className="text-2xl">Members with an account</h2>
            </CardTitle>
            {canEditSpouseProfiles && (
              <Button variant="outline" onClick={() => setAddDialogOpen(true)}>
                <UserPlus className="mr-2 h-5 w-5" aria-hidden="true" />
                Add a member
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Current user */}
          <MemberRow
            profile={currentProfile}
            isYou
            action={
              <Button variant="outline" onClick={onEditSelf}>
                <Pencil className="mr-2 h-5 w-5" aria-hidden="true" />
                Edit
              </Button>
            }
          />

          {withAccount.map((p) => (
            <MemberRow
              key={p.id}
              profile={p}
              action={
                canEditSpouseProfiles ? (
                  <Button
                    variant="outline"
                    onClick={() => setEditingMemberId(p.id)}
                    aria-label={`Edit ${displayName(p)}`}
                  >
                    <Pencil className="mr-2 h-5 w-5" aria-hidden="true" />
                    Edit
                  </Button>
                ) : (
                  <span className="text-base text-muted-foreground">
                    They edit their own profile
                  </span>
                )
              }
            />
          ))}

          {withAccount.length === 0 && (
            <p className="text-base text-muted-foreground">
              No one else in your household has an account yet.
            </p>
          )}
        </CardContent>
      </Card>

      {canEditSpouseProfiles && <SuggestedChildren suggestions={suggestedChildren} today={todayDate} />}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>
              <h2 className="text-2xl">Others in your household</h2>
            </CardTitle>
            {canEditSpouseProfiles && (
              <Button variant="outline" onClick={() => setFmSheetState({ mode: "new" })}>
                <Plus className="mr-2 h-5 w-5" aria-hidden="true" />
                Add someone without an account
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-base text-muted-foreground">
            Children, parents and anyone else who doesn&apos;t have their own account.
            {canEditSpouseProfiles && (
              <> If they already have one, use Add a member instead.</>
            )}
          </p>
          {canEditSpouseProfiles && membersWithoutAccount.length > 0 && (
            <p className="text-base text-muted-foreground">
              Only a church admin can take a member marked No account out of the household.
            </p>
          )}

          {membersWithoutAccount.map((p) => (
            <div key={p.id} className="rounded-lg bg-muted/40 px-3 py-2">
              <MemberRow
                profile={p}
                badge={<NoAccountBadge className="text-base" />}
                action={
                  canEditSpouseProfiles && (
                    <Button
                      variant="outline"
                      onClick={() => setEditingMemberId(p.id)}
                      aria-label={`Edit ${displayName(p)}`}
                    >
                      <Pencil className="mr-2 h-5 w-5" aria-hidden="true" />
                      Edit
                    </Button>
                  )
                }
              />
            </div>
          ))}

          {initialFamilyMembers.map((fm) => (
            <div
              key={fm.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Avatar className="h-12 w-12 shrink-0">
                  {fm.avatar_url && (
                    <AvatarImage
                      src={fm.avatar_url}
                      alt={fm.preferred_name || fm.first_name}
                    />
                  )}
                  <AvatarFallback className="bg-muted">
                    <User className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="text-base font-medium">{displayName(fm)}</p>
                  <p className="text-base text-muted-foreground">
                    {[relLabel(fm.relationship), childGradeLabel(fm, todayDate)].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </div>
              {canEditSpouseProfiles && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setFmSheetState({ mode: "edit", member: fm })}
                    aria-label={`Edit ${displayName(fm)}`}
                  >
                    <Pencil className="mr-2 h-5 w-5" aria-hidden="true" />
                    Edit
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setRemovingMember(fm)}
                    aria-label={`Remove ${displayName(fm)}`}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </div>
          ))}

          {initialFamilyMembers.length === 0 && membersWithoutAccount.length === 0 && (
            <EmptyState icon={Users} message="No one without an account yet." />
          )}
        </CardContent>
      </Card>

      {/* ---- Link existing account dialog ---- */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add a member to your household</DialogTitle>
            <DialogDescription className="text-base">
              Search for someone who has an account and isn&apos;t in a household yet.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="link-relationship" className="text-base">
                Their relationship to your household
              </Label>
              <Select
                items={LINK_RELATIONSHIPS}
                value={linkRelationship}
                onValueChange={(v) => setLinkRelationship(v as FamilyMemberRelationship)}
              >
                <SelectTrigger id="link-relationship" className="w-full py-5 text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LINK_RELATIONSHIPS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="link-search" className="text-base">
                Search by name
              </Label>
              <Input
                id="link-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="py-5 text-base"
              />
            </div>

            {searchLoading && (
              <p role="status" className="py-2 text-center text-base text-muted-foreground">
                Searching…
              </p>
            )}

            {!searchLoading && !searchFailed && searchResults.length === 0 && searchQuery.length >= 2 && (
              <p className="py-2 text-center text-base text-muted-foreground">
                No one without a household matches that name.
              </p>
            )}

            {searchResults.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar className="h-10 w-10 shrink-0">
                    {r.avatar_url && <AvatarImage src={r.avatar_url} alt={displayName(r)} />}
                    <AvatarFallback className="bg-brand-primary text-base text-white">
                      {initials(r)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="text-base font-medium">{displayName(r)}</p>
                    {r.email && (
                      <p className="truncate text-base text-muted-foreground">{r.email}</p>
                    )}
                  </div>
                </div>
                <Button
                  disabled={linkingId === r.id}
                  onClick={() => handleLinkMember(r.id)}
                  aria-label={`Add ${displayName(r)}`}
                >
                  {linkingId === r.id ? "Adding…" : "Add"}
                </Button>
              </div>
            ))}
          </div>

          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>

      {/* ---- Edit another enrolled member's profile ---- */}
      <Sheet open={editingMemberId !== null} onOpenChange={(o) => !o && setEditingMemberId(null)}>
        <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader className="border-b pb-3">
            <SheetTitle>Edit household member</SheetTitle>
          </SheetHeader>
          {editingMemberId && (() => {
            const editingProfile = householdProfiles.find((p) => p.id === editingMemberId);
            if (!editingProfile) return null;
            return (
              <div className="px-4 pb-6">
                <HouseholdMemberEditClient
                  key={editingMemberId}
                  // Safe: this sheet only opens via the "Edit profile" button above, which is
                  // gated behind canEditSpouseProfiles — the same condition under which
                  // householdProfiles is fetched as full Profile rows (see app/profile/page.tsx).
                  profile={editingProfile as Profile}
                  records={householdRecords[editingProfile.id] ?? null}
                  onSaved={() => {
                    setEditingMemberId(null);
                    router.refresh();
                  }}
                />
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* ---- Add / edit someone without an account ---- */}
      <Sheet open={fmSheetState !== null} onOpenChange={(o) => !o && setFmSheetState(null)}>
        <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader className="border-b pb-3">
            <SheetTitle>
              {fmSheetState?.mode === "edit"
                ? `Edit ${displayName(fmSheetState.member)}`
                : "Add someone without an account"}
            </SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-6">
            <FamilyMemberForm
              key={fmSheetState?.mode === "edit" ? fmSheetState.member.id : "new"}
              member={fmSheetState?.mode === "edit" ? fmSheetState.member : null}
              family={family}
              today={today}
              onSaved={() => {
                setFmSheetState(null);
                router.refresh();
              }}
              onCancel={() => setFmSheetState(null)}
              onChanged={() => router.refresh()}
            />
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={removingMember !== null}
        onOpenChange={(open) => !open && setRemovingMember(null)}
        title={`Remove ${removingMember?.first_name ?? ""} from your household?`}
        description="They won't be listed with your household in the directory anymore."
        confirmLabel="Remove from household"
        pendingLabel="Removing…"
        onConfirm={async () => {
          if (removingMember) await handleDeleteMember(removingMember);
        }}
      />
    </div>
  );
}
