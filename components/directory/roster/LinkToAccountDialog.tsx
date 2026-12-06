"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { INVITE_LIMIT, type MemberAccountResponse } from "@/app/api/groups/[groupId]/members/[profileId]/response";
import { failureMessage } from "@/lib/errorCopy";

export interface LinkAccountCandidate {
  id: string;
  name: string;
}

interface LinkToAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: string;
  member: { id: string; name: string };
  /** People with an account in this church. */
  accounts: LinkAccountCandidate[];
  /** Called with the account the request went to. */
  onSent: (account: LinkAccountCandidate) => void;
}

const MAX_RESULTS = 8;
// The statuses the route answers with a meaning of its own.
const KNOWN_FAILURES = { 400: "Choose an account in this church.", 429: INVITE_LIMIT };

/** The accounts whose name contains every word typed, or none until something is typed. */
export function matchingAccounts(accounts: LinkAccountCandidate[], query: string): LinkAccountCandidate[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return accounts.filter((a) => words.every((word) => a.name.toLowerCase().includes(word)));
}

/**
 * Asks an account holder to take over a member without an account. Nothing
 * moves here: the account holder confirms by email first.
 */
export function LinkToAccountDialog({
  open,
  onOpenChange,
  groupId,
  member,
  accounts,
  onSent,
}: LinkToAccountDialogProps) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<LinkAccountCandidate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Same-named accounts cannot be told apart by typing more, so every match
  // stays reachable through Show more.
  const [limit, setLimit] = useState(MAX_RESULTS);

  const matches = useMemo(() => matchingAccounts(accounts, query), [accounts, query]);
  const shown = matches.slice(0, limit);

  async function send() {
    if (!chosen) return;
    setSending(true);
    setError(null);
    let response: Response;
    let body: MemberAccountResponse;
    try {
      response = await fetch(`/api/groups/${groupId}/members/${member.id}/link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: chosen.id }),
      });
      body = (await response.json()) as MemberAccountResponse;
    } catch {
      setSending(false);
      setError(failureMessage("send the request", "network"));
      return;
    }
    setSending(false);
    if (!response.ok || !body.sent) {
      setError(failureMessage("send the request", response.status, KNOWN_FAILURES));
      return;
    }
    onSent(chosen);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !sending) && onOpenChange(next)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Link to account</DialogTitle>
          <DialogDescription className="text-base">
            For when {member.name} already has a two42 account. Choose their account. They get an email and
            must confirm before anything moves.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {chosen ? (
            <div className="flex min-h-13 items-center justify-between gap-3 rounded-xl border border-border px-4 py-2">
              <p className="text-base">
                <span className="block text-muted-foreground">Account</span>
                <span className="font-semibold">{chosen.name}</span>
              </p>
              <Button variant="outline" onClick={() => setChosen(null)} disabled={sending}>
                Change
              </Button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search
                  className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  placeholder="Search by name"
                  aria-label="Search accounts"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(MAX_RESULTS);
                  }}
                  className="h-13 rounded-xl pl-12 text-base"
                />
              </div>
              {query.trim() && shown.length === 0 && (
                <p className="text-base text-muted-foreground" role="status">
                  No account matches that name.
                </p>
              )}
              {shown.length > 0 && (
                <ul className="space-y-2">
                  {shown.map((account) => (
                    <li key={account.id}>
                      <Button
                        variant="outline"
                        className="h-auto min-h-13 w-full justify-start px-4 py-2 text-left text-base"
                        onClick={() => setChosen(account)}
                      >
                        {account.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {matches.length > shown.length && (
                <div className="space-y-2">
                  <p className="text-base text-muted-foreground">Keep typing to narrow the list.</p>
                  <Button variant="outline" onClick={() => setLimit((n) => n + MAX_RESULTS)}>
                    Show more
                  </Button>
                </div>
              )}
            </>
          )}

          {error && (
            <p role="alert" className="text-base text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            Cancel
          </Button>
          <Button onClick={send} disabled={!chosen || sending}>
            {sending ? "Sending…" : "Send request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
