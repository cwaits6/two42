import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { orgObjectPath, relObjectPath } from "@/shared/storagePaths";

import { ReadError, type WriteResult } from "../backend";
import { callWeb, field, type WebAnswer } from "../householdWrites";
import type { Viewer } from "../types";
import type { MessageReport } from "./reportRequest";

export const REPORT_PHOTO_BUCKET = "report-photos";
const ROUTE = "/messages/safety";

const REPORT_REFUSED = "Couldn’t report that message.";
const REPORT_FAILED = "Couldn’t send the report. Try again.";
const REPORT_SIGNED_OUT = "Couldn’t send the report. Sign in again, then try again.";

/** Sent: `photosNotSent` counts the photos whose copy didn't reach the server. */
export type ReportSent = { ok: true; photosNotSent: number } | { ok: false; message: string };

/** Opens one photo of the reported message: its decrypted JPEG on this phone, or null. */
export type ReportPhoto = () => Promise<string | null>;

export type MessagesSafetyBackend = {
  /**
   * Reports a message to the church admins with what this phone opened, then
   * uploads a readable copy of each of its photos. A repeat report of the same
   * message returns the first one.
   */
  reportMessage(viewer: Viewer, report: MessageReport, photos: readonly ReportPhoto[]): Promise<ReportSent>;
  /** The ids of the people the viewer blocked. Throws ReadError. */
  blockedPeople(viewer: Viewer): Promise<string[]>;
  blockPerson(viewer: Viewer, personId: string): Promise<WriteResult>;
  unblockPerson(viewer: Viewer, personId: string): Promise<WriteResult>;
};

/** Reads a file's bytes; the native app reads with expo-file-system. */
export type ReadFile = (uri: string) => Promise<Uint8Array>;

const statusOf = (answer: WebAnswer) => (answer === "signedOut" ? 401 : answer.status);

/** The object key of a report's `n`th photo, which the bucket's policy checks segment by segment. */
export function reportPhotoKey(orgId: string, reportId: string, n: number): string {
  return orgObjectPath(orgId, relObjectPath("reports", reportId, `${n}.jpg`));
}

export function createSupabaseSafety(client: SupabaseClient, readFile: ReadFile): MessagesSafetyBackend {
  async function uploadPhoto(viewer: Viewer, reportId: string, n: number, open: ReportPhoto): Promise<boolean> {
    try {
      const uri = await open();
      if (!uri) return false;
      const bytes = await readFile(uri);
      const { error } = await client.storage
        .from(REPORT_PHOTO_BUCKET)
        .upload(reportPhotoKey(viewer.orgId, reportId, n), bytes.slice().buffer, { contentType: "image/jpeg", upsert: false });
      if (!error) return true;
      // A repeat report returns the first one, whose copy is already stored.
      const status = (error as { statusCode?: string | number }).statusCode;
      if (String(status) === "409" || /already exists/i.test(error.message)) return true;
      logWarn("Report photo upload failed", { code: String(status ?? "unknown") }, { route: ROUTE, step: "report_photo" });
    } catch (error) {
      logWarn("Report photo upload failed", error, { route: ROUTE, step: "report_photo" });
    }
    return false;
  }

  async function writeBlock(personId: string, blocked: boolean): Promise<WriteResult> {
    const action = blocked ? "block that person" : "unblock that person";
    const step = blocked ? "block" : "unblock";
    let answer: WebAnswer;
    try {
      answer = blocked
        ? await callWeb(client, "/api/messages/blocks", { method: "POST", body: JSON.stringify({ profileId: personId }) })
        : await callWeb(client, `/api/messages/blocks/${encodeURIComponent(personId)}`, { method: "DELETE" });
    } catch (error) {
      logError("Block change failed", error, { route: ROUTE, step });
      return { ok: false, message: failureMessage(action, "network") };
    }
    const status = statusOf(answer);
    if (status === 200 && answer !== "signedOut" && field(answer.body, "ok") === true) return { ok: true };
    logError("Block change refused", { status }, { route: ROUTE, step });
    // A 200 without the route's answer is the sign-in page a refused request is redirected to.
    return { ok: false, message: failureMessage(action, status === 200 ? 401 : status) };
  }

  return {
    async reportMessage(viewer, report, photos) {
      let answer: WebAnswer;
      try {
        answer = await callWeb(client, "/api/messages/reports", { method: "POST", body: JSON.stringify(report) });
      } catch (error) {
        logError("Message report failed", error, { route: ROUTE, step: "report" });
        return { ok: false, message: failureMessage("send the report", "network") };
      }
      const status = statusOf(answer);
      const reportId = answer === "signedOut" ? null : field(answer.body, "id");
      if (status !== 200 || typeof reportId !== "string") {
        logError("Message report refused", { status }, { route: ROUTE, step: "report" });
        if (status === 401 || status === 200) return { ok: false, message: REPORT_SIGNED_OUT };
        return { ok: false, message: status === 403 || status === 404 ? REPORT_REFUSED : REPORT_FAILED };
      }
      let photosNotSent = 0;
      // One at a time: the server numbers them, and a phone on a slow connection sends each in turn anyway.
      for (let n = 0; n < report.photoCount; n += 1) {
        const open = photos[n];
        if (!open || !(await uploadPhoto(viewer, reportId, n, open))) photosNotSent += 1;
      }
      return { ok: true, photosNotSent };
    },

    async blockedPeople() {
      let answer: WebAnswer;
      try {
        answer = await callWeb(client, "/api/messages/blocks");
      } catch (error) {
        throw new ReadError(logError("Reading blocked people failed", error, { route: ROUTE, step: "blocked" }), error);
      }
      const rows = answer === "signedOut" ? null : field(answer.body, "blocked");
      if (answer === "signedOut" || answer.status !== 200 || !Array.isArray(rows)) {
        throw new ReadError(logError("Reading blocked people refused", { status: statusOf(answer) }, { route: ROUTE, step: "blocked" }), { status: statusOf(answer) });
      }
      return rows.map((row) => field(row, "profileId")).filter((id): id is string => typeof id === "string");
    },

    blockPerson: (_viewer, personId) => writeBlock(personId, true),
    unblockPerson: (_viewer, personId) => writeBlock(personId, false),
  };
}
