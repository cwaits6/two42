import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { displayName, hasName, type NameParts } from "@/shared/names";
import type { ReportKind } from "@/shared/reportCopy";

import { ReadError, type WriteResult } from "./backend";
import { fetchHiddenPeople, fillPeople, hiddenById } from "./hiddenPeople";
import { callWeb, field, type WebAnswer } from "./householdWrites";
import type { Viewer } from "./types";

const ROUTE = "/reports";

export type { ReportKind };

/** What a member reports: the server takes its own copy of the row, so only the kind and id are sent. */
export type ContentReport = { kind: ReportKind; id: string; note?: string };

/** Someone the viewer blocked, named as the directory names them. */
export type BlockedPerson = { id: string; name: string; firstName: string };

/** Shown for someone blocked whose name the viewer can no longer read, such as a member who left. */
export const UNNAMED_BLOCKED = "A member";

export const REPORT_SIGNED_OUT = "Couldn’t send the report. Sign in again, then try again.";
export const REPORT_OWN = "You can’t report your own post or page.";
export const REPORT_GONE = "Couldn’t send the report. It may have been deleted.";

export type ContentReportsBackend = {
  /** Reports a post, comment or profile to the church admins. A repeat report of the same thing succeeds. */
  reportContent(viewer: Viewer, report: ContentReport): Promise<WriteResult>;
  /** Names for the people the viewer blocked, in the order given. Throws ReadError. */
  blockedNames(viewer: Viewer, ids: readonly string[]): Promise<BlockedPerson[]>;
};

/** The body the route takes: a note only when there is one. */
export function reportBody(report: ContentReport): ContentReport {
  const note = report.note?.trim();
  return note ? { kind: report.kind, id: report.id, note } : { kind: report.kind, id: report.id };
}

export function namedBlocked(id: string, name: NameParts | undefined): BlockedPerson {
  if (!name || !hasName(name)) return { id, name: UNNAMED_BLOCKED, firstName: UNNAMED_BLOCKED };
  const full = displayName(name);
  return { id, name: full, firstName: name.preferred_name?.trim() || name.first_name?.trim() || full };
}

export function createSupabaseContentReports(client: SupabaseClient): ContentReportsBackend {
  return {
    async reportContent(_viewer, report) {
      let answer: WebAnswer;
      try {
        answer = await callWeb(client, "/api/reports", { method: "POST", body: JSON.stringify(reportBody(report)) });
      } catch (error) {
        logError("Content report failed", error, { route: ROUTE, step: "report" });
        return { ok: false, message: failureMessage("send the report", "network") };
      }
      if (answer !== "signedOut" && answer.status === 200 && typeof field(answer.body, "id") === "string") return { ok: true };
      const status = answer === "signedOut" ? 401 : answer.status;
      logError("Content report refused", { status }, { route: ROUTE, step: "report" });
      // A 200 without the route's answer is the sign-in page a refused request is redirected to.
      if (status === 401 || status === 200) return { ok: false, message: REPORT_SIGNED_OUT };
      if (status === 403) return { ok: false, message: REPORT_OWN };
      if (status === 404) return { ok: false, message: REPORT_GONE };
      return { ok: false, message: failureMessage("send the report", status) };
    },

    async blockedNames(viewer, ids) {
      if (ids.length === 0) return [];
      const [{ data, error }, hidden] = await Promise.all([
        client
          .from("profiles_directory")
          .select("id, first_name, last_name, preferred_name, suffix")
          .eq("org_id", viewer.orgId)
          .in("id", [...ids]),
        fetchHiddenPeople(client),
      ]);
      if (error) throw new ReadError(logError("Blocked people names read failed", error, { route: ROUTE, step: "blocked_names" }), error);
      if (hidden.error) {
        throw new ReadError(logError("Blocked people names read failed", hidden.error, { route: ROUTE, step: "hidden_group_people" }), hidden.error);
      }
      const people = fillPeople((data ?? []) as (NameParts & { id: string })[], ids, hiddenById(hidden.data));
      const names = new Map(people.map((row) => [row.id, row]));
      return ids.map((id) => namedBlocked(id, names.get(id)));
    },
  };
}
