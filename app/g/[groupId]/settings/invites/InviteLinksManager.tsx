"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Link2, Plus, QrCode, ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import type { RevokeInviteResponse } from "@/app/api/group-invites/[inviteId]/revoke/response";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { siteConfig } from "@/lib/config";
import {
  ASK_FIRST_HELP,
  ASK_FIRST_LABEL,
  ASK_FIRST_TAG,
  DEFAULT_EXPIRY_PRESET,
  DEFAULT_USE_PRESET,
  EXPIRY_PRESETS,
  expiresAtFromPreset,
  expiryLabel,
  INVITE_STATUS_LABELS,
  inviteStatus,
  inviteUrl,
  maxUsesFromPreset,
  parseExpiryPreset,
  parseUsePreset,
  QR_ASK_FIRST_TEXT,
  QR_OPEN_TEXT,
  USE_PRESETS,
  usesLabel,
  type ExpiryPreset,
  type UsePreset,
} from "@/lib/groups/invites";
import { fillPeople, hiddenById } from "@/lib/people/hiddenPeople";
import { fetchHiddenPeople } from "@/lib/people/hiddenPeopleClient";
import { displayName } from "@/lib/names";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import type { GroupInvite } from "@/lib/types";
import { logError } from "@/lib/log";

const EMPTY_TEXT = "No invite links yet. Add one and share it by text or email.";

// The longest delay setTimeout honors; a longer one fires at once.
const MAX_TIMER_MS = 2 ** 31 - 1;

function timerDelayUntil(iso: string): number {
  return Math.min(Math.max(new Date(iso).getTime() - Date.now(), 0), MAX_TIMER_MS);
}

interface InviteLinksManagerProps {
  groupId: string;
  groupName: string;
  timeZone: string;
}

// The one address for a link: what the card shows, what Copy link copies and
// what the QR code holds.
function linkFor(invite: GroupInvite): string {
  return inviteUrl(siteConfig.url, invite.token);
}

function AskFirstTag() {
  return (
    <Badge variant="secondary">
      <ShieldCheck aria-hidden="true" />
      {ASK_FIRST_TAG}
    </Badge>
  );
}

type Creator = { id: string; first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null };

export function InviteLinksManager({ groupId, groupName, timeZone }: InviteLinksManagerProps) {
  const supabase = useMemo(() => createClient(), []);
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [useCounts, setUseCounts] = useState<Record<string, number>>({});
  const [creators, setCreators] = useState<Record<string, Creator>>({});
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [expiry, setExpiry] = useState<ExpiryPreset>(DEFAULT_EXPIRY_PRESET);
  const [uses, setUses] = useState<UsePreset>(DEFAULT_USE_PRESET);
  const [askFirst, setAskFirst] = useState(false);
  // Per link: a save finishing on one link must not free another's switch
  // while that link's own save is still in flight.
  const [savingAskFirst, setSavingAskFirst] = useState<ReadonlySet<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<GroupInvite | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [qrId, setQrId] = useState<string | null>(null);
  const [expiryTick, setExpiryTick] = useState(0);
  const copyButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  // Loads can overlap (create, create, revoke); only the newest may write state.
  const loadSeq = useRef(0);
  const loadSettled = useRef(0);

  // Only the first load shows the placeholder: a refresh after create or
  // revoke keeps the list mounted, so focus can land on the new link's button.
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const [inviteRows, useRows] = await Promise.all([
      supabase
        .from("group_invites")
        .select("*")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false }),
      fetchAll((from, to) =>
        supabase
          .from("group_invite_uses")
          .select("invite_id")
          .eq("group_id", groupId)
          .order("id")
          .range(from, to),
      ),
    ]);
    if (seq !== loadSeq.current) return;
    if (inviteRows.error || useRows.error) {
      logError("Failed to load invite links", inviteRows.error ?? useRows.error, { route: "/g/[groupId]/settings/invites" });
      loadSettled.current = seq;
      setLoadFailed(true);
      setLoading(false);
      return;
    }
    const rows: GroupInvite[] = inviteRows.data ?? [];
    const counts: Record<string, number> = {};
    for (const row of useRows.data ?? []) {
      counts[row.invite_id] = (counts[row.invite_id] ?? 0) + 1;
    }
    const creatorIds = [...new Set(rows.map((r) => r.created_by).filter((id): id is string => id !== null))];
    let creatorRows: Creator[] = [];
    if (creatorIds.length > 0) {
      // A creator outside the leader's groups reads as no row and falls back
      // to "a leader"; the name is a courtesy, not a gate.
      const [{ data }, hidden] = await Promise.all([
        supabase.from("profiles").select("id, first_name, last_name, preferred_name, suffix").in("id", creatorIds),
        fetchHiddenPeople(),
      ]);
      creatorRows = fillPeople((data ?? []) as Creator[], creatorIds, hiddenById(hidden.data ?? []));
    }
    if (seq !== loadSeq.current) return;
    loadSettled.current = seq;
    setInvites(rows);
    setUseCounts(counts);
    setCreators(Object.fromEntries(creatorRows.map((c) => [c.id, c])));
    setLoadFailed(false);
    setLoading(false);
  }, [supabase, groupId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!focusId) return;
    copyButtons.current[focusId]?.focus();
    setFocusId(null);
  }, [focusId, invites]);

  async function copyLink(invite: GroupInvite) {
    try {
      await navigator.clipboard.writeText(linkFor(invite));
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy the link. Select it and copy it by hand.");
    }
  }

  async function createLink() {
    setCreating(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setCreating(false);
      toast.error("Sign in again to add a link.");
      return;
    }
    const now = new Date();
    const { data, error } = await supabase
      .from("group_invites")
      .insert({
        group_id: groupId,
        created_by: user.id,
        expires_at: expiresAtFromPreset(expiry, now),
        max_uses: maxUsesFromPreset(uses),
        requires_approval: askFirst,
      })
      .select("*")
      .single();
    setCreating(false);
    if (error || !data) {
      toast.error("Couldn't add the link. Try again.");
      return;
    }
    const created: GroupInvite = data;
    setInvites((prev) => [created, ...prev]);
    setCreateOpen(false);
    setExpiry(DEFAULT_EXPIRY_PRESET);
    setUses(DEFAULT_USE_PRESET);
    setAskFirst(false);
    toast.success("Link added.");
    setFocusId(created.id);
    load();
  }

  async function changeAskFirst(invite: GroupInvite, next: boolean) {
    setSavingAskFirst((prev) => new Set(prev).add(invite.id));
    // A link revoked meanwhile, or a caller without the permission, updates no
    // row and reports no error, so only a returned row means it was saved.
    const { data, error } = await supabase
      .from("group_invites")
      .update({ requires_approval: next })
      .eq("id", invite.id)
      .eq("group_id", groupId)
      .is("revoked_at", null)
      .select("id");
    setSavingAskFirst((prev) => {
      const rest = new Set(prev);
      rest.delete(invite.id);
      return rest;
    });
    if (error || !data || data.length === 0) {
      if (error) logError("Failed to change invite approval", error, { route: "/g/[groupId]/settings/invites", ids: { invite: invite.id } });
      toast.error("Couldn't change the link. Try again.");
      load();
      return;
    }
    setInvites((prev) => prev.map((i) => (i.id === invite.id ? { ...i, requires_approval: next } : i)));
    // A refresh still in flight read the row before this save and would undo it.
    if (loadSettled.current !== loadSeq.current) load();
    toast.success("Link updated.");
  }

  async function revokeLink() {
    if (!revoking) return;
    let revokedAt: string;
    try {
      const res = await fetch(`/api/group-invites/${revoking.id}/revoke`, { method: "POST" });
      if (!res.ok) throw new Error("revoke refused");
      ({ revoked_at: revokedAt } = (await res.json()) as RevokeInviteResponse);
    } catch {
      // A 500 can come after the revoke itself was saved, so the list is
      // reloaded; the dialog stays open for a retry, which finishes the rest.
      toast.error("Couldn't revoke the link. Try again.");
      load();
      return;
    }
    setInvites((prev) => prev.map((i) => (i.id === revoking.id ? { ...i, revoked_at: revokedAt } : i)));
    setRevoking(null);
    toast.success("Link revoked.");
    load();
  }

  const now = new Date();
  const withStatus = invites.map((invite) => ({
    invite,
    status: inviteStatus(invite, useCounts[invite.id] ?? 0, now),
  }));
  const active = withStatus.filter((i) => i.status === "active");
  const past = withStatus.filter((i) => i.status !== "active");
  // Looked up in the active list, so a link that is revoked, expires or is
  // used up while its code is showing takes the code down with it.
  const qrInvite = active.find((i) => i.invite.id === qrId)?.invite ?? null;

  // Nothing else re-renders at the moment a link expires, so the open code
  // re-arms a render for it. Re-armed per tick because a timer cannot wait
  // longer than MAX_TIMER_MS.
  const qrExpiresAt = qrInvite?.expires_at ?? null;
  useEffect(() => {
    if (qrExpiresAt === null) return;
    const timer = setTimeout(() => setExpiryTick((t) => t + 1), timerDelayUntil(qrExpiresAt));
    return () => clearTimeout(timer);
  }, [qrExpiresAt, expiryTick]);

  function meta(invite: GroupInvite): string {
    const creator = invite.created_by ? creators[invite.created_by] : undefined;
    return [
      expiryLabel(invite.expires_at, timeZone),
      usesLabel(useCounts[invite.id] ?? 0, invite.max_uses),
      `Created by ${creator ? displayName(creator) : "a leader"}`,
    ].join(" · ");
  }

  return (
    <PageContainer>
      <PageHeader
        title="Invite links"
        subtitle={groupName}
        actions={
          <Button
            size="lg"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="mr-2 h-5 w-5" />
            Add link
          </Button>
        }
      />

      {loading ? (
        <LoadingState thing="invite links" />
      ) : loadFailed ? (
        <ErrorState thing="the invite links" onRetry={load} />
      ) : invites.length === 0 ? (
        <EmptyState icon={Link2} message={EMPTY_TEXT} />
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="mb-4 text-xl font-bold text-foreground">Active links</h2>
            {active.length === 0 ? (
              <p className="text-base text-muted-foreground">No active links.</p>
            ) : (
              <ul className="space-y-3">
                {active.map(({ invite }) => (
                  <li key={invite.id}>
                    <Card>
                      <CardContent className="space-y-4">
                        {invite.requires_approval ? <AskFirstTag /> : null}
                        <p className="break-all font-mono text-base text-foreground">
                          {linkFor(invite)}
                        </p>
                        <p className="text-base text-muted-foreground">{meta(invite)}</p>
                        <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
                          <div className="min-w-0">
                            <Label htmlFor={`ask-first-${invite.id}`} className="text-base font-semibold text-foreground">
                              {ASK_FIRST_LABEL}
                            </Label>
                            <p className="mt-1 text-base text-muted-foreground">{ASK_FIRST_HELP}</p>
                          </div>
                          <Switch
                            id={`ask-first-${invite.id}`}
                            className="shrink-0"
                            checked={invite.requires_approval}
                            disabled={savingAskFirst.has(invite.id)}
                            onCheckedChange={(next) => changeAskFirst(invite, next)}
                          />
                        </div>
                        <div className="flex flex-wrap gap-3">
                          <Button
                            size="lg"
                            ref={(el) => {
                              copyButtons.current[invite.id] = el;
                            }}
                            onClick={() => copyLink(invite)}
                          >
                            <Copy className="mr-2 h-5 w-5" />
                            Copy link
                          </Button>
                          <Button
                            size="lg"
                            variant="outline"
                            aria-label={`Show QR code for the ${groupName} invite link`}
                            onClick={() => setQrId(invite.id)}
                          >
                            <QrCode className="mr-2 h-5 w-5" />
                            Show QR code
                          </Button>
                          <Button size="lg" variant="outline" onClick={() => setRevoking(invite)}>
                            Revoke link
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {past.length > 0 ? (
            <section>
              <h2 className="mb-4 text-xl font-bold text-foreground">Past links</h2>
              <ul className="space-y-3">
                {past.map(({ invite, status }) => (
                  <li key={invite.id}>
                    <Card>
                      <CardContent className="space-y-2">
                        <p className="text-base font-semibold text-foreground">
                          {INVITE_STATUS_LABELS[status]}
                        </p>
                        {invite.requires_approval ? <AskFirstTag /> : null}
                        <p className="break-all font-mono text-base text-muted-foreground">
                          {linkFor(invite)}
                        </p>
                        <p className="text-base text-muted-foreground">{meta(invite)}</p>
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add invite link</DialogTitle>
            <DialogDescription className="text-base">
              Anyone with the link can join {groupName}. You can revoke it at any time.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="space-y-2">
              <Label htmlFor="invite-expiry" className="text-base">
                Expires
              </Label>
              <Select
                items={EXPIRY_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                value={expiry}
                onValueChange={(v) => setExpiry(parseExpiryPreset(v))}
              >
                <SelectTrigger id="invite-expiry" className="h-12 w-full text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY_PRESETS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-uses" className="text-base">
                Uses
              </Label>
              <Select
                items={USE_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                value={uses}
                onValueChange={(v) => setUses(parseUsePreset(v))}
              >
                <SelectTrigger id="invite-uses" className="h-12 w-full text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {USE_PRESETS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <Label htmlFor="invite-ask-first" className="text-base">
                  {ASK_FIRST_LABEL}
                </Label>
                <p className="mt-1 text-base text-muted-foreground">{ASK_FIRST_HELP}</p>
              </div>
              <Switch
                id="invite-ask-first"
                className="shrink-0"
                checked={askFirst}
                onCheckedChange={setAskFirst}
              />
            </div>
          </div>

          <DialogFooter>
            <Button size="lg" variant="outline" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button
              size="lg"
              onClick={createLink}
              disabled={creating}
            >
              {creating ? "Adding…" : "Add link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={qrInvite !== null} onOpenChange={(open) => !open && setQrId(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl lg:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold">{groupName}</DialogTitle>
            <DialogDescription className="text-base">
              {qrInvite?.requires_approval ? QR_ASK_FIRST_TEXT : QR_OPEN_TEXT}
            </DialogDescription>
            {qrInvite?.requires_approval ? <AskFirstTag /> : null}
          </DialogHeader>
          {qrInvite ? (
            <>
              {/* Literal black on white, not theme colors: a dark theme must not invert the code. */}
              <QRCodeSVG
                value={linkFor(qrInvite)}
                level="M"
                marginSize={4}
                size={320}
                fgColor="#000000"
                bgColor="#FFFFFF"
                role="img"
                aria-label={`QR code for the ${groupName} invite link`}
                className="mx-auto h-auto w-full rounded-lg"
                style={{ maxWidth: "min(100%, max(12rem, calc(100dvh - 18rem)))" }}
              />
              <p className="break-all text-center font-mono text-base text-foreground">{linkFor(qrInvite)}</p>
            </>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button size="lg" variant="outline" />}>Close</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this link?"
        description="Anyone who has it can no longer use it. Account setup links people got from it and haven't used yet stop working too."
        confirmLabel="Revoke link"
        pendingLabel="Revoking…"
        onConfirm={revokeLink}
      />
    </PageContainer>
  );
}
