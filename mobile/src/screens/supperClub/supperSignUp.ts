import { addressFields, peopleOf } from "@/data/supperReads";
import type { LastRotationSignUp, SupperClubRead, SupperSignUpInput } from "@/data/supperTypes";
import type { Viewer } from "@/data/types";
import { hostingErrors, type AddressFields } from "@/shared/hostingFields";
import type { SupperFormat } from "@/shared/supperFormat";
import { supperWhen } from "@/shared/supperLabels";
import { dayKey } from "@/shared/zone";

export type Option = { value: string; label: string };

export const ME = "me";
export const OTHER = "other";
export const NO_PREFERENCE = "none";

export interface ExistingSignUp {
  partyId: string;
  partnerName: string | null;
  canHost: boolean;
  seats: number | null;
  preferredDateId: string | null;
  kidsWelcome: boolean;
  accessNotes: string;
  pets: string;
  address: AddressFields | null;
  foodNotes: string;
  unavailable: string[];
}

export interface SignUpSetup {
  rotationId: string;
  groupId: string;
  format: SupperFormat;
  /** People in the viewer's household who are in the group and not signed up. */
  household: Option[];
  /** Everyone else in the group not signed up. */
  others: Option[];
  dates: Option[];
  existing: ExistingSignUp | null;
  /** The household's directory address, to start a host's address from. */
  prefill: AddressFields;
  /** Sign up again: last rotation's answers, kept only for a party of the same people. */
  lastRotation: LastRotationSignUp | null;
}

export interface SignUpForm {
  who: string;
  other: string | null;
  canHost: boolean;
  seats: string;
  address: AddressFields;
  preferred: string;
  unavailable: string[];
  kidsWelcome: boolean;
  accessNotes: string;
  pets: string;
  foodNotes: string;
}

export type SignUpErrors = { seats?: string; line1?: string; other?: string };

/** What the sign-up form starts from; null unless the rotation is taking sign-ups. */
export function signUpSetup(
  read: SupperClubRead,
  viewer: Pick<Viewer, "userId" | "timeZone">,
  groupId: string,
  now: Date,
): SignUpSetup | null {
  const { rotation, data, groupPeople } = read;
  if (!rotation || rotation.status !== "open" || !data || !groupPeople) return null;
  if (dayKey(now.toISOString(), viewer.timeZone) > rotation.signup_closes_on) return null;

  const meId = viewer.userId;
  const me = groupPeople.find((p) => p.id === meId);
  const nameOf = new Map(groupPeople.map((p) => [p.id, p.name]));
  const signedUp = new Set(data.members.map((m) => m.profile_id));
  const free = groupPeople.filter((p) => p.id !== meId && !signedUp.has(p.id));
  const household = free.filter((p) => me?.familyId && p.familyId === me.familyId);
  const others = free.filter((p) => !household.includes(p));
  const option = (p: { id: string; name: string }): Option => ({ value: p.id, label: p.name });

  const myPartyId = data.members.find((m) => m.profile_id === meId)?.party_id ?? null;
  const myParty = data.parties.find((p) => p.id === myPartyId) ?? null;
  const partnerId = myPartyId ? (peopleOf(data, myPartyId).find((id) => id !== meId) ?? null) : null;
  const address = myParty ? data.addresses.find((a) => a.party_id === myParty.id) : undefined;
  const existing: ExistingSignUp | null = myParty
    ? {
        partyId: myParty.id,
        partnerName: partnerId ? (nameOf.get(partnerId) ?? null) : null,
        canHost: myParty.can_host,
        seats: myParty.seats,
        preferredDateId: myParty.preferred_rotation_date_id,
        kidsWelcome: myParty.kids_welcome ?? false,
        accessNotes: myParty.access_notes ?? "",
        pets: myParty.pets ?? "",
        address: address ? addressFields(address) : null,
        foodNotes: data.notes.find((n) => n.party_id === myParty.id)?.food_notes ?? "",
        unavailable: data.unavailable.filter((u) => u.party_id === myParty.id).map((u) => u.rotation_date_id),
      }
    : null;

  return {
    rotationId: rotation.id,
    groupId,
    format: rotation.format,
    household: household.map(option),
    others: others.map(option),
    dates: data.dates.map((d) => ({ value: d.id, label: supperWhen(d.starts_at, viewer.timeZone) })),
    existing,
    prefill: read.prefill,
    lastRotation: existing ? null : read.last,
  };
}

export function formTitle(setup: Pick<SignUpSetup, "existing" | "lastRotation">): string {
  return setup.existing ? "Your sign-up" : setup.lastRotation ? "Sign up again" : "Sign up";
}

export function whoOptions(setup: Pick<SignUpSetup, "household" | "others">): Option[] {
  return [
    { value: ME, label: "Just me" },
    ...setup.household,
    ...(setup.others.length > 0 ? [{ value: OTHER, label: "Someone else in the group" }] : []),
  ];
}

/** The partner the form's choices name, or null for just the viewer. */
export function partnerOf(form: Pick<SignUpForm, "who" | "other">): string | null {
  return form.who === ME ? null : form.who === OTHER ? form.other : form.who;
}

export function startForm(setup: SignUpSetup): SignUpForm {
  const { existing, lastRotation, prefill, household, others } = setup;
  const lastPartner = lastRotation?.partnerId ?? null;
  const who = !lastPartner
    ? ME
    : household.some((o) => o.value === lastPartner)
      ? lastPartner
      : others.some((o) => o.value === lastPartner)
        ? OTHER
        : ME;
  const startPartner = who === ME ? null : lastPartner;
  // Last rotation's address, food needs and home notes were that party's, so
  // they carry over only while the same people sign up together.
  const kept = lastRotation && startPartner === lastPartner ? lastRotation : null;
  return {
    who,
    other: who === OTHER ? lastPartner : null,
    canHost: existing?.canHost ?? lastRotation?.canHost ?? false,
    seats: String(existing?.seats ?? lastRotation?.seats ?? 8),
    address: existing?.address ?? kept?.address ?? prefill,
    preferred: existing?.preferredDateId ?? NO_PREFERENCE,
    unavailable: existing?.unavailable ?? [],
    kidsWelcome: existing?.kidsWelcome ?? lastRotation?.kidsWelcome ?? false,
    accessNotes: existing?.accessNotes ?? kept?.accessNotes ?? "",
    pets: existing?.pets ?? kept?.pets ?? "",
    foodNotes: existing?.foodNotes ?? kept?.foodNotes ?? "",
  };
}

/** Changes who is coming; with last rotation's answers filled in, they stay only for the same partner. */
export function choosePartner(setup: SignUpSetup, form: SignUpForm, who: string, other: string | null): SignUpForm {
  if (who === form.who && other === form.other) return form;
  const next = { ...form, who, other };
  const { lastRotation, prefill } = setup;
  if (!lastRotation) return next;
  const same = partnerOf(next) === (lastRotation.partnerId ?? null);
  return {
    ...next,
    address: same ? (lastRotation.address ?? prefill) : prefill,
    accessNotes: same ? lastRotation.accessNotes : "",
    pets: same ? lastRotation.pets : "",
    foodNotes: same ? lastRotation.foodNotes : "",
  };
}

export function signUpErrors(setup: Pick<SignUpSetup, "existing">, form: SignUpForm): SignUpErrors {
  return {
    other: !setup.existing && form.who === OTHER && !form.other ? "Choose who you're signing up with." : undefined,
    ...(form.canHost ? hostingErrors(form.seats, form.address) : {}),
  };
}

export function hasErrors(errors: SignUpErrors): boolean {
  return Boolean(errors.other || errors.seats || errors.line1);
}

/** `savedPartyId` is a party an earlier try saved, whose details were not. */
export function signUpInput(setup: SignUpSetup, form: SignUpForm, savedPartyId: string | null): SupperSignUpInput {
  return {
    rotationId: setup.rotationId,
    groupId: setup.groupId,
    format: setup.format,
    partyId: setup.existing?.partyId ?? savedPartyId,
    partnerId: partnerOf(form),
    canHost: form.canHost,
    seats: form.seats,
    address: form.address,
    preferredDateId: form.preferred === NO_PREFERENCE ? null : form.preferred,
    unavailable: form.unavailable,
    kidsWelcome: form.kidsWelcome,
    accessNotes: form.accessNotes,
    pets: form.pets,
    foodNotes: form.foodNotes,
  };
}

/** Who can join the waiting list with the viewer: the group's people not in the rotation. */
export function waitlistPartners(read: Pick<SupperClubRead, "data" | "groupPeople">, meId: string): Option[] {
  const signedUp = new Set((read.data?.members ?? []).map((m) => m.profile_id));
  return (read.groupPeople ?? [])
    .filter((p) => p.id !== meId && !signedUp.has(p.id))
    .map((p) => ({ value: p.id, label: p.name }));
}
