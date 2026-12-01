// Supabase Edge Function: send-announcement-pushes
//
// Pushes each announcement, once, to the phones of its group's members who
// have Announcements on. Scheduled as "send-announcement-pushes" every 5
// minutes by supabase/migrations/20261218000000_push_devices.sql; the claim
// in announcement_push_sends keeps a rerun from pushing anything twice —
// see _shared/announcement-pushes.ts.
//
// Runs with the service key (BYPASSRLS), so tenant isolation lives in the
// query text: iterates every active organization and filters each query on
// org_id explicitly.

// Pinned exactly, as in send-event-reminders: bump both together.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.9";
import { serviceKeyCallerOnly } from "../_shared/caller-auth.ts";
import {
  type AnnouncementPushesClient,
  runAnnouncementPushes,
} from "../_shared/announcement-pushes.ts";
import { createExpoPusher, type PushDevicesClient } from "../_shared/expo-push.ts";
import { resolveServiceKey } from "../_shared/service-key.ts";
import { listActiveOrgs, type OrgListClient } from "../_shared/orgs.ts";
import { logError, logInfo } from "../_shared/log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SECRET_KEY = resolveServiceKey();
// Optional: Expo accepts unauthenticated sends unless the project requires
// an access token.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") || undefined;
// Inside the 120 s pg_net timeout the job's migration sets, so the caller
// records the response. An announcement not yet attempted by then is left
// for a later firing.
const DEADLINE_MS = 110_000;

Deno.serve(serviceKeyCallerOnly(async () => {
  try {
    const startedAt = Date.now();
    const remainingMs = () => DEADLINE_MS - (Date.now() - startedAt);
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
    // Cast: a structural check of the full client trips TS2589 (excessively
    // deep instantiation), as in send-event-reminders.
    const orgs = await listActiveOrgs(supabase as unknown as OrgListClient);
    const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
      accessToken: EXPO_ACCESS_TOKEN,
      remainingMs,
    });
    const run = await runAnnouncementPushes(supabase as unknown as AnnouncementPushesClient, orgs, {
      now: new Date(startedAt),
      pusher,
      remainingMs,
    });
    await pusher.finish();

    // A receipt error is only known after finish(), so it is not in run.
    const pushesFailed = pusher.totals.failed > 0 || pusher.totals.unknown > 0;
    // One line at most, and none for a firing that did nothing.
    if (run.announcements > 0 || run.failed.length > 0 || run.failedItems.length > 0 || pushesFailed) {
      logInfo("announcement push run", {
        route: "send-announcement-pushes",
        ids: {
          announcements: run.announcements,
          pushed: pusher.totals.sent,
          pushesFailed: pusher.totals.failed,
          pushesUnconfirmed: pusher.totals.unknown,
          phonesForgotten: pusher.totals.forgotten,
          orgsFailed: run.failed.length,
          announcementsFailed: run.failedItems.length,
        },
      });
    }
    return new Response(JSON.stringify({ ...run, pushes: pusher.totals }), {
      status: run.failed.length > 0 || run.failedItems.length > 0 || pushesFailed ? 500 : 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    logError("announcement push run aborted before completion", err, { route: "send-announcement-pushes" });
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}));
