"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { failureMessage, NETWORK_ERROR } from "@/lib/errorCopy";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import type { Tables } from "@/lib/supabase/database.types";
import { logError } from "@/lib/log";

type EmailDomainRow = Tables<"org_email_domains">;

/**
 * One DNS record as Resend returns it. Rendered defensively — every field
 * is optional so a shape change on Resend's side degrades to a partial row,
 * never a crash.
 */
export interface DnsRecord {
  record?: string;
  name?: string;
  type?: string;
  value?: string;
  ttl?: string;
  priority?: number;
  status?: string;
}

export function toDnsRecords(value: unknown): DnsRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): DnsRecord[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const record = entry as Record<string, unknown>;
    return [
      {
        record: typeof record.record === "string" ? record.record : undefined,
        name: typeof record.name === "string" ? record.name : undefined,
        type: typeof record.type === "string" ? record.type : undefined,
        value: typeof record.value === "string" ? record.value : undefined,
        ttl: typeof record.ttl === "string" ? record.ttl : undefined,
        priority:
          typeof record.priority === "number" ? record.priority : undefined,
        status: typeof record.status === "string" ? record.status : undefined,
      },
    ];
  });
}

export function statusVariant(
  status: string,
): "default" | "secondary" | "destructive" {
  if (status === "verified") return "default";
  if (
    status === "pending" ||
    status === "not_started" ||
    status === "partially_verified"
  ) {
    return "secondary";
  }
  return "destructive";
}

export function statusLabel(status: string): string {
  return status.replace(/_/g, " ");
}

function formatTimestamp(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export type EmailDomainCardState =
  | "load-failed"
  | "not-enabled"
  | "claim-form"
  | "claimed";

/**
 * Which of the four mutually exclusive cards to render. A row always wins
 * (the claimed-domain card), regardless of `enabled` — a platform operator
 * turning the flag off after a claim must not hide an already-claimed
 * domain from its own admin. Absent a row, `enabled === null` means the
 * initial load itself failed (fail closed: never show the claim form
 * without confirmation the flag is actually on).
 */
export function selectEmailDomainCardState(
  row: EmailDomainRow | null,
  enabled: boolean | null,
): EmailDomainCardState {
  if (row) return "claimed";
  if (enabled === null) return "load-failed";
  if (!enabled) return "not-enabled";
  return "claim-form";
}

type DomainApiResponse = {
  error?: string;
  data?: EmailDomainRow | null;
  enabled?: boolean;
};

/**
 * Fetch + parse-JSON, shared by the load/claim/verify/remove handlers below.
 * A 2xx whose body fails to parse counts as failure unless the caller opts
 * in via allowEmptyBody (the DELETE contract carries no envelope worth
 * requiring) — a truncated or non-JSON success response must not toast
 * success over stale state.
 */
async function requestJson(
  url: string,
  init?: RequestInit,
  { allowEmptyBody = false }: { allowEmptyBody?: boolean } = {},
): Promise<{ ok: boolean; status: number; data: DomainApiResponse | null }> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  return { ok: res.ok && (allowEmptyBody || data !== null), status: res.status, data };
}

export function EmailDomainSettings() {
  const [loading, setLoading] = useState(true);
  // null = not loaded (or the load failed). Fail closed: no claim form until
  // the server has said custom domains are enabled for this org.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [row, setRow] = useState<EmailDomainRow | null>(null);
  const [domainInput, setDomainInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const load = useCallback(async () => {
    // One request for both the row and the enablement flag: the flag is a
    // platform-operator column the admin's own client cannot read, so the
    // route reads it server-side and returns it alongside the row.
    try {
      const { ok, data } = await requestJson("/api/admin/email-domain");
      if (!ok || typeof data?.enabled !== "boolean") {
        // Return early: a transient read failure must not clear an
        // already-displayed, already-claimed domain back to "unclaimed".
        logError("email-domain load: failed to load sending domain", undefined, { route: "/admin/settings/email" });
        toast.error(failureMessage("load the sending domain"));
        return;
      }
      setEnabled(data.enabled);
      setRow(data.data ?? null);
    } catch (err) {
      logError("email-domain load: request failed", err, { route: "/admin/settings/email" });
      toast.error(NETWORK_ERROR);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleClaim = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { ok, status, data } = await requestJson("/api/admin/email-domain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: domainInput }),
      });
      if (!ok) {
        toast.error(
          failureMessage("claim the domain", status, {
            400: "Enter a valid domain, like mail.example.church.",
            403: "Couldn't claim the domain. Contact support to turn on custom sending domains.",
            409: "Your church already has a sending domain, or one is still being removed. Reload the page, then try again.",
          }),
        );
        return;
      }
      toast.success(
        "Domain claimed. Publish the DNS records below, then verify.",
      );
      setDomainInput("");
      if (data?.data) {
        setRow(data.data);
      } else {
        await load();
      }
    } catch (err) {
      logError("email-domain claim: request failed", err, { route: "/admin/settings/email" });
      toast.error(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    setBusy(true);
    try {
      const { ok, status, data } = await requestJson("/api/admin/email-domain/verify", {
        method: "POST",
      });
      if (!ok) {
        toast.error(failureMessage("verify the domain", status));
        return;
      }
      const fresh = data?.data ?? null;
      if (fresh) {
        setRow(fresh);
        if (fresh.status === "verified") {
          toast.success("Domain verified.");
        } else {
          toast.info(
            `Status: ${statusLabel(fresh.status)}. Check back after DNS propagates.`,
          );
        }
      } else {
        await load();
      }
    } catch (err) {
      logError("email-domain verify: request failed", err, { route: "/admin/settings/email" });
      toast.error(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  const cleanupPending = row?.status === "cleanup_pending";

  const handleRemove = async () => {
    setBusy(true);
    try {
      const { ok, status } = await requestJson(
        "/api/admin/email-domain",
        { method: "DELETE" },
        { allowEmptyBody: true },
      );
      if (!ok) {
        toast.error(
          failureMessage("remove the domain", status, {
            502: "The email provider hasn't released the domain yet. Try again in a few minutes.",
          }),
        );
        // A failed provider-side removal leaves the row marked as still
        // cleaning up — reload so the card shows that state.
        await load();
        return;
      }
      toast.success("Domain removed.");
      setRow(null);
      setConfirmingRemove(false);
    } catch (err) {
      logError("email-domain remove: request failed", err, { route: "/admin/settings/email" });
      toast.error(NETWORK_ERROR);
      setConfirmingRemove(false);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <PageContainer size="reading">
        <PageHeader
          title="Email sending domain"
          backHref="/admin/settings"
          backLabel="Back to Church settings"
        />
        <LoadingState thing="the sending domain" />
      </PageContainer>
    );
  }

  const records = row ? toDnsRecords(row.dns_records) : [];
  const cardState = selectEmailDomainCardState(row, enabled);

  return (
    <PageContainer size="reading">
      <PageHeader
        title="Email sending domain"
        subtitle="Claim a domain, publish its DNS records, then verify it. Email sends from the platform address until the domain is verified, then switches to a noreply@ address on your domain."
        backHref="/admin/settings"
        backLabel="Back to Church settings"
      />

      {cardState === "load-failed" ? (
        <ErrorState thing="your sending domain settings" onRetry={load} />
      ) : cardState === "not-enabled" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl text-brand-primary-text">
              Custom sending domain
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-lg">
              Custom sending domains aren&apos;t available for your
              church yet. Contact support to request access.
            </p>
          </CardContent>
        </Card>
      ) : cardState === "claim-form" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl text-brand-primary-text">
              Claim domain
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleClaim} className="space-y-6">
              <RequiredLegend />
              <div className="space-y-2">
                <Label htmlFor="domain" className="text-lg" required>
                  Domain
                </Label>
                <Input
                  id="domain"
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  placeholder="mail.example.church"
                  autoComplete="off"
                  spellCheck={false}
                  className="text-lg py-6"
                  required
                />
                <p className="text-base text-muted-foreground">
                  Use a subdomain such as mail.example.church rather than the
                  bare domain, so these records do not collide with your
                  existing email setup.
                </p>
              </div>
              <Button
                type="submit"
                size="lg"
                className="w-full text-lg py-6"
                disabled={busy || domainInput.trim().length === 0}
              >
                {busy ? "Claiming…" : "Claim domain"}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : row ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-3 text-2xl text-brand-primary-text">
              <span className="break-all">{row.domain}</span>
              <Badge
                variant={statusVariant(row.status)}
                className="text-base capitalize"
              >
                {statusLabel(row.status)}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {cleanupPending ? (
              <p className="text-lg" role="status">
                This domain&apos;s removal didn&apos;t finish with the email
                provider
                {row.cleanup_failed_at
                  ? ` (last tried ${formatTimestamp(row.cleanup_failed_at)})`
                  : ""}
                . Click Remove to retry. Email keeps sending from the platform
                address in the meantime.
              </p>
            ) : (
              <dl className="grid grid-cols-1 gap-2 text-lg sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Verified</dt>
                  <dd>{formatTimestamp(row.verified_at)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Last checked</dt>
                  <dd>{formatTimestamp(row.last_checked_at)}</dd>
                </div>
              </dl>
            )}

            {!cleanupPending && (
              <section className="space-y-3">
                <h2 className="text-xl font-semibold">DNS records to publish</h2>
                {records.length === 0 ? (
                  <p className="text-lg text-muted-foreground">
                    No records returned yet. Try Verify to refresh.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {records.map((r, i) => (
                      <li
                        key={`${r.record ?? "record"}-${r.name ?? i}`}
                        className="rounded-md border border-border p-4 text-base"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">
                            {r.record ?? "Record"}
                          </span>
                          {r.type && <Badge variant="outline">{r.type}</Badge>}
                          {r.status && (
                            <Badge
                              variant={statusVariant(r.status)}
                              className="capitalize"
                            >
                              {statusLabel(r.status)}
                            </Badge>
                          )}
                        </div>
                        <dl className="mt-2 grid grid-cols-1 gap-1">
                          <div>
                            <dt className="text-muted-foreground">Name</dt>
                            <dd className="break-all font-mono">
                              {r.name ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Value</dt>
                            <dd className="break-all font-mono">
                              {r.value ?? "—"}
                            </dd>
                          </div>
                          {r.priority !== undefined && (
                            <div>
                              <dt className="text-muted-foreground">Priority</dt>
                              <dd className="font-mono">{r.priority}</dd>
                            </div>
                          )}
                          {r.ttl && (
                            <div>
                              <dt className="text-muted-foreground">TTL</dt>
                              <dd className="font-mono">{r.ttl}</dd>
                            </div>
                          )}
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <div className="flex flex-col gap-3 sm:flex-row">
              {!cleanupPending && (
                <Button
                  type="button"
                  size="lg"
                  className="flex-1 text-lg py-6"
                  onClick={handleVerify}
                  disabled={busy}
                >
                  {busy ? "Working…" : "Verify"}
                </Button>
              )}
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="flex-1 text-lg py-6"
                onClick={() => setConfirmingRemove(true)}
                disabled={busy}
              >
                {busy ? "Working…" : cleanupPending ? "Retry removal" : "Remove"}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <ConfirmDialog
        open={confirmingRemove}
        onOpenChange={setConfirmingRemove}
        title={cleanupPending ? `Retry removing ${row?.domain ?? ""}?` : `Remove ${row?.domain ?? ""}?`}
        description={
          cleanupPending
            ? "The email provider hasn't released it yet. This tries again."
            : "Email sends from the platform address again. You can claim a new domain afterward."
        }
        confirmLabel={cleanupPending ? "Retry removal" : "Remove domain"}
        pendingLabel="Removing…"
        onConfirm={handleRemove}
      />
    </PageContainer>
  );
}
