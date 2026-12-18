"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Flag, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/states/EmptyState";
import { failureMessage } from "@/lib/errorCopy";
import type { OpenReport } from "@/lib/messages/reports";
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

interface ReportListProps {
  reports: OpenReport[];
  timeZone: string;
}

export function ReportList({ reports, timeZone }: ReportListProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());

  const dismiss = async (id: string) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/admin/reports/${id}/dismiss`, { method: "POST" });
      // A report another church admin closed first is gone either way.
      if (!response.ok && response.status !== 404) {
        toast.error(failureMessage("dismiss the report", response.status));
        return;
      }
      setDismissed((ids) => new Set(ids).add(id));
      toast.success("Report dismissed.");
      router.refresh();
    } catch {
      toast.error(failureMessage("dismiss the report", "network"));
    } finally {
      setBusyId(null);
    }
  };

  const open = reports.filter((report) => !dismissed.has(report.id));
  if (open.length === 0) return <EmptyState icon={Flag} message="No open reports." />;

  return (
    <ul className="space-y-4" aria-label="Open reports">
      {open.map((report) => (
        <li key={report.id}>
          <Card>
            <CardContent className="space-y-4">
              <div>
                <p className="text-xl font-semibold">From {personName(report.sender, "someone no longer in Messages")}</p>
                <p className="text-base text-muted-foreground">
                  Reported by {personName(report.reporter, "a deleted account")} on {reportedAt(report.created_at, timeZone)}
                </p>
              </div>
              <blockquote
                className="whitespace-pre-wrap break-words rounded-md border-l-4 border-border bg-muted px-4 py-3 text-lg"
                data-testid="reported-text"
              >
                {report.reported_text}
              </blockquote>
              {report.note && (
                <p className="break-words text-base">
                  <span className="font-semibold">Note: </span>
                  {report.note}
                </p>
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
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
