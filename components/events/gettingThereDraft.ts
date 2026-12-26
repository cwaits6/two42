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

const filled = (text: string) => text.trim() || null;

/**
 * The form's values as columns. Without the choices the contact can't be told
 * from one who is no longer a host, so it stays as `kept`.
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
    contact_profile_id: choices ? chosenContact(draft.contactId, choices) : kept,
  };
}
