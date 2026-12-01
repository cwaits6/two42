import { logError, logWarn } from "@/log";
import type { WriteResult } from "@/data/backend";
import type { PushSettings } from "@/data/types";

type DbError = { code?: string } | null;

/** The part of the Supabase client push needs, so tests and the demo can stand in for it. */
export type PushDb = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ error: DbError }>;
  from(table: "push_devices"): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown; error: DbError }> };
    };
    update(values: PushSettings): {
      eq(column: string, value: string): { select(columns: string): PromiseLike<{ data: unknown[] | null; error: DbError }> };
    };
  };
};

export type PushPlatform = "ios" | "android";

// PostgREST and Postgres codes for a function or table the database doesn't have.
const MISSING = new Set(["PGRST202", "PGRST205", "42883", "42P01"]);

function isMissing(error: DbError): boolean {
  return !!error?.code && MISSING.has(error.code);
}

const ROUTE = "/settings/notifications";

/**
 * Every call to push_devices and its RPCs. Each one no-ops with a warning when
 * the database has not got them yet, so the app runs against a backend
 * without push.
 */
export function createPushDevices(db: PushDb) {
  return {
    async register(token: string, platform: PushPlatform): Promise<void> {
      const { error } = await db.rpc("register_push_device", { p_token: token, p_platform: platform });
      if (isMissing(error)) logWarn("Push registration skipped: the server has no push devices yet", error, { route: ROUTE });
      else if (error) logError("Push registration failed", error, { route: ROUTE });
    },

    async unregister(token: string): Promise<void> {
      const { error } = await db.rpc("unregister_push_device", { p_token: token });
      if (isMissing(error)) logWarn("Push unregistration skipped: the server has no push devices yet", error, { route: ROUTE });
      else if (error) logError("Push unregistration failed", error, { route: ROUTE });
    },

    /** This phone's switches, or null when the server can't store them. */
    async settings(token: string): Promise<PushSettings | null> {
      const { data, error } = await db
        .from("push_devices")
        .select("event_reminders, announcements")
        .eq("token", token)
        .maybeSingle();
      if (isMissing(error)) {
        logWarn("Notification settings unavailable: the server has no push devices yet", error, { route: ROUTE });
        return null;
      }
      if (error) {
        logError("Notification settings read failed", error, { route: ROUTE });
        return null;
      }
      const row = data as Partial<PushSettings> | null;
      return row ? { event_reminders: row.event_reminders !== false, announcements: row.announcements !== false } : null;
    },

    async saveSettings(token: string, settings: PushSettings): Promise<WriteResult> {
      const { data, error } = await db.from("push_devices").update(settings).eq("token", token).select("token");
      if (!error && data && data.length > 0) return { ok: true };
      if (isMissing(error)) logWarn("Notification settings not saved: the server has no push devices yet", error, { route: ROUTE });
      else logError("Notification settings save failed", error ?? { code: "no_rows" }, { route: ROUTE });
      return { ok: false, message: "Couldn't save your notification settings. Try again." };
    },
  };
}

export type PushDevices = ReturnType<typeof createPushDevices>;
