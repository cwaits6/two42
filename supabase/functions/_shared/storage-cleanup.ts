// Removes the stored files storage_cleanup_pending lists, one church at a time.
// delete_person() and the triggers that run when a conversation, a report, an
// event or a PDF of a team's page is deleted, or an event's cover photo changes, write a row for each file
// nobody can use any more, in the same transaction, and a row goes only once
// Storage confirms its file removed. The
// job runs on the service key, so the org_id predicate on each chain is the
// tenant boundary, bound to an id from listSweepOrgs(), and a key outside that
// church's prefix for its bucket is never sent to Storage.
//
// Deliberately free of any @supabase/supabase-js import so it can be unit
// tested offline against the structural types below.

import { chunk } from "./chunk.ts";
import { logError, logInfo, stepOf } from "./log.ts";

/** Storage removes at most this many keys in one call. */
export const REMOVE_BATCH = 1000;
/** Batches one church gets per bucket per run, so a backlog can't take the whole run. */
export const MAX_BATCHES = 10;
/** Each bucket the sweep empties, and the kind every key in it has after the church's id. */
export const SWEPT_BUCKETS = [
  { bucket: "message-photos", kind: "messages" },
  { bucket: "report-photos", kind: "reports" },
  { bucket: "event-images", kind: "events" },
  { bucket: "team-files", kind: "teams" },
] as const;

export type SweptBucket = (typeof SWEPT_BUCKETS)[number]["bucket"];
/** Keys per delete of pending rows: they travel in the query string. */
const CLEAR_BATCH = 100;

type QueryError = { message: string } | null;

export interface PendingReadChain extends PromiseLike<{ data: Array<{ object_key: string }> | null; error: QueryError }> {
  eq(column: string, value: string): PendingReadChain;
  order(column: string): PendingReadChain;
  limit(count: number): PendingReadChain;
}

export interface PendingDeleteChain extends PromiseLike<{ count: number | null; error: QueryError }> {
  eq(column: string, value: string): PendingDeleteChain;
  in(column: string, values: string[]): PendingDeleteChain;
}

/** The narrow slice of the Supabase client this module needs. */
export interface StorageCleanupClient {
  from(table: "storage_cleanup_pending"): {
    select(columns: string): PendingReadChain;
    delete(options: { count: "exact" }): PendingDeleteChain;
  };
  rpc(
    fn: "storage_cleanup_pending_settle",
    args: { _org_id: string },
  ): PromiseLike<{ data: number | null; error: QueryError }>;
  storage: {
    from(bucket: SweptBucket): {
      remove(keys: string[]): PromiseLike<{ data: Array<{ name: string }> | null; error: QueryError }>;
    };
  };
}

export interface SweepOrgListClient {
  from(table: "organizations"): {
    select(columns: "id"): {
      order(column: "id"): PromiseLike<{ data: Array<{ id: string }> | null; error: QueryError }>;
    };
  };
}

/**
 * Every church, suspended ones included: a suspension pauses what a church
 * sends, never the removal of files nobody can use. Throws on failure, so an
 * error never looks like a run with nothing to do.
 */
export async function listSweepOrgs(client: SweepOrgListClient): Promise<string[]> {
  const { data, error } = await client.from("organizations").select("id").order("id");
  if (error) logError("organizations query failed", error, { step: stepOf("storage sweep orgs") });
  if (error) throw new Error(`Failed to list organizations: ${error.message}`);
  return (data ?? []).map((org) => org.id);
}

export interface OrgSweepResult {
  orgId: string;
  /** Files Storage confirmed removed. */
  removed: number;
  /** Rows whose file someone else had already removed. */
  settled: number;
  failures: Array<{ step: string; error: string }>;
}

export async function sweepOrgStorage(client: StorageCleanupClient, orgId: string): Promise<OrgSweepResult> {
  const result: OrgSweepResult = { orgId, removed: 0, settled: 0, failures: [] };
  const fail = (step: string, error: { message: string }) => {
    logError("storage cleanup failed", error, { step: stepOf(step), ids: { org: orgId } });
    result.failures.push({ step, error: error.message });
  };

  const settled = await client.rpc("storage_cleanup_pending_settle", { _org_id: orgId });
  // The settle is what clears a key that holds a newer file, so nothing is
  // removed for a church whose settle didn't run.
  if (settled.error) {
    fail("storage_cleanup_pending_settle", settled.error);
    return result;
  }
  if (settled.data === null) {
    fail("storage_cleanup_pending_settle", { message: "the settle returned no count" });
    return result;
  }
  result.settled = settled.data;

  for (const { bucket, kind } of SWEPT_BUCKETS) {
    const prefix = `${orgId}/${kind}/`;
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      if (!(await sweepBatch(bucket, prefix))) break;
    }
  }
  return result;

  /** One batch of one bucket; false once there is nothing more this run can do there. */
  async function sweepBatch(bucket: SweptBucket, prefix: string): Promise<boolean> {
    const { data, error } = await client
      .from("storage_cleanup_pending")
      .select("object_key")
      .eq("org_id", orgId)
      .eq("bucket", bucket)
      .order("created_at")
      .limit(REMOVE_BATCH);
    if (error) {
      fail(`${bucket} pending read`, error);
      return false;
    }
    const keys = (data ?? []).map((row) => row.object_key);
    if (keys.length === 0) return false;

    const allowed = keys.filter((key) => key.startsWith(prefix));
    if (allowed.length < keys.length) {
      fail(`${bucket} pending read`, { message: `${keys.length - allowed.length} keys outside the church's prefix` });
    }
    if (allowed.length === 0) return false;

    // org-anchor: storage objects carry no org_id; every key was checked against orgId's prefix above.
    const removal = await client.storage.from(bucket).remove(allowed);
    if (removal.error) {
      fail(`${bucket} remove`, removal.error);
      return false;
    }
    const asked = new Set(allowed);
    const confirmed = (removal.data ?? []).map((object) => object.name).filter((name) => asked.has(name));
    result.removed += confirmed.length;

    for (const part of chunk(confirmed, CLEAR_BATCH)) {
      const cleared = await client
        .from("storage_cleanup_pending")
        .delete({ count: "exact" })
        .eq("org_id", orgId)
        .eq("bucket", bucket)
        .in("object_key", part);
      if (cleared.error) {
        fail(`${bucket} pending delete`, cleared.error);
        return false;
      }
    }

    // A batch that confirmed nothing would be read again unchanged; the next
    // run's settle clears any of these whose file is already gone.
    return confirmed.length > 0 && keys.length === REMOVE_BATCH;
  }
}

/** Runs each church in turn and logs ids and counts only, never a key. */
export async function sweepOrgsStorage(client: StorageCleanupClient, orgIds: string[]): Promise<OrgSweepResult[]> {
  const results: OrgSweepResult[] = [];
  for (const orgId of orgIds) {
    const result = await sweepOrgStorage(client, orgId);
    logInfo("stored files removed", { ids: { org: orgId, removed: result.removed, settled: result.settled } });
    results.push(result);
  }
  return results;
}

/** The response's storage part. Any failure makes the run a 500. */
export function summarizeStorageSweep(results: OrgSweepResult[]): {
  removed: number;
  settled: number;
  failed: Array<{ org: string; step: string; error: string }>;
} {
  return {
    removed: results.reduce((n, result) => n + result.removed, 0),
    settled: results.reduce((n, result) => n + result.settled, 0),
    failed: results.flatMap((result) => result.failures.map((failure) => ({ org: result.orgId, ...failure }))),
  };
}
