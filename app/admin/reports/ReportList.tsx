"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Flag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/states/EmptyState";
import { failureMessage } from "@/lib/errorCopy";
import type { OpenReport, RemovedReport } from "@/lib/messages/reports";
import { displayName, hasName } from "@/lib/names";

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
function personName(person: OpenReport["reporter"], missing: string): string {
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
}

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

export function ReportList({ reports, removed, photos, timeZone }: ReportListProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState<OpenReport | null>(null);

  const dismiss = async (id: string) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/admin/reports/${id}/dismiss`, { method: "POST" });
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

  const open = reports.filter((report) => !closed.has(report.id));

  return (
    <div className="space-y-8">
      {open.length === 0 ? (
        <EmptyState icon={Flag} message="No open reports." />
      ) : (
        <ul className="space-y-4" aria-label="Open reports">
          {open.map((report) => (
            <li key={report.id}>
              <Card>
                <CardContent className="space-y-4">
                  <div>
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
          ))}
        </ul>
      )}

      {removed.length > 0 && (
        <section className="space-y-4" aria-labelledby="removed-reports-heading">
          <div>
            <h2 id="removed-reports-heading" className="text-2xl font-semibold">
              Removed
            </h2>
            <p className="text-base text-muted-foreground">Messages deleted in the last 30 days.</p>
          </div>
          <ul className="space-y-4" aria-label="Removed messages">
            {removed.map((report) => (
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
            ))}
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
    </div>
  );
}
