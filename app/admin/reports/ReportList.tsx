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
import { deleteLabel, KIND_LABEL } from "@/lib/reports/copy";
import type { DeletedContentReport, OpenContentReport } from "@/lib/reports/contentReports";
import {
  ALREADY_CLOSED,
  ALREADY_DELETED,
  confirmCopy,
  contentWhere,
  contentWriter,
  DELETE_ACTION,
  DELETE_MESSAGE_LABEL,
  DELETED_TOAST,
  DISMISSED_TOAST,
  EARLIER_PHOTO,
  MESSAGE_CONFIRM,
  MESSAGE_DELETED_TOAST,
  messagePhotoLabel,
  messageReportedByLine,
  missingPhotosLine,
  NO_OPEN_REPORTS,
  NO_SENDER,
  personName,
  profilePhotoLabel,
  removedPhotos,
  removedSubtitle,
  reportedByLine,
  resolvedByLine,
  TEXT_UNAVAILABLE,
} from "@/lib/reports/listCopy";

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

function ContentCopy({ report, photo }: { report: OpenContentReport | DeletedContentReport; photo?: string }) {
  return (
    <ReportedCopy writer={contentWriter(report)} text={report.text} testId="content-copy">
      {report.text === null && <p className="text-base text-muted-foreground">{TEXT_UNAVAILABLE}</p>}
      {photo && (
        <a href={photo} target="_blank" rel="noreferrer">
          {/* A signed link that expires: the image optimizer would cache a copy past it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo}
            alt={profilePhotoLabel(report.text)}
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
                  alt={messagePhotoLabel(index, count)}
                  className="max-h-72 w-auto max-w-full rounded-md border border-border"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
      {missing > 0 && (
        <p className="text-base text-muted-foreground">{missingPhotosLine(missing)}</p>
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
            {message.has_photo && <p className="text-base text-muted-foreground">{EARLIER_PHOTO}</p>}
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
      toast.success(DISMISSED_TOAST);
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
        toast.info(ALREADY_CLOSED);
        router.refresh();
        return;
      }
      if (!response.ok) {
        toast.error(failureMessage("delete the message", response.status));
        return;
      }
      setClosed((ids) => new Set(ids).add(id));
      setConfirming(null);
      toast.success(MESSAGE_DELETED_TOAST);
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
        toast.info(ALREADY_CLOSED);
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
      if (body?.deleted === false) toast.info(ALREADY_DELETED);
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
        <EmptyState icon={Flag} message={NO_OPEN_REPORTS} />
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
                      {messageReportedByLine(report.reporter, report.created_at, timeZone)}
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
                        {DELETE_MESSAGE_LABEL}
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
              {removedSubtitle(deletedContent.length > 0)}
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
                          {resolvedByLine("Deleted", report.resolver, report.resolved_at, timeZone)}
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
                      <p className="text-lg">{removedPhotos(report.photo_count)}</p>
                    )}
                    <p className="text-base text-muted-foreground" data-testid="removed-by">
                      {resolvedByLine("Removed", report.resolver, report.resolved_at, timeZone)}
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
        title={MESSAGE_CONFIRM.title}
        description={MESSAGE_CONFIRM.description}
        confirmLabel={DELETE_MESSAGE_LABEL}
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
