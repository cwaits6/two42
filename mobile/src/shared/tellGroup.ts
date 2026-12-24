// Copied from lib/events/tellGroup.ts in the web app; keep the two in step.
// The "Tell the group" switch on Add event: what it says, where it starts, and
// what it shows. The phone app keeps a checked copy, so this file must stay
// free of imports.

export const TELL_GROUP_LABEL = "Tell the group";
export const TELL_GROUP_OFF_HELP = "Nobody is told about this event.";
export const TELL_GROUP_STARTED_HELP = "This event has already started, so nobody is told.";

export const tellGroupOnHelp = (groupName: string) =>
  `Members of ${groupName} get one notification or email about this event.`;

/**
 * Where the switch starts: on for a one-time event and for one that repeats
 * less often than weekly, off for one that repeats weekly or more often.
 */
export function tellGroupStartsOn(form: { repeats: boolean; frequency: string | null; interval?: number | null }): boolean {
  if (!form.repeats || !form.frequency) return true;
  const every = Math.max(1, form.interval ?? 1);
  if (form.frequency === "daily") return every > 7;
  if (form.frequency === "weekly") return every > 1;
  return true;
}

/**
 * What the switch shows. `choice` is the person's own, null until they touch
 * the switch; until then it follows the starting value. A start that has passed
 * shows off and can't be used, and keeps the choice for when the start moves.
 */
export function tellGroupShown(form: { choice: boolean | null; startsOn: boolean; startPassed: boolean }): {
  on: boolean;
  disabled: boolean;
} {
  if (form.startPassed) return { on: false, disabled: true };
  return { on: form.choice ?? form.startsOn, disabled: false };
}

export function tellGroupHelp(shown: { on: boolean; disabled: boolean }, groupName: string): string {
  if (shown.disabled) return TELL_GROUP_STARTED_HELP;
  return shown.on ? tellGroupOnHelp(groupName) : TELL_GROUP_OFF_HELP;
}
