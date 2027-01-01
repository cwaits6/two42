import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";

/** What the page beneath says once the member is added: a refused contact detail comes after the name. */
export function addedMessage(draft: WithoutAccountDraft, errors: WithoutAccountErrors | null): string {
  const name = `${draft.firstName.trim()} ${draft.lastName.trim()}`;
  const refused = errors ? Object.values(errors)[0] : undefined;
  return refused ? `Added ${name}. ${refused}` : `Added ${name}.`;
}

/** What the page beneath says when the add got no answer: the Directory it reloads shows whether it landed. */
export function unconfirmedMessage(draft: WithoutAccountDraft): string {
  return `Couldn't confirm that ${draft.firstName.trim()} ${draft.lastName.trim()} was added. Check the Directory before you add them again.`;
}
