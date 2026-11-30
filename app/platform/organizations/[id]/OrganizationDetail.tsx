"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Globe, Mail, Pause, Play, RefreshCw } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label, RequiredLegend } from "@/components/ui/label";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { useFieldFocus } from "@/app/(auth)/_components/useFieldFocus";
import { ErrorState } from "@/components/states/ErrorState";
import {
  ACCENT_CONTRAST_MIN,
  ACCENT_CONTRAST_REFERENCE,
  contrastRatio,
  HEX,
} from "@/lib/contrast";
import type { Database } from "@/lib/supabase/database.types";
import { NETWORK_ERROR, operatorMessage } from "@/lib/errorCopy";
import { logError } from "@/lib/log";

type OrgStatus = Database["public"]["Enums"]["org_status"];

export interface OrgDetail {
  id: string;
  name: string;
  status: OrgStatus;
  // Platform-operator gate on custom sending domains.
  customEmailDomainEnabled: boolean;
  branding: {
    display_name: string;
    accent: string;
    reply_to: string;
  };
}

export interface OwnerRequest {
  name: string;
  email: string;
  inviteOutstanding: boolean;
  inviteUsed: boolean;
  tokenExpiresAt: string | null;
}

export interface EmailCapInfo {
  // The effective cap: the org_email_limits override, or the platform
  // default when no override row exists.
  dailyCap: number;
  hasOverride: boolean;
  usedToday: number;
}

export interface EmailDomainRowInfo {
  domain: string;
  status: string;
  // When the most recent provider-side removal attempt failed; only
  // meaningful while status is cleanup_pending.
  cleanupFailedAt: string | null;
}

// loaded: false = the server read failed; the card renders its unavailable
// state. row: null = the org has not claimed a domain.
export type EmailDomainInfo =
  | { loaded: false }
  | { loaded: true; row: EmailDomainRowInfo | null };

interface OrganizationDetailProps {
  org: OrgDetail;
  owner: OwnerRequest | null;
  // null = the server read failed; the card renders its unavailable state.
  emailCap: EmailCapInfo | null;
  emailDomain: EmailDomainInfo;
}

function patchSuccessMessage(kind: "branding" | "status" | "customDomain"): string {
  if (kind === "branding") return "Branding saved.";
  if (kind === "status") return "Status saved.";
  return "Custom email domain setting saved.";
}

function domainStatusVariant(status: string): "secondary" | "destructive" | "outline" {
  if (status === "verified") return "secondary";
  if (status === "cleanup_pending") return "destructive";
  return "outline";
}

// Explicit locale and time zone — a bare toLocaleString() renders in the
// server's zone during SSR and the browser's on hydration.
export function formatUtcTimestamp(value: string): string {
  return new Date(value).toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

export function OrganizationDetail({
  org,
  owner,
  emailCap,
  emailDomain,
}: OrganizationDetailProps) {
  const router = useRouter();
  const focusField = useFieldFocus();
  const [branding, setBranding] = useState(org.branding);
  const [brandingError, setBrandingError] = useState<string | null>(null);
  // Null until the operator types, so the field follows the limit as read:
  // a read that fails and then succeeds on retry fills it.
  const [capDraft, setCapDraft] = useState<string | null>(null);
  const capInput = capDraft ?? (emailCap ? String(emailCap.dailyCap) : "");
  const [capError, setCapError] = useState<string | undefined>();
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [busy, setBusy] = useState<
    "branding" | "invite" | "status" | "emailCap" | "customDomain" | "domainCleanup" | null
  >(null);

  // Display-only readout; the API's validateAccent() is the enforced guard.
  const accentValid = HEX.test(branding.accent);
  const accentRatio = accentValid
    ? contrastRatio(branding.accent, ACCENT_CONTRAST_REFERENCE)
    : null;

  // Resolves true once the change is saved.
  async function patchOrg(
    body: Record<string, unknown>,
    kind: "branding" | "status" | "customDomain"
  ): Promise<boolean> {
    setBusy(kind);
    if (kind === "branding") setBrandingError(null);
    try {
      const res = await fetch(`/api/platform/organizations/${org.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        const message = operatorMessage(res.status, data, "Couldn't save the change. Try again.");
        if (kind === "branding") setBrandingError(message);
        toast.error(message);
        return false;
      }
      toast.success(patchSuccessMessage(kind));
      router.refresh();
      return true;
    } catch (err) {
      logError("Platform organization save request failed", err, { route: "/platform/organizations/[id]" });
      toast.error(NETWORK_ERROR);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function handleSendInvite() {
    if (!owner) return;
    setBusy("invite");
    try {
      const res = await fetch(`/api/platform/organizations/${org.id}/invite-owner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerEmail: owner.email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(operatorMessage(res.status, data, "Couldn't send the invite. Try again."));
        return;
      }
      toast.success(`Invite sent to ${owner.email}.`);
      router.refresh();
    } catch (err) {
      logError("Platform founding-admin invite request failed", err, { route: "/platform/organizations/[id]" });
      toast.error(NETWORK_ERROR);
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveEmailCap() {
    // Display-side validation only; the API mirrors the DB CHECK and is the
    // enforced guard.
    const parsed = Number(capInput);
    if (capInput.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
      setCapError("Enter a whole number of emails per day (0 or more).");
      focusField("email-daily-cap");
      return;
    }
    setBusy("emailCap");
    setCapError(undefined);
    try {
      const res = await fetch(`/api/platform/organizations/${org.id}/email-cap`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ daily_cap: parsed }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        const message = operatorMessage(res.status, data, "Couldn't save the limit. Try again.");
        setCapError(message);
        toast.error(message);
        return;
      }
      toast.success("Daily email limit saved.");
      router.refresh();
    } catch (err) {
      logError("Platform email cap save request failed", err, { route: "/platform/organizations/[id]" });
      toast.error(NETWORK_ERROR);
    } finally {
      setBusy(null);
    }
  }

  async function handleRetryDomainCleanup() {
    setBusy("domainCleanup");
    try {
      const res = await fetch(
        `/api/platform/organizations/${org.id}/email-domain-cleanup`,
        { method: "POST" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(operatorMessage(res.status, data, "The cleanup didn't finish. Try again later."));
        // The failed attempt is recorded server-side; refresh so the card
        // shows it.
        router.refresh();
        return;
      }
      toast.success("Domain cleanup finished.");
      router.refresh();
    } catch (err) {
      logError("Platform email domain cleanup request failed", err, { route: "/platform/organizations/[id]" });
      toast.error(NETWORK_ERROR);
    } finally {
      setBusy(null);
    }
  }


  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Branding</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="branding-display-name">Display name</Label>
            <Input
              id="branding-display-name"
              value={branding.display_name}
              onChange={(e) => setBranding({ ...branding, display_name: e.target.value })}
              placeholder={org.name}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="branding-accent">Accent color</Label>
            <Input
              id="branding-accent"
              value={branding.accent}
              onChange={(e) => setBranding({ ...branding, accent: e.target.value })}
              placeholder="#B85C38"
            />
            {branding.accent !== "" && (
              <p className="text-sm text-muted-foreground">
                {accentRatio !== null ? (
                  <>
                    {accentRatio >= ACCENT_CONTRAST_MIN ? "Passes" : "Fails"} at{" "}
                    {accentRatio.toFixed(2)}:1 against white text ({ACCENT_CONTRAST_MIN}:1
                    required).
                  </>
                ) : (
                  <>Enter a 6-digit hex color such as #B85C38.</>
                )}
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              Leave empty to use the platform default.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="branding-reply-to">Reply-to email</Label>
            <Input
              id="branding-reply-to"
              type="email"
              value={branding.reply_to}
              onChange={(e) => setBranding({ ...branding, reply_to: e.target.value })}
              placeholder="office@example.org"
            />
          </div>
          {brandingError && (
            <p className="text-base font-medium text-destructive" role="alert">
              {brandingError}
            </p>
          )}
          <Button
            size="lg"
            className="text-lg"
            disabled={busy === "branding"}
            onClick={() => {
              // page.tsx defaults an absent display_name to "", and the PATCH
              // handler rejects an empty display_name with a 400. Sending the
              // whole object would therefore make accent and reply_to
              // unsavable for any org that has no display name yet. The
              // handler keys off presence, so omit it when it is blank.
              const { display_name, ...rest } = branding;
              const payload =
                display_name.trim() === "" ? rest : { display_name, ...rest };
              void patchOrg({ branding: payload }, "branding");
            }}
          >
            {busy === "branding" ? "Saving…" : "Save branding"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>First admin</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {owner ? (
            <>
              <div>
                <p className="text-xl font-semibold break-all">{owner.email}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {owner.inviteOutstanding ? (
                    <>
                      An invite link is outstanding
                      {/* Explicit locale and time zone — a bare
                          toLocaleDateString() renders in the server's zone
                          during SSR and the browser's on hydration. */}
                      {owner.tokenExpiresAt
                        ? ` (expires ${new Date(owner.tokenExpiresAt).toLocaleDateString("en-US", {
                            month: "long",
                            day: "numeric",
                            year: "numeric",
                            timeZone: "UTC",
                          })})`
                        : ""}
                      . Sending again invalidates the previous link.
                    </>
                  ) : owner.inviteUsed ? (
                    <>The invite link was used.</>
                  ) : (
                    <>The invite hasn&apos;t been sent.</>
                  )}
                </p>
              </div>
              <Button
                size="lg"
                className="text-lg"
                disabled={busy === "invite"}
                onClick={() => void handleSendInvite()}
              >
                <Mail className="mr-1 h-5 w-5" />
                {busy === "invite"
                  ? "Sending…"
                  : owner.inviteOutstanding
                    ? "Resend invite"
                    : "Send invite"}
              </Button>
            </>
          ) : (
            <p className="text-base text-muted-foreground">
              This organization has no first admin on record.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Daily email limit</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {emailCap ? (
            <>
              <p className="text-base">
                Sent today: <span className="font-semibold">{emailCap.usedToday}</span> of{" "}
                <span className="font-semibold">{emailCap.dailyCap}</span>
                {emailCap.hasOverride ? "" : " (platform default)"}
              </p>
              <p className="text-sm text-muted-foreground">
                The most emails this organization can send in a day. Invites a
                church admin or a household member sends, approval emails, and
                the confirmation sent when someone signs up to serve are not
                counted. Set 0 to stop the counted emails.
              </p>
              <RequiredLegend />
              <div className="space-y-2">
                <Label htmlFor="email-daily-cap" required>Emails per day</Label>
                <Input
                  id="email-daily-cap"
                  aria-required="true"
                  type="number"
                  min={0}
                  value={capInput}
                  onChange={(e) => {
                    setCapDraft(e.target.value);
                    setCapError(undefined);
                  }}
                  {...invalidFieldProps("email-daily-cap", capError)}
                />
                <FieldError fieldId="email-daily-cap" message={capError} />
              </div>
              <Button
                size="lg"
                className="text-lg"
                disabled={busy === "emailCap"}
                onClick={() => void handleSaveEmailCap()}
              >
                {busy === "emailCap" ? "Saving…" : "Save limit"}
              </Button>
            </>
          ) : (
            <ErrorState thing="the daily email limit" className="py-6" />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Custom email domain</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <span className="text-base">Custom sending domains:</span>
            <Badge variant={org.customEmailDomainEnabled ? "secondary" : "outline"}>
              {org.customEmailDomainEnabled ? "Enabled" : "Not enabled"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            When enabled, this organization&apos;s admins can claim a sending
            domain through Resend. Each claimed domain uses one of the
            platform&apos;s Resend domain slots, so leave this off unless the
            organization has asked for it.
          </p>
          {emailDomain.loaded ? (
            emailDomain.row ? (
              <p className="text-base">
                Claimed domain:{" "}
                <span className="font-semibold break-all">{emailDomain.row.domain}</span>{" "}
                <Badge
                  variant={domainStatusVariant(emailDomain.row.status)}
                  className="capitalize"
                >
                  {emailDomain.row.status.replace(/_/g, " ")}
                </Badge>
              </p>
            ) : (
              <p className="text-base text-muted-foreground">No domain claimed.</p>
            )
          ) : (
            <ErrorState thing="the sending domain" className="py-6" />
          )}
          {org.customEmailDomainEnabled ? (
            <Button
              size="lg"
              variant="outline"
              className="text-lg"
              disabled={busy === "customDomain"}
              onClick={() =>
                void patchOrg({ custom_email_domain_enabled: false }, "customDomain")
              }
            >
              <Globe className="mr-1 h-5 w-5" />
              {busy === "customDomain" ? "Saving…" : "Disable custom domains"}
            </Button>
          ) : (
            <Button
              size="lg"
              className="text-lg"
              disabled={busy === "customDomain"}
              onClick={() =>
                void patchOrg({ custom_email_domain_enabled: true }, "customDomain")
              }
            >
              <Globe className="mr-1 h-5 w-5" />
              {busy === "customDomain" ? "Saving…" : "Enable custom domains"}
            </Button>
          )}
        </CardContent>
      </Card>

      {emailDomain.loaded && emailDomain.row?.status === "cleanup_pending" && (
        <Card>
          <CardHeader>
            <CardTitle>Domain cleanup</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-base">
              Removing{" "}
              <span className="font-semibold break-all">{emailDomain.row.domain}</span>{" "}
              from the email provider did not finish
              {emailDomain.row.cleanupFailedAt
                ? ` (last tried ${formatUtcTimestamp(emailDomain.row.cleanupFailedAt)})`
                : ""}
              . The domain still uses one of the platform&apos;s Resend slots
              until the cleanup succeeds.
            </p>
            <Button
              size="lg"
              className="text-lg"
              disabled={busy === "domainCleanup"}
              onClick={() => void handleRetryDomainCleanup()}
            >
              <RefreshCw className="mr-1 h-5 w-5" />
              {busy === "domainCleanup" ? "Retrying…" : "Retry cleanup"}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Status</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <span className="text-base">Current status:</span>
            <Badge variant={org.status === "active" ? "secondary" : "destructive"}>
              {org.status === "active" ? "Active" : "Suspended"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Suspending stops reminder emails for this organization. Members can
            still sign in.
          </p>
          {org.status === "active" ? (
            <Button
              size="lg"
              variant="destructive"
              className="text-lg"
              disabled={busy === "status"}
              onClick={() => setConfirmSuspend(true)}
            >
              <Pause className="mr-1 h-5 w-5" />
              Suspend organization
            </Button>
          ) : (
            <Button
              size="lg"
              className="text-lg"
              disabled={busy === "status"}
              onClick={() => void patchOrg({ status: "active" }, "status")}
            >
              <Play className="mr-1 h-5 w-5" />
              {busy === "status" ? "Saving…" : "Reactivate organization"}
            </Button>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmSuspend}
        onOpenChange={setConfirmSuspend}
        title={`Suspend ${org.name}?`}
        description="Reminder emails stop for this organization. Members can still sign in."
        confirmLabel="Suspend organization"
        pendingLabel="Suspending…"
        onConfirm={async () => {
          if (await patchOrg({ status: "suspended" }, "status")) setConfirmSuspend(false);
        }}
      />
    </div>
  );
}
