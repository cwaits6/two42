// Copied from lib/giving/funds.ts in the web app; keep the two in step.
/** "Jun 20, 2027" for a stored "YYYY-MM-DD", read as the calendar date it is. */
export function formatFundDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The tag on a fund with a last day. */
export function fundThroughTag(retireOn: string | null): string | null {
  return retireOn ? `Through ${formatFundDate(retireOn)}` : null;
}

/** "Goes to Linda & Ray Park · Treasurer" */
export function fundRecipientLine(names: string, role: string | null): string {
  return `Goes to ${names}${role ? ` · ${role}` : ""}`;
}

interface FundState {
  steward_id: string | null;
  needs_review: boolean;
  is_active: boolean;
  retire_on: string | null;
}

/** Waiting on a leader: separate from retired, which a leader chose and Reopen undoes. */
export function fundPaused(fund: Pick<FundState, "steward_id" | "needs_review">): boolean {
  return !fund.steward_id || fund.needs_review;
}

