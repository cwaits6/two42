import { chosenContact, type ContactPerson, type GettingThereValues } from "@/lib/events/gettingThere";

/** The four fields as a form holds them. */
export interface GettingThereDraft {
  parking: string;
  entrance: string;
  accessibility: string;
  contactId: string | null;
}

export const NO_GETTING_THERE_DRAFT: GettingThereDraft = { parking: "", entrance: "", accessibility: "", contactId: null };

export function draftOf(values: GettingThereValues): GettingThereDraft {
  return {
    parking: values.parking ?? "",
    entrance: values.entrance ?? "",
    accessibility: values.accessibility ?? "",
    contactId: values.contact_profile_id,
  };
}

/**
 * The draft after a new read of the stored values: a field still as the last read left it takes the new
 * value, and one the host changed stays, so a save never writes an untouched field over someone else's change.
 * A contact the host chose stays even once a read has stored the same person.
 */
export function draftAfterRead(
  draft: GettingThereDraft,
  was: GettingThereValues | null,
  now: GettingThereValues,
  contactChosen = false,
): GettingThereDraft {
  const before = was ? draftOf(was) : NO_GETTING_THERE_DRAFT;
  const after = draftOf(now);
  const held = <K extends keyof GettingThereDraft>(key: K) => (draft[key] === before[key] ? after[key] : draft[key]);
  return {
    parking: held("parking"),
    entrance: held("entrance"),
    accessibility: held("accessibility"),
    contactId: contactChosen ? draft.contactId : held("contactId"),
  };
}

const filled = (text: string) => text.trim() || null;

/**
 * The form's values as columns. An untouched contact stays as `kept`, so choices read apart from it
 * never clear it; without the choices a changed one can't be checked, so it stays as `kept` too.
 */
export function valuesOf(
  draft: GettingThereDraft,
  choices: readonly ContactPerson[] | null,
  kept: string | null,
): GettingThereValues {
  return {
    parking: filled(draft.parking),
    entrance: filled(draft.entrance),
    accessibility: filled(draft.accessibility),
    contact_profile_id: choices && draft.contactId !== kept ? chosenContact(draft.contactId, choices) : kept,
  };
}
