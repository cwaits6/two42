import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "expo-crypto";

import { logError } from "@/log";
import type { EventUpdate } from "@/screens/calendar/eventFormRows";
import { cancelRefusal } from "@/shared/cancelled";
import { failureMessage } from "@/shared/errorCopy";
import type { HostNote } from "@/shared/hostNotes";
import type { ReplyKey } from "@/shared/replies";
import { tellCheck, type Tell, type TellCheck, type TellQuestion } from "@/shared/tell";

import { ReadError, type WriteResult } from "./backend";
import { cleanUpEventPhotos } from "./coverPhoto";
import { callWeb, field, text, type WebAnswer } from "./householdWrites";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar/[id]";
const CHECK_MS = 10_000;
/** The web app answers once every push and email has had its try, which takes longer than another write. */
const ACT_MS = 45_000;

/** `missed`: it was saved, and someone who should have been told was not. */
export type Acted = { ok: true; missed: boolean } | { ok: false; message: string };

/** Telling people that an event changed, was cancelled, is back on or was deleted, and the notes that came with it. */
export type EventTellBackend = {
  /** Whether to offer the choice. A check that fails offers it: the database decides again when the action is done. */
  checkTell(viewer: Viewer, question: TellQuestion): Promise<TellCheck>;
  /** Does the action and tells people, all or nothing; `failed` is what to say when it wasn't done. */
  actAndTell(viewer: Viewer, question: TellQuestion, tell: Tell, failed: string): Promise<Acted>;
  /** Saves one date of a series and tells nobody. A date that has a row already is changed, not added twice. */
  saveEventDate(viewer: Viewer, eventId: string, date: string, change: EventUpdate): Promise<WriteResult>;
  /**
   * The hosts' notes the member was told of, newest first. `isWhole` is for a repeating event opened without
   * a date, which also shows those about the whole event. Throws ReadError when they couldn't be read.
   */
  hostNotes(viewer: Viewer, key: Pick<ReplyKey, "eventId" | "date">, isWhole: boolean): Promise<HostNote[]>;
};

export function createSupabaseEventTell(client: SupabaseClient): EventTellBackend {
  return {
    async checkTell(_viewer, { action, eventId, date, change }) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CHECK_MS);
      const { data, error } = await client
        .rpc("event_tell_check", {
          _action: action,
          _event_id: eventId,
          ...(date ? { _occurrence_date: date } : {}),
          ...(change ? { _change: change } : {}),
        })
        .abortSignal(controller.signal);
      clearTimeout(timer);
      if (error) logError("Checking whom an event action would tell failed", error, { route: ROUTE, step: "event_tell_check", ids: { event: eventId } });
      return error ? "ask" : tellCheck(data);
    },

    async actAndTell(_viewer, { action, eventId, date, change }, tell, failed) {
      const body = JSON.stringify({ action, date: date ?? null, change: change ?? null, note: tell.note, requestId: tell.requestId });
      let answer: WebAnswer;
      try {
        answer = await callWeb(client, `/api/events/${encodeURIComponent(eventId)}/act`, { method: "POST", body }, ACT_MS);
      } catch (error) {
        logError("Event action with a notice got no answer", error, { route: ROUTE, step: "event_act", ids: { event: eventId } });
        return { ok: false, message: failed };
      }
      if (answer !== "signedOut" && answer.status === 200 && field(answer.body, "ok") === true) {
        if (action === "delete" && !date) cleanUpEventPhotos(client);
        return { ok: true, missed: field(answer.body, "missed") === true };
      }
      const code = answer === "signedOut" ? null : text(field(answer.body, "code"));
      logError("Event action with a notice refused", { status: answer === "signedOut" ? 401 : answer.status, ...(code ? { code } : {}) }, {
        route: ROUTE,
        step: "event_act",
        ids: { event: eventId },
      });
      return { ok: false, message: cancelRefusal(code ?? undefined) ?? failed };
    },

    async saveEventDate(_viewer, eventId, date, change) {
      const { error } = await client.rpc("event_act", {
        _action: "change",
        _event_id: eventId,
        _occurrence_date: date,
        _change: change,
        _request_id: randomUUID(),
        _tells: false,
      });
      if (!error) return { ok: true };
      logError("Saving one date of an event failed", error, { route: ROUTE, step: "event_act", ids: { event: eventId } });
      return { ok: false, message: cancelRefusal(error.code) ?? failureMessage("save this date") };
    },

    async hostNotes(_viewer, { eventId, date }, isWhole) {
      const { data, error } = await client.rpc("event_notes", { _event_id: eventId, _occurrence_date: date, _whole: isWhole });
      if (error) throw new ReadError(logError("Hosts' notes read failed", error, { route: ROUTE, step: "event_notes", ids: { event: eventId } }), error);
      return (data ?? []) as HostNote[];
    },
  };
}
