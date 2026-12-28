import type { ServingWriteResult } from "@/data/servingBackend";

/**
 * What a team form or the add page leaves for the page it closes back to,
 * taken once by that page when it is focused again.
 */
function handoff() {
  let held: ServingWriteResult | null = null;
  return {
    leave(result: ServingWriteResult) {
      held = result;
    },
    take(): ServingWriteResult | null {
      const result = held;
      held = null;
      return result;
    },
  };
}

/** Left for a team's own page by its forms and Add person. One with no words only has the page read again. */
export const teamPageNotice = handoff();
/** Left for the Serving list by a team's own page that closed with a cancelled request. */
export const servingListNotice = handoff();
/** Left for the Teams page by Add team, Edit team and Team settings. */
export const teamsPageNotice = handoff();
