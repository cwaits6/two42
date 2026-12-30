// Copied from components/directory/roster/LinkToAccountDialog.tsx in the web app; keep the two in step.
export interface LinkAccountCandidate {
  id: string;
  name: string;
}

export const MAX_RESULTS = 8;
// The statuses the route answers with a meaning of its own.
export const KNOWN_FAILURES = { 400: "Choose an account in this church." };

/** The accounts whose name contains every word typed, or none until something is typed. */
export function matchingAccounts(accounts: LinkAccountCandidate[], query: string): LinkAccountCandidate[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return accounts.filter((a) => words.every((word) => a.name.toLowerCase().includes(word)));
}
