"use client";

import { useMemo, useState } from "react";
import { HandHeart, Search, SearchX, X } from "lucide-react";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { groupPath } from "@/lib/groups/active";
import { prayerAuthorLabel } from "@/lib/prayer/wallRow";
import type { NewPrayerComment, PostedPrayerComment, PrayerCommentView } from "@/lib/prayer/comments";
import type {
  NewPrayerRequest,
  PostedPrayerRequest,
  PrayerRequestEdit,
  PrayerRequestSaved,
} from "@/lib/prayer/requests";
import { PrayerCard } from "@/components/prayer/PrayerCard";
import { savePrayerResponse } from "@/components/prayer/savePrayerResponse";
import { PrayerComposer, type PrayerTeamChoice } from "@/components/prayer/PrayerComposer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/states/EmptyState";
import { Segmented } from "@/components/ui/segmented";
import type { PrayerWallRow } from "@/lib/types";

export interface Me {
  id: string;
  name: string;
  initials: string;
  avatarUrl: string | null;
}

const STATUS_FILTERS = ["All", "My requests", "Answered"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];
const STATUS_OPTIONS = STATUS_FILTERS.map((f) => ({ value: f, label: f }));

export type PrayerGroup = { id: string; name: string };

type Sent<T> = { ok: true; data: T } | { ok: false; failure: number | "network" };

/** The response body, or the status (or "network") that failureMessage needs for its next step. */
async function sendJson<T>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: NewPrayerRequest | PrayerRequestEdit | NewPrayerComment,
): Promise<Sent<T>> {
  try {
    const res = await fetch(url, {
      method,
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    return res.ok ? { ok: true, data: (await res.json()) as T } : { ok: false, failure: res.status };
  } catch {
    return { ok: false, failure: "network" };
  }
}

export function PrayerBoard({
  initialRequests,
  me,
  group,
  prayerTeam,
  timeZone,
  initialComments,
}: {
  initialRequests: PrayerWallRow[];
  me: Me;
  /** The verified active group; every write names it. */
  group: PrayerGroup;
  /** The group's prayer team, offered when posting; null when it is off. */
  prayerTeam: PrayerTeamChoice;
  /** The church's zone, for each request's date. */
  timeZone: string;
  /** The comments the viewer may read, by request; null when they couldn't be read. */
  initialComments: Record<string, PrayerCommentView[]> | null;
}) {
  const [requests, setRequests] = useState(initialRequests);
  const [comments, setComments] = useState(initialComments);
  const [deletingComment, setDeletingComment] = useState<PrayerCommentView | null>(null);
  const [status, setStatus] = useState<StatusFilter>("All");
  const [query, setQuery] = useState("");
  const [prayPending, setPrayPending] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<PrayerWallRow | null>(null);

  const requestsUrl = groupPath(group.id, "/prayer/requests");

  const handlePost = async (draft: NewPrayerRequest) => {
    const sent = await sendJson<PostedPrayerRequest>(requestsUrl, "POST", draft);
    if (!sent.ok) {
      toast.error(failureMessage("post your request", sent.failure));
      return false;
    }
    const data = sent.data;
    setRequests((prev) => [
      {
        id: data.id,
        group_id: group.id,
        body: draft.body,
        is_anonymous: draft.is_anonymous,
        is_answered: false,
        created_at: data.created_at,
        mine: true,
        first_name: null,
        last_name: null,
        preferred_name: me.name,
        suffix: null,
        avatar_url: me.avatarUrl,
        praying_count: 0,
        i_am_praying: false,
        audience: draft.share_with ?? "group",
        can_moderate: false,
      },
      ...prev,
    ]);
    return true;
  };

  const patchRequest = (id: string, patch: Partial<PrayerWallRow>) =>
    setRequests((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...patch } : r))
    );

  // One write per request at a time — a double-click would otherwise reuse
  // stale row data and let the count drift from the database.
  const handlePray = async (row: PrayerWallRow) => {
    if (prayPending.has(row.id)) return;
    setPrayPending((prev) => new Set(prev).add(row.id));
    const praying = !row.i_am_praying;
    patchRequest(row.id, {
      i_am_praying: praying,
      praying_count: row.praying_count + (praying ? 1 : -1),
    });
    const { error } = await savePrayerResponse({
      requestId: row.id,
      profileId: me.id,
      groupId: group.id,
      praying,
    });
    if (error) {
      patchRequest(row.id, {
        i_am_praying: row.i_am_praying,
        praying_count: row.praying_count,
      });
      toast.error(failureMessage("save that"));
    }
    setPrayPending((prev) => {
      const next = new Set(prev);
      next.delete(row.id);
      return next;
    });
  };

  const handleToggleAnswered = async (row: PrayerWallRow) => {
    const answered = !row.is_answered;
    patchRequest(row.id, { is_answered: answered });
    const sent = await sendJson<PrayerRequestSaved>(`${requestsUrl}/${row.id}`, "PATCH", { is_answered: answered });
    if (!sent.ok) {
      patchRequest(row.id, { is_answered: row.is_answered });
      toast.error(failureMessage("save that", sent.failure));
    }
  };

  const handleDelete = async (row: PrayerWallRow) => {
    const sent = await sendJson<PrayerRequestSaved>(`${requestsUrl}/${row.id}`, "DELETE");
    if (!sent.ok) {
      toast.error(failureMessage("delete the request", sent.failure));
      return;
    }
    setRequests((prev) => prev.filter((r) => r.id !== row.id));
    setDeleting(null);
    toast.success("Request deleted.");
  };

  const commentsUrl = (requestId: string) => `${requestsUrl}/${requestId}/comments`;

  const handleComment = async (row: PrayerWallRow, draft: NewPrayerComment) => {
    const sent = await sendJson<PostedPrayerComment>(commentsUrl(row.id), "POST", draft);
    if (!sent.ok) {
      toast.error(failureMessage("post your comment", sent.failure));
      return false;
    }
    const added: PrayerCommentView = {
      id: sent.data.id,
      request_id: row.id,
      body: draft.body,
      only_asker: draft.only_asker,
      hide_name: draft.hide_name,
      created_at: sent.data.created_at,
      mine: true,
      can_delete: true,
      first_name: null,
      last_name: null,
      preferred_name: draft.hide_name ? null : me.name,
      suffix: null,
    };
    setComments((prev) => prev && { ...prev, [row.id]: [...(prev[row.id] ?? []), added] });
    return true;
  };

  const handleDeleteComment = async (comment: PrayerCommentView) => {
    const sent = await sendJson<PrayerRequestSaved>(`${commentsUrl(comment.request_id)}/${comment.id}`, "DELETE");
    if (!sent.ok) {
      toast.error(failureMessage("delete the comment", sent.failure));
      return;
    }
    setComments(
      (prev) =>
        prev && { ...prev, [comment.request_id]: (prev[comment.request_id] ?? []).filter((c) => c.id !== comment.id) },
    );
    setDeletingComment(null);
    toast.success("Comment deleted.");
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return requests.filter((r) => {
      if (status === "My requests" && !r.mine) return false;
      if (status === "Answered" && !r.is_answered) return false;
      if (!q) return true;
      return (
        r.body.toLowerCase().includes(q) ||
        prayerAuthorLabel(r).toLowerCase().includes(q)
      );
    });
  }, [requests, status, query]);

  const wall = (
    <div>
      <div className="flex min-h-12 items-center gap-2.5 rounded-full border border-input bg-card pl-4 pr-1">
        <Search className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search requests…"
          aria-label="Search requests"
          className="min-h-11 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Show requests" options={STATUS_OPTIONS} value={status} onChange={setStatus} />
        <span className="text-base text-muted-foreground" aria-live="polite">
          {shown.length} shown
        </span>
      </div>

      {shown.length > 0 ? (
        <div className="mt-4 space-y-3">
          {shown.map((r) => (
            <PrayerCard
              key={r.id}
              row={r}
              prayPending={prayPending.has(r.id)}
              onPray={() => handlePray(r)}
              onToggleAnswered={() => handleToggleAnswered(r)}
              onDelete={() => setDeleting(r)}
              comments={comments && (comments[r.id] ?? [])}
              onComment={(draft) => handleComment(r, draft)}
              onDeleteComment={setDeletingComment}
              timeZone={timeZone}
              groupName={group.name}
            />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <EmptyState className="mt-4" icon={HandHeart} message="No prayer requests yet." />
      ) : (
        <EmptyState className="mt-4" icon={SearchX} message="No requests to show." />
      )}
    </div>
  );

  return (
    <div className="grid gap-8 lg:grid-cols-[1.55fr_1fr] lg:items-start">
      <div className="order-2 lg:order-1">{wall}</div>
      <div className="order-1 space-y-6 lg:sticky lg:top-6 lg:order-2">
        <PrayerComposer me={me} groupName={group.name} prayerTeam={prayerTeam} onPost={handlePost} />
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this request?"
        description="It's gone for good, for you and for everyone in the group."
        confirmLabel="Delete request"
        pendingLabel="Deleting…"
        onConfirm={async () => {
          if (deleting) await handleDelete(deleting);
        }}
      />
      <ConfirmDialog
        open={deletingComment !== null}
        onOpenChange={(open) => !open && setDeletingComment(null)}
        title="Delete this comment?"
        description="It's gone for good, for you and for everyone who could see it."
        confirmLabel="Delete comment"
        pendingLabel="Deleting…"
        onConfirm={async () => {
          if (deletingComment) await handleDeleteComment(deletingComment);
        }}
      />
    </div>
  );
}
