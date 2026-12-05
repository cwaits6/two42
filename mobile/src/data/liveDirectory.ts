import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { LIVE_UNAVAILABLE, type HideableField, type LiveDirectory } from "@/shared/livePlan";

import type { WriteResult } from "./backend";
import { callWeb, field } from "./householdWrites";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/directory";
const OFF: LiveDirectory = { mode: "off" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The route's answer when it has the shape the screens read, or null for anything else, a sign-in page included. */
export function parseLiveDirectory(body: unknown): LiveDirectory | null {
  const mode = field(body, "mode");
  if (mode === "off") return OFF;
  if (mode !== "live") return null;
  const canHide = field(body, "canHide");
  const slots = ["people", "households", "children"].map((key) => field(body, key));
  if (!slots.every(isRecord) || !isRecord(canHide) || typeof field(body, "unavailable") !== "boolean") return null;
  return body as LiveDirectory;
}

/**
 * The directory's details shown live from the church's records, read through
 * the web app, which holds the church's connection. A member cannot read
 * whether their church shows details live, so a failed call is answered from
 * what this sign-in has already seen: unavailable for a church that has
 * answered live, and off otherwise, so a church without live details never
 * shows a "Not available right now" notice over a dropped connection.
 */
export function createLiveDirectory(client: SupabaseClient) {
  let liveOrg: string | null = null;
  // Reads for one church can overlap, so an answer is remembered only when no later read has already answered.
  let started = 0;
  const answered = new Map<string, number>();

  async function read(viewer: Viewer): Promise<LiveDirectory> {
    const turn = ++started;
    try {
      const answer = await callWeb(client, "/api/directory/live");
      const live = answer !== "signedOut" && answer.status === 200 ? parseLiveDirectory(answer.body) : null;
      if (live) {
        if (turn > (answered.get(viewer.orgId) ?? 0)) {
          answered.set(viewer.orgId, turn);
          if (live.mode === "live") liveOrg = viewer.orgId;
          else if (liveOrg === viewer.orgId) liveOrg = null;
        }
        return live;
      }
      const status = answer === "signedOut" ? 401 : answer.status;
      logWarn("Directory live details refused", { status }, { route: ROUTE, step: "directory_live" });
    } catch (error) {
      logWarn("Directory live details load failed", error, { route: ROUTE, step: "directory_live" });
    }
    return liveOrg === viewer.orgId ? LIVE_UNAVAILABLE : OFF;
  }

  /** Hides one of the member's own live details from the directory, or shows it again. */
  async function setHidden(hideable: HideableField, hidden: boolean): Promise<WriteResult> {
    const { error } = await client.rpc("records_live_hide", { _field: hideable, _hidden: hidden });
    if (!error) return { ok: true };
    logError("Directory live detail hide failed", error, { route: ROUTE, step: hideable });
    return { ok: false, message: hidden ? "Couldn't hide that. Try again." : "Couldn't show that again. Try again." };
  }

  return { read, setHidden };
}
