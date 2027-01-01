// Church admin's Reports, read and acted on through the web's own routes: reported prayer text is
// sealed and only the server can open it, and deleting a profile's photo needs the route to remove
// its file. What these answer is what people wrote, so none of it is logged or stored.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import type { NameParts } from "@/shared/names";
import type { ReportKind } from "@/shared/reportCopy";
import { DELETE_ACTION } from "@/shared/reportListCopy";

import { ReadError, type WriteResult } from "./backend";
import { callWeb, field, type WebAnswer } from "./householdWrites";

const ROUTE = "/profile/admin/reports";

/** An earlier message sent with a report: the reporter's copy of it. */
export type EarlierMessage = {
  position: number;
  body: string | null;
  /** The message had a photo. No copy of it is stored. */
  has_photo: boolean;
  sender: NameParts | null;
};

export type OpenReport = {
  id: string;
  /** Null for a photo with no words. */
  reported_text: string | null;
  photo_count: number;
  note: string | null;
  created_at: string;
  /** The message went with its event or its group, so there is nothing left to delete. */
  message_deleted: boolean | null;
  reporter: NameParts | null;
  sender: NameParts | null;
  /** Oldest first. */
  earlier: EarlierMessage[];
};

export type RemovedReport = {
  id: string;
  reported_text: string | null;
  photo_count: number;
  resolved_at: string;
  sender: NameParts | null;
  resolver: NameParts | null;
};

type ReportedCopy = {
  id: string;
  kind: ReportKind;
  /** The writer, or the profile reported; null when unnamed or their account is deleted. */
  author: NameParts | null;
  anonymous: boolean;
  group_name: string | null;
  /** The announcement a comment is on. */
  parent_title: string | null;
  /** What was reported, as it read then; null when the server couldn't open it. */
  text: string | null;
};

export type OpenContentReport = ReportedCopy & {
  note: string | null;
  created_at: string;
  reporter: NameParts | null;
  /** The profile still has the reported photo, so there is one to delete. */
  has_photo: boolean;
};

export type DeletedContentReport = ReportedCopy & { resolved_at: string; resolver: NameParts | null };

/** What the web's Reports page shows. */
export type ChurchReports = {
  reports: OpenReport[];
  removed: RemovedReport[];
  content: OpenContentReport[];
  deletedContent: DeletedContentReport[];
  /** Signed links to each open message report's photos, by report id. */
  photos: Record<string, string[]>;
  /** A signed link to each open profile report's photo, by report id. */
  contentPhotos: Record<string, string>;
};

/** An open report to act on: on a message, or on a post, comment or profile. */
export type ReportRef = { id: string; kind: ReportKind | "message" };

/** `closed`: someone else closed the report first. `gone`: what was reported was already deleted. */
export type ReportDeleted = { ok: true; outcome: "deleted" | "closed" | "gone" } | { ok: false; message: string };

export type ChurchReportsBackend = {
  /** Throws ReadError. Hold the answer only while the page is open. */
  churchReports(): Promise<ChurchReports>;
  /** Closes the report and leaves what was reported. Succeeds when it is closed already. */
  dismissChurchReport(report: ReportRef): Promise<WriteResult>;
  /** Deletes the message, post, comment or photo, and closes every report on it. */
  deleteReported(report: ReportRef): Promise<ReportDeleted>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The route's answer, or null for anything else, such as the sign-in page. */
function reportsIn(body: unknown): ChurchReports | null {
  const lists = ["reports", "removed", "content", "deletedContent"];
  if (!lists.every((list) => Array.isArray(field(body, list)))) return null;
  if (!isRecord(field(body, "photos")) || !isRecord(field(body, "contentPhotos"))) return null;
  return body as ChurchReports;
}

const base = (report: ReportRef) =>
  `/api/admin/reports/${report.kind === "message" ? "" : "content/"}${encodeURIComponent(report.id)}`;

/** The status an action ended with, 200 only for the route's own success. */
function statusOf(answer: WebAnswer): number {
  if (answer === "signedOut") return 401;
  // A 200 without the route's answer is the sign-in page a refused request is redirected to.
  if (answer.status === 200) return field(answer.body, "ok") === true ? 200 : 401;
  return answer.status;
}

export function createSupabaseChurchReports(client: SupabaseClient): ChurchReportsBackend {
  async function act(path: string, step: string): Promise<{ status: number | "network"; body: unknown }> {
    let answer: WebAnswer;
    try {
      answer = await callWeb(client, path, { method: "POST" });
    } catch (error) {
      logError("Report action failed", error, { route: ROUTE, step });
      return { status: "network", body: null };
    }
    const status = statusOf(answer);
    if (status !== 200 && status !== 404) logError("Report action refused", { status }, { route: ROUTE, step });
    return { status, body: answer === "signedOut" ? null : answer.body };
  }

  return {
    async churchReports() {
      let answer: WebAnswer;
      try {
        answer = await callWeb(client, "/api/admin/reports");
      } catch (error) {
        throw new ReadError(logError("Reports read failed", error, { route: ROUTE, step: "reports" }));
      }
      const read = answer !== "signedOut" && answer.status === 200 ? reportsIn(answer.body) : null;
      if (read) return read;
      const status = answer === "signedOut" ? 401 : answer.status;
      throw new ReadError(logError("Reports read refused", { status }, { route: ROUTE, step: "reports" }));
    },

    async dismissChurchReport(report) {
      const { status } = await act(`${base(report)}/dismiss`, "dismiss");
      // A report another church admin closed first is gone either way.
      if (status === 200 || status === 404) return { ok: true };
      return { ok: false, message: failureMessage("dismiss the report", status) };
    },

    async deleteReported(report) {
      const message = report.kind === "message";
      const { status, body } = await act(`${base(report)}/${message ? "remove" : "delete"}`, "delete");
      if (status === 404) return { ok: true, outcome: "closed" };
      if (status === 200) return { ok: true, outcome: field(body, "deleted") === false ? "gone" : "deleted" };
      const action = report.kind === "message" ? "delete the message" : DELETE_ACTION[report.kind];
      return { ok: false, message: failureMessage(action, status) };
    },
  };
}
