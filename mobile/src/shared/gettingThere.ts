// Copied from lib/events/gettingThere.ts in the web app; keep the two in step.
import { byLastName } from "./coHosts";
import { displayName, type NameParts } from "./names";

export const GETTING_THERE = "Getting there";
export const PARKING_LABEL = "Parking";
export const ENTRANCE_LABEL = "Entrance";
export const ACCESSIBILITY_LABEL = "Accessibility";
export const CONTACT_LABEL = "Contact on the day";
export const NO_CONTACT = "No contact";
export const EVERY_DATE_LINE = "These are saved for every date.";
export const CALL = "Call";
export const TEXT = "Text";

export interface ContactPerson extends NameParts {
  id: string;
}

/** The three texts and the contact, as the event's own row holds them. */
export interface GettingThereValues {
  parking: string | null;
  entrance: string | null;
  accessibility: string | null;
  contact_profile_id: string | null;
}

export const NO_GETTING_THERE: GettingThereValues = {
  parking: null,
  entrance: null,
  accessibility: null,
  contact_profile_id: null,
};

/** What an event's page reads for the section. */
export interface GettingThere {
  parking: string | null;
  entrance: string | null;
  accessibility: string | null;
  /** Null when the event has no contact, or the reader can't be shown their name. */
  contact: ContactPerson | null;
  /** The contact's mobile number; null unless the database gave it to this reader for this date. */
  phone: string | null;
}

export interface ShownGettingThere {
  texts: { label: string; text: string }[];
  contact: { name: string; phone: string | null } | null;
}

const filled = (text: string | null | undefined) => (text?.trim() ? text.trim() : null);

/** The fields that have a value, in the order they show; null when none has, so the section doesn't show. */
export function shownFields(there: GettingThere | null): ShownGettingThere | null {
  if (!there) return null;
  const texts = [
    { label: PARKING_LABEL, text: filled(there.parking) },
    { label: ENTRANCE_LABEL, text: filled(there.entrance) },
    { label: ACCESSIBILITY_LABEL, text: filled(there.accessibility) },
  ].flatMap(({ label, text }) => (text ? [{ label, text }] : []));
  const contact = there.contact ? { name: displayName(there.contact), phone: filled(there.phone) } : null;
  return texts.length > 0 || contact ? { texts, contact } : null;
}

/**
 * The columns a save writes: only the ones that differ from what was loaded,
 * trimmed, with a blank as null. Empty when nothing changed. A column in
 * `unsure` was sent by a failed save that may still have landed, so it is sent again.
 */
export function gettingThereChange(
  values: GettingThereValues,
  loaded: GettingThereValues,
  unsure: readonly (keyof GettingThereValues)[] = [],
): Partial<GettingThereValues> {
  const change: Partial<GettingThereValues> = {};
  for (const key of ["parking", "entrance", "accessibility"] as const) {
    const next = filled(values[key]);
    if (unsure.includes(key) || next !== filled(loaded[key])) change[key] = next;
  }
  if (unsure.includes("contact_profile_id") || values.contact_profile_id !== loaded.contact_profile_id) {
    change.contact_profile_id = values.contact_profile_id;
  }
  return change;
}

/** The value of the "No contact" choice; a select can't hold null. */
export const NO_CONTACT_VALUE = "none";

/** The choices for "Contact on the day": "No contact" first, then the hosts by last name. */
export function contactItems(choices: readonly ContactPerson[]): { value: string; label: string }[] {
  return [
    { value: NO_CONTACT_VALUE, label: NO_CONTACT },
    ...[...choices].sort(byLastName).map((person) => ({ value: person.id, label: displayName(person) })),
  ];
}

/** The contact as the form shows it: one who is no longer a choice shows as "No contact". */
export function chosenContact(contactId: string | null, choices: readonly ContactPerson[]): string | null {
  return contactId && choices.some((person) => person.id === contactId) ? contactId : null;
}

/** A phone number as a tel: or sms: link takes it. */
export function dialable(phone: string): string {
  return phone.replace(/[^\d+]/g, "");
}
