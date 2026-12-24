import { logError, logWarn } from "@/log";
import type { WriteResult } from "@/data/backend";
import type { PushSettings } from "@/data/types";
import { failureMessage } from "@/shared/errorCopy";
import { NOTICE_SAVE_ACTION } from "@/shared/notificationChoices";

type DbError = { code?: string } | null;

/** The part of the Supabase client push needs, so tests and the demo can stand in for it. */
export type PushDb = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ error: DbError }>;
  from(table: "push_devices"): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown; error: DbError }> };
    };
    update(values: PushSettings | { is_paused: true }): {
      eq(column: string, value: string): { select(columns: string): PromiseLike<{ data: unknown[] | null; error: DbError }> };
    };
  };
};

export type PushPlatform = "ios" | "android";

/** unavailable: the server has no push devices yet, so there is nothing to register with or stop. */
export type PushOutcome = "ok" | "unavailable" | "failed";

// PostgREST and Postgres codes for a function or table the database doesn't have.
const MISSING = new Set(["PGRST202", "PGRST205", "42883", "42P01"]);

function isMissing(error: DbError): boolean {
  return !!error?.code && MISSING.has(error.code);
}

const ROUTE = "/settings/notifications";

// The push_devices column that holds this phone's push token.
const TOKEN = "expo_push_token";

function outcome(error: DbError, missingMessage: string, failedMessage: string): PushOutcome {
  if (!error) return "ok";
  if (isMissing(error)) {
    logWarn(missingMessage, error, { route: ROUTE });
    return "unavailable";
  }
  logError(failedMessage, error, { route: ROUTE });
  return "failed";
}

/**
 * Every call to push_devices and its RPCs. Each one no-ops with a warning when
 * the database has not got them yet, so the app runs against a backend
 * without push.
 */
export function createPushDevices(db: PushDb) {
  return {
    async register(token: string, platform: PushPlatform): Promise<PushOutcome> {
      const { error } = await db.rpc("register_push_device", { p_token: token, p_platform: platform });
      return outcome(error, "Push registration skipped: the server has no push devices yet", "Push registration failed");
    },

    async unregister(token: string): Promise<PushOutcome> {
      const { error } = await db.rpc("unregister_push_device", { p_token: token });
      return outcome(error, "Push unregistration skipped: the server has no push devices yet", "Push unregistration failed");
    },

    /** Stops counting this phone as one a push can reach; registering it again undoes that. */
    async pause(token: string): Promise<PushOutcome> {
      const { error } = await db.from("push_devices").update({ is_paused: true }).eq(TOKEN, token).select(TOKEN);
      return outcome(error, "Push pause skipped: the server has no push devices yet", "Push pause failed");
    },

    /** This phone's own switch, or null when the server can't store them. */
    async settings(token: string): Promise<PushSettings | null> {
      const { data, error } = await db
        .from("push_devices")
        .select("messages")
        .eq(TOKEN, token)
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
      return row ? { messages: row.messages !== false } : null;
    },

    async saveSettings(token: string, settings: PushSettings): Promise<WriteResult> {
      const { data, error } = await db.from("push_devices").update(settings).eq(TOKEN, token).select(TOKEN);
      if (!error && data && data.length > 0) return { ok: true };
      if (isMissing(error)) logWarn("Notification settings not saved: the server has no push devices yet", error, { route: ROUTE });
      else logError("Notification settings save failed", error ?? { code: "no_rows" }, { route: ROUTE });
      return { ok: false, message: failureMessage(NOTICE_SAVE_ACTION) };
    },
  };
}

export type PushDevices = ReturnType<typeof createPushDevices>;
