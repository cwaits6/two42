"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Flag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ReportedCopy } from "@/components/moderation/ReportedCopy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/states/EmptyState";
import { failureMessage } from "@/lib/errorCopy";
import type { OpenReport, RemovedReport } from "@/lib/messages/reports";
import { displayName, hasName, type NameParts } from "@/lib/names";
import { deleteLabel, KIND_LABEL, wherePosted, type ReportKind } from "@/lib/reports/copy";
import type { DeletedContentReport, OpenContentReport } from "@/lib/reports/contentReports";

export function reportedAt(createdAt: string, timeZone: string): string {
  return new Date(createdAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

/** A person on a report, or `missing` once their account is deleted. */
function personName(person: NameParts | null, missing: string): string {
  return person && hasName(person) ? displayName(person) : missing;
}

const NO_SENDER = "someone no longer in Messages";

interface ReportListProps {
  reports: OpenReport[];
  /** Messages removed lately, newest first. */
  removed: RemovedReport[];
  /** Signed links to each open report's photos, by report id. */
  photos: Record<string, string[]>;
  timeZone: string;
  /** Open reports on prayer requests, comments and profiles, newest first. */
  content?: OpenContentReport[];
  /** What was deleted from a content report lately, newest first. */
  deletedContent?: DeletedContentReport[];
  /** A signed link to each open profile report's photo, by report id. */
  contentPhotos?: Record<string, string>;
}

/** "Reported by Ana Okafor · Dec 17, 2026, 10:00 AM" */
function reportedByLine(reporter: OpenContentReport["reporter"], createdAt: string, timeZone: string): string {
  return `Reported by ${personName(reporter, "a deleted account")} · ${reportedAt(createdAt, timeZone)}`;
}

function contentWhere(report: Pick<OpenContentReport, "kind" | "group_name" | "parent_title">): string {
  return wherePosted(report.kind, { groupName: report.group_name, parentTitle: report.parent_title });
}

/** Who wrote it, as the copy card shows them; a profile's card is the person themselves. */
function contentWriter(report: Pick<OpenContentReport, "kind" | "author" | "anonymous">): string | null {
  if (report.kind === "profile") return null;
  if (report.anonymous) return "Anonymous";
  return personName(report.author, "A deleted account");
}

const DELETED_TOAST: Record<ReportKind, string> = {
  prayer_request: "Request deleted.",
  prayer_comment: "Comment deleted.",
  announcement_comment: "Comment deleted.",
  profile: "Photo deleted.",
};

const DELETE_ACTION: Record<ReportKind, string> = {
  prayer_request: "delete the request",
  prayer_comment: "delete the comment",
  announcement_comment: "delete the comment",
  profile: "delete the photo",
};

function confirmCopy(report: OpenContentReport): { title: string; description: string } {
  switch (report.kind) {
    case "prayer_request":
      return {
        title: "Delete this prayer request?",
        description: "It’s deleted with its comments, for everyone who could see it. This can’t be undone.",
      };
    case "profile":
      return {
        title: "Delete this photo?",
        description: `${report.text ? `${report.text}’s photo` : "The photo"} is deleted from the directory. The name stays. This can’t be undone.`,
      };
    default:
      return {
        title: "Delete this comment?",
        description: "It’s deleted for everyone who could see it. This can’t be undone.",
      };
  }
}

function ContentCopy({ report, photo }: { report: OpenContentReport | DeletedContentReport; photo?: string }) {
  return (
    <ReportedCopy writer={contentWriter(report)} text={report.text} testId="content-copy">
      {report.text === null && <p className="text-base text-muted-foreground">The text isn’t available.</p>}
      {photo && (
        <a href={photo} target="_blank" rel="noreferrer">
          {/* A signed link that expires: the image optimizer would cache a copy past it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo}
            alt={report.text ? `${report.text}’s photo when it was reported` : "The photo when it was reported"}
            className="max-h-72 w-auto max-w-full rounded-md border border-border"
          />
        </a>
      )}
    </ReportedCopy>
  );
}

type OpenItem =
  | { type: "message"; at: string; report: OpenReport }
  | { type: "content"; at: string; report: OpenContentReport };

type RemovedItem =
  | { type: "message"; at: string; report: RemovedReport }
  | { type: "content"; at: string; report: DeletedContentReport };

const newestFirst = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at);

function ReportPhotos({ urls, count }: { urls: string[]; count: number }) {
  if (count === 0) return null;
  const missing = count - urls.length;
  return (
    <div className="space-y-2">
      {urls.length > 0 && (
        <ul className="flex flex-wrap gap-3" aria-label="Photos in the reported message">
          {urls.map((url, index) => (
            <li key={url}>
              <a href={url} target="_blank" rel="noreferrer">
                {/* A signed link that expires: the image optimizer would cache a copy past it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={`Photo ${index + 1} of ${count} in the reported message`}
                  className="max-h-72 w-auto max-w-full rounded-md border border-border"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
      {missing > 0 && (
        <p className="text-base text-muted-foreground">
          {missing === 1 ? "1 photo isn't available." : `${missing} photos aren't available.`}
        </p>
      )}
    </div>
  );
}

function EarlierMessages({ messages }: { messages: OpenReport["earlier"] }) {
  if (messages.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-base font-semibold">Earlier messages</h3>
      <ol className="space-y-2" aria-label="Earlier messages">
        {messages.map((message) => (
          <li key={message.position} className="rounded-md border border-border px-4 py-3" data-testid="earlier-message">
            <p className="text-base font-semibold">{personName(message.sender, NO_SENDER)}</p>
            {message.body && <p className="whitespace-pre-wrap break-words text-lg">{message.body}</p>}
            {message.has_photo && <p className="text-base text-muted-foreground">Photo, not sent with the report</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ReportList({
  reports,
  removed,
  photos,
  timeZone,
  content = [],
  deletedContent = [],
  contentPhotos = {},
}: ReportListProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState<OpenReport | null>(null);
  const [confirmingContent, setConfirmingContent] = useState<OpenContentReport | null>(null);

  const dismiss = async (id: string, path = `/api/admin/reports/${id}/dismiss`) => {
    setBusyId(id);
    try {
      const response = await fetch(path, { method: "POST" });
      // A report another church admin closed first is gone either way.
      if (!response.ok && response.status !== 404) {
        toast.error(failureMessage("dismiss the report", response.status));
        return;
      }
      setClosed((ids) => new Set(ids).add(id));
      toast.success("Report dismissed.");
      router.refresh();
    } catch {
      toast.error(failureMessage("dismiss the report", "network"));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/admin/reports/${id}/remove`, { method: "POST" });
      // Another church admin dismissed or deleted the report first: a retry
      // would fail the same way.
      if (response.status === 404) {
        setClosed((ids) => new Set(ids).add(id));
        setConfirming(null);
        toast.info("That report was already closed.");
        router.refresh();
        return;
      }
      if (!response.ok) {
        toast.error(failureMessage("delete the message", response.status));
        return;
      }
      setClosed((ids) => new Set(ids).add(id));
      setConfirming(null);
      toast.success("Message deleted.");
      // Other reports on the same message close with it; the refresh drops them.
      router.refresh();
    } catch {
      toast.error(failureMessage("delete the message", "network"));
    } finally {
      setBusyId(null);
    }
  };

  const removeContent = async (report: OpenContentReport) => {
    setBusyId(report.id);
    try {
      const response = await fetch(`/api/admin/reports/content/${report.id}/delete`, { method: "POST" });
      if (response.status === 404) {
        setClosed((ids) => new Set(ids).add(report.id));
        setConfirmingContent(null);
        toast.info("That report was already closed.");
        router.refresh();
        return;
      }
      if (!response.ok) {
        toast.error(failureMessage(DELETE_ACTION[report.kind], response.status));
        return;
      }
      const body = (await response.json().catch(() => null)) as { deleted?: boolean } | null;
      setClosed((ids) => new Set(ids).add(report.id));
      setConfirmingContent(null);
      if (body?.deleted === false) toast.info("It was already deleted. The report is closed.");
      else toast.success(DELETED_TOAST[report.kind]);
      // Other reports on the same post close with it; the refresh drops them.
      router.refresh();
    } catch {
      toast.error(failureMessage(DELETE_ACTION[report.kind], "network"));
    } finally {
      setBusyId(null);
    }
  };

  const open: OpenItem[] = [
    ...reports.map((report) => ({ type: "message" as const, at: report.created_at, report })),
    ...content.map((report) => ({ type: "content" as const, at: report.created_at, report })),
  ]
    .filter((item) => !closed.has(item.report.id))
    .sort(newestFirst);
  const removedItems: RemovedItem[] = [
    ...removed.map((report) => ({ type: "message" as const, at: report.resolved_at, report })),
    ...deletedContent.map((report) => ({ type: "content" as const, at: report.resolved_at, report })),
  ].sort(newestFirst);

  return (
    <div className="space-y-8">
      {open.length === 0 ? (
        <EmptyState icon={Flag} message="No open reports." />
      ) : (
        <ul className="space-y-4" aria-label="Open reports">
          {open.map((item) => {
            if (item.type === "content") {
              const report = item.report;
              return (
                <li key={report.id}>
                  <Card>
                    <CardContent className="space-y-4">
                      <div className="space-y-1">
                        <Badge variant="outline">{KIND_LABEL[report.kind]}</Badge>
                        <p className="text-xl font-semibold" data-testid="where-posted">
                          {contentWhere(report)}
                        </p>
                        <p className="text-base text-muted-foreground">
                          {reportedByLine(report.reporter, report.created_at, timeZone)}
                        </p>
                      </div>
                      {report.note && (
                        <p className="break-words text-base">
                          <span className="font-semibold">Note: </span>
                          {report.note}
                        </p>
                      )}
                      <ContentCopy report={report} photo={contentPhotos[report.id]} />
                      <div className="flex flex-wrap gap-3">
                        {(report.kind !== "profile" || report.has_photo) && (
                          <Button
                            size="lg"
                            variant="destructive"
                            className="text-lg"
                            disabled={busyId !== null}
                            onClick={() => setConfirmingContent(report)}
                          >
                            <Trash2 className="mr-1 h-5 w-5" aria-hidden="true" />
                            {deleteLabel(report.kind)}
                          </Button>
                        )}
                        <Button
                          size="lg"
                          variant="outline"
                          className="text-lg"
                          disabled={busyId !== null}
                          onClick={() => dismiss(report.id, `/api/admin/reports/content/${report.id}/dismiss`)}
                        >
                          <X className="mr-1 h-5 w-5" aria-hidden="true" />
                          Dismiss
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            }
            const report = item.report;
            return (
            <li key={report.id}>
              <Card>
                <CardContent className="space-y-4">
                  <div className="space-y-1">
                    <Badge variant="outline">{KIND_LABEL.message}</Badge>
                    <p className="text-xl font-semibold">From {personName(report.sender, NO_SENDER)}</p>
                    <p className="text-base text-muted-foreground">
                      Reported by {personName(report.reporter, "a deleted account")} on {reportedAt(report.created_at, timeZone)}
                    </p>
                  </div>
                  <EarlierMessages messages={report.earlier} />
                  <div className="space-y-2">
                    {report.earlier.length > 0 && <h3 className="text-base font-semibold">Reported message</h3>}
                    {report.reported_text && (
                      <blockquote
                        className="whitespace-pre-wrap break-words rounded-md border-l-4 border-border bg-muted px-4 py-3 text-lg"
                        data-testid="reported-text"
                      >
                        {report.reported_text}
                      </blockquote>
                    )}
                    <ReportPhotos urls={photos[report.id] ?? []} count={report.photo_count} />
                  </div>
                  {report.note && (
                    <p className="break-words text-base">
                      <span className="font-semibold">Note: </span>
                      {report.note}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-3">
                    {!report.message_deleted && (
                      <Button
                        size="lg"
                        variant="destructive"
                        className="text-lg"
                        disabled={busyId !== null}
                        onClick={() => setConfirming(report)}
                      >
                        <Trash2 className="mr-1 h-5 w-5" aria-hidden="true" />
                        Delete message
                      </Button>
                    )}
                    <Button
                      size="lg"
                      variant="outline"
                      className="text-lg"
                      disabled={busyId !== null}
                      onClick={() => dismiss(report.id)}
                    >
                      <X className="mr-1 h-5 w-5" aria-hidden="true" />
                      Dismiss
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </li>
            );
          })}
        </ul>
      )}

      {removedItems.length > 0 && (
        <section className="space-y-4" aria-labelledby="removed-reports-heading">
          <div>
            <h2 id="removed-reports-heading" className="text-2xl font-semibold">
              Removed
            </h2>
            <p className="text-base text-muted-foreground">
              {deletedContent.length > 0
                ? "Messages, posts, comments and photos deleted in the last 30 days."
                : "Messages deleted in the last 30 days."}
            </p>
          </div>
          <ul className="space-y-4" aria-label="Removed messages">
            {removedItems.map((item) => {
              if (item.type === "content") {
                const report = item.report;
                return (
                  <li key={report.id}>
                    <Card>
                      <CardContent className="space-y-3">
                        <div className="space-y-1">
                          <Badge variant="outline">{KIND_LABEL[report.kind]}</Badge>
                          <p className="text-xl font-semibold">{contentWhere(report)}</p>
                        </div>
                        <ContentCopy report={report} />
                        <p className="text-base text-muted-foreground" data-testid="removed-by">
                          Deleted by {personName(report.resolver, "a deleted account")} on {reportedAt(report.resolved_at, timeZone)}
                        </p>
                      </CardContent>
                    </Card>
                  </li>
                );
              }
              const report = item.report;
              return (
              <li key={report.id}>
                <Card>
                  <CardContent className="space-y-3">
                    <p className="text-xl font-semibold">From {personName(report.sender, NO_SENDER)}</p>
                    {report.reported_text ? (
                      <blockquote className="whitespace-pre-wrap break-words rounded-md border-l-4 border-border bg-muted px-4 py-3 text-lg">
                        {report.reported_text}
                      </blockquote>
                    ) : (
                      <p className="text-lg">{report.photo_count === 1 ? "A photo" : "Photos"}</p>
                    )}
                    <p className="text-base text-muted-foreground" data-testid="removed-by">
                      Removed by {personName(report.resolver, "a deleted account")} on {reportedAt(report.resolved_at, timeZone)}
                    </p>
                  </CardContent>
                </Card>
              </li>
              );
            })}
          </ul>
        </section>
      )}

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(next) => {
          if (!next) setConfirming(null);
        }}
        title="Delete this message?"
        description={
          <>
            Everyone in the conversation sees “Removed by the church” in its place. This can’t be undone.
          </>
        }
        confirmLabel="Delete message"
        pendingLabel="Deleting…"
        onConfirm={async () => {
          if (confirming) await remove(confirming.id);
        }}
      />

      <ConfirmDialog
        open={confirmingContent !== null}
        onOpenChange={(next) => {
          if (!next) setConfirmingContent(null);
        }}
        title={confirmingContent ? confirmCopy(confirmingContent).title : ""}
        description={confirmingContent ? confirmCopy(confirmingContent).description : undefined}
        confirmLabel={confirmingContent ? deleteLabel(confirmingContent.kind) : "Delete"}
        pendingLabel="Deleting…"
        onConfirm={async () => {
          if (confirmingContent) await removeContent(confirmingContent);
        }}
      />
    </div>
  );
}
