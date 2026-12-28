// The storage sweep against an in-memory pending table and bucket: each test
// asserts which rows and files survive, across churches and failures.

import { assertEquals } from "jsr:@std/assert@1";
import { logged } from "./logged.ts";
import {
  MAX_BATCHES,
  REMOVE_BATCH,
  listSweepOrgs,
  type StorageCleanupClient,
  summarizeStorageSweep,
  type SweepOrgListClient,
  sweepOrgStorage,
  sweepOrgsStorage,
} from "../_shared/storage-cleanup.ts";

const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER_ORG = "22222222-2222-2222-2222-222222222222";

interface Row {
  org_id: string;
  bucket: string;
  object_key: string;
  created_at: string;
}

interface FakeOptions {
  failSettle?: boolean;
  failRead?: boolean;
  failRemove?: boolean;
  failClear?: boolean;
  /** Keys Storage silently doesn't remove. */
  stuck?: readonly string[];
}

function key(org: string, n: number): string {
  return `${org}/messages/c/${String(n).padStart(5, "0")}.jpg`;
}

function reportKey(org: string, n: number): string {
  return `${org}/reports/r/${n}.jpg`;
}

function fake(rows: Row[], files: Set<string>, options: FakeOptions = {}) {
  const removeCalls: string[][] = [];
  const removeBuckets: string[] = [];
  const filtersSeen: string[][] = [];

  function readChain() {
    const filters: Array<[string, string]> = [];
    let limit = Infinity;
    const chain = {
      eq(column: string, value: string) {
        filters.push([column, value]);
        return chain;
      },
      order() {
        return chain;
      },
      limit(count: number) {
        limit = count;
        return chain;
      },
      then<T>(resolve: (value: { data: Array<{ object_key: string }> | null; error: { message: string } | null }) => T) {
        filtersSeen.push(filters.map(([c, v]) => `${c}=${v}`));
        if (options.failRead) return Promise.resolve(resolve({ data: null, error: { message: "read refused" } }));
        const data = rows
          .filter((row) => filters.every(([c, v]) => row[c as keyof Row] === v))
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .slice(0, limit)
          .map((row) => ({ object_key: row.object_key }));
        return Promise.resolve(resolve({ data, error: null }));
      },
    };
    return chain;
  }

  function deleteChain() {
    const filters: Array<[string, string]> = [];
    let keys: string[] = [];
    const chain = {
      eq(column: string, value: string) {
        filters.push([column, value]);
        return chain;
      },
      in(_column: string, values: string[]) {
        keys = values;
        return chain;
      },
      then<T>(resolve: (value: { count: number | null; error: { message: string } | null }) => T) {
        filtersSeen.push(filters.map(([c, v]) => `${c}=${v}`));
        if (options.failClear) return Promise.resolve(resolve({ count: null, error: { message: "delete refused" } }));
        const wanted = new Set(keys);
        const doomed = new Set(rows.filter((row) =>
          filters.every(([c, v]) => row[c as keyof Row] === v) && wanted.has(row.object_key)
        ));
        const kept = rows.filter((row) => !doomed.has(row));
        rows.length = 0;
        rows.push(...kept);
        return Promise.resolve(resolve({ count: doomed.size, error: null }));
      },
    };
    return chain;
  }

  const client: StorageCleanupClient = {
    from: () => ({ select: () => readChain(), delete: () => deleteChain() }),
    rpc: (_fn, { _org_id }) => {
      if (options.failSettle) return Promise.resolve({ data: null, error: { message: "settle refused" } });
      const gone = rows.filter((row) => row.org_id === _org_id && !files.has(row.object_key));
      for (const row of gone) rows.splice(rows.indexOf(row), 1);
      return Promise.resolve({ data: gone.length, error: null });
    },
    storage: {
      from: (bucket) => ({
        remove: (keys: string[]) => {
          removeCalls.push(keys);
          removeBuckets.push(bucket);
          if (options.failRemove) return Promise.resolve({ data: null, error: { message: "storage down" } });
          const removed = keys.filter((k) => files.has(k) && !options.stuck?.includes(k));
          for (const k of removed) files.delete(k);
          return Promise.resolve({ data: removed.map((name) => ({ name })), error: null });
        },
      }),
    },
  };
  return { client, removeCalls, removeBuckets, filtersSeen };
}

function pendingReports(org: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    org_id: org,
    bucket: "report-photos",
    object_key: reportKey(org, i),
    created_at: `2026-12-02T00:00:0${i}.000000Z`,
  }));
}

function pending(org: string, count: number, from = 0): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    org_id: org,
    bucket: "message-photos",
    object_key: key(org, from + i),
    created_at: `2026-12-01T00:00:${String(i % 60).padStart(2, "0")}.${String(i).padStart(6, "0")}Z`,
  }));
}

Deno.test("removes a church's pending files and clears their rows, leaving another church's", async () => {
  const rows = [...pending(ORG, 3), ...pending(OTHER_ORG, 2)];
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls, filtersSeen } = fake(rows, files);
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(result, { orgId: ORG, removed: 3, settled: 0, failures: [] });
  assertEquals(removeCalls, [[key(ORG, 0), key(ORG, 1), key(ORG, 2)]]);
  assertEquals(rows.map((row) => row.org_id), [OTHER_ORG, OTHER_ORG]);
  assertEquals([...files].sort(), [key(OTHER_ORG, 0), key(OTHER_ORG, 1)]);
  // A read of each bucket, then the delete for the one that had files.
  assertEquals(filtersSeen, [
    [`org_id=${ORG}`, "bucket=message-photos"],
    [`org_id=${ORG}`, "bucket=message-photos"],
    [`org_id=${ORG}`, "bucket=report-photos"],
    [`org_id=${ORG}`, "bucket=event-images"],
    [`org_id=${ORG}`, "bucket=team-files"],
  ]);
});

Deno.test("removes a church's pending report photos from their own bucket, leaving another church's", async () => {
  const rows = [...pending(ORG, 1), ...pendingReports(ORG, 2), ...pendingReports(OTHER_ORG, 1)];
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls, removeBuckets, filtersSeen } = fake(rows, files);
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(result, { orgId: ORG, removed: 3, settled: 0, failures: [] });
  assertEquals(removeBuckets, ["message-photos", "report-photos"]);
  assertEquals(removeCalls, [[key(ORG, 0)], [reportKey(ORG, 0), reportKey(ORG, 1)]]);
  assertEquals(rows.map((row) => row.object_key), [reportKey(OTHER_ORG, 0)]);
  assertEquals([...files], [reportKey(OTHER_ORG, 0)]);
  assertEquals(filtersSeen, [
    [`org_id=${ORG}`, "bucket=message-photos"],
    [`org_id=${ORG}`, "bucket=message-photos"],
    [`org_id=${ORG}`, "bucket=report-photos"],
    [`org_id=${ORG}`, "bucket=report-photos"],
    [`org_id=${ORG}`, "bucket=event-images"],
    [`org_id=${ORG}`, "bucket=team-files"],
  ]);
});

Deno.test("removes a church's pending event photos, and never a key outside its events prefix", async () => {
  const keyOf = (org: string, kind: string) => `${org}/${kind}/e/a.jpg`;
  const rows: Row[] = [keyOf(ORG, "events"), keyOf(ORG, "profiles"), keyOf(OTHER_ORG, "events")].map((object_key, i) => ({
    org_id: ORG,
    bucket: "event-images",
    object_key,
    created_at: `2026-12-02T00:00:0${i}.000000Z`,
  }));
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls, removeBuckets } = fake(rows, files);
  let result = { removed: 0, failures: [] as Array<{ step: string; error: string }> };
  await logged(async () => {
    result = await sweepOrgStorage(client, ORG);
  });
  assertEquals(removeBuckets, ["event-images"]);
  assertEquals(removeCalls, [[keyOf(ORG, "events")]]);
  assertEquals(result.failures, [{ step: "event-images pending read", error: "2 keys outside the church's prefix" }]);
  assertEquals([...files], [keyOf(ORG, "profiles"), keyOf(OTHER_ORG, "events")]);
});

Deno.test("removes a church's pending team PDFs, and never a key outside its teams prefix", async () => {
  const keyOf = (org: string, kind: string) => `${org}/${kind}/t/a.pdf`;
  const rows: Row[] = [keyOf(ORG, "teams"), keyOf(ORG, "events"), keyOf(OTHER_ORG, "teams")].map((object_key, i) => ({
    org_id: ORG,
    bucket: "team-files",
    object_key,
    created_at: `2026-12-02T00:00:0${i}.000000Z`,
  }));
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls, removeBuckets } = fake(rows, files);
  await logged(() => sweepOrgStorage(client, ORG));
  assertEquals(removeBuckets, ["team-files"]);
  assertEquals(removeCalls, [[keyOf(ORG, "teams")]]);
  assertEquals([...files], [keyOf(ORG, "events"), keyOf(OTHER_ORG, "teams")]);
});

Deno.test("never sends Storage a report-photos key outside the church's reports prefix", async () => {
  const [mine, wrongKind, wrongOrg] = pendingReports(ORG, 3);
  wrongKind.object_key = `${ORG}/messages/c/y.jpg`;
  wrongOrg.object_key = `${OTHER_ORG}/reports/r/z.jpg`;
  const rows = [mine, wrongKind, wrongOrg];
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls, removeBuckets } = fake(rows, files);
  let failures: Array<{ step: string; error: string }> = [];
  const lines = await logged(async () => {
    failures = (await sweepOrgStorage(client, ORG)).failures;
  });
  assertEquals(failures, [{ step: "report-photos pending read", error: "2 keys outside the church's prefix" }]);
  assertEquals(removeBuckets, ["report-photos"]);
  assertEquals(removeCalls, [[reportKey(ORG, 0)]]);
  assertEquals([...files].sort(), [`${ORG}/messages/c/y.jpg`, `${OTHER_ORG}/reports/r/z.jpg`].sort());
  assertEquals(rows.length, 2);
  assertEquals(/y\.jpg|z\.jpg/.test(JSON.stringify(lines)), false);
});

Deno.test("MAX_BATCHES is per bucket: a message photo backlog doesn't hold back report photos", async () => {
  const rows = [...pending(ORG, (MAX_BATCHES + 1) * REMOVE_BATCH), ...pendingReports(ORG, 2)];
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeBuckets } = fake(rows, files);
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(removeBuckets.filter((bucket) => bucket === "message-photos").length, MAX_BATCHES);
  assertEquals(removeBuckets.filter((bucket) => bucket === "report-photos").length, 1);
  assertEquals(result.removed, MAX_BATCHES * REMOVE_BATCH + 2);
  assertEquals(rows.every((row) => row.bucket === "message-photos"), true);
});

Deno.test("a failed removal in one bucket is reported by its name, and the other bucket still runs", async () => {
  const rows = [...pending(ORG, 1), ...pendingReports(ORG, 1)];
  const files = new Set(rows.map((row) => row.object_key));
  const { client } = fake(rows, files, { stuck: [] });
  const failing: StorageCleanupClient = {
    ...client,
    storage: {
      from: (bucket) =>
        bucket === "message-photos"
          ? { remove: () => Promise.resolve({ data: null, error: { message: "storage down" } }) }
          : client.storage.from(bucket),
    },
  };
  const result = await sweepOrgStorage(failing, ORG);
  assertEquals(result.failures, [{ step: "message-photos remove", error: "storage down" }]);
  assertEquals(result.removed, 1);
  assertEquals(rows.map((row) => row.bucket), ["message-photos"]);
});

Deno.test("settles rows whose file is already gone before removing", async () => {
  const rows = pending(ORG, 3);
  const files = new Set([key(ORG, 2)]);
  const { client, removeCalls } = fake(rows, files);
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(result, { orgId: ORG, removed: 1, settled: 2, failures: [] });
  assertEquals(removeCalls, [[key(ORG, 2)]]);
  assertEquals(rows, []);
});

Deno.test("removes at most 1,000 keys per call", async () => {
  const rows = pending(ORG, 2 * REMOVE_BATCH + 7);
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls } = fake(rows, files);
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(result.removed, 2 * REMOVE_BATCH + 7);
  assertEquals(removeCalls.map((call) => call.length), [REMOVE_BATCH, REMOVE_BATCH, 7]);
  assertEquals(rows, []);
});

Deno.test("stops after MAX_BATCHES, leaving the rest for the next run", async () => {
  const rows = pending(ORG, (MAX_BATCHES + 1) * REMOVE_BATCH);
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls } = fake(rows, files);
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(removeCalls.length, MAX_BATCHES);
  assertEquals(result.removed, MAX_BATCHES * REMOVE_BATCH);
  assertEquals(rows.length, REMOVE_BATCH);
});

Deno.test("keeps the row of a file Storage didn't confirm removed, and stops rather than reread it", async () => {
  const rows = pending(ORG, 2);
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls } = fake(rows, files, { stuck: [key(ORG, 0)] });
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(result.removed, 1);
  assertEquals(removeCalls.length, 1);
  assertEquals(rows.map((row) => row.object_key), [key(ORG, 0)]);
});

Deno.test("never sends Storage a key outside the church's messages prefix", async () => {
  const rows = [...pending(ORG, 1), { ...pending(ORG, 1, 1)[0], object_key: `${OTHER_ORG}/messages/c/x.jpg` }];
  const files = new Set(rows.map((row) => row.object_key));
  const { client, removeCalls } = fake(rows, files);
  let failures = -1;
  const lines = await logged(async () => {
    failures = (await sweepOrgStorage(client, ORG)).failures.length;
  });
  assertEquals(failures, 1);
  assertEquals(removeCalls, [[key(ORG, 0)]]);
  assertEquals(files.has(`${OTHER_ORG}/messages/c/x.jpg`), true);
  assertEquals(JSON.stringify(lines).includes("x.jpg"), false);
});

Deno.test("a failed removal keeps every row and is reported", async () => {
  const rows = pending(ORG, 2);
  const files = new Set(rows.map((row) => row.object_key));
  const { client } = fake(rows, files, { failRemove: true });
  const result = await sweepOrgStorage(client, ORG);
  assertEquals(result.failures, [{ step: "message-photos remove", error: "storage down" }]);
  assertEquals(rows.length, 2);
});

Deno.test("a failed settle is reported and nothing of that church is removed, while the next church still runs", async () => {
  const rows = [...pending(ORG, 1), ...pending(OTHER_ORG, 1)];
  const files = new Set(rows.map((row) => row.object_key));
  const failing = fake(rows, files, { failSettle: true });
  const result = await sweepOrgStorage(failing.client, ORG);
  assertEquals(result.removed, 0);
  assertEquals(result.failures.map((failure) => failure.step), ["storage_cleanup_pending_settle"]);
  assertEquals(failing.removeCalls, []);
  assertEquals(files.size, 2);
  assertEquals(rows.length, 2);

  const other = await sweepOrgStorage(fake(rows, files).client, OTHER_ORG);
  assertEquals(other.removed, 1);
  assertEquals(rows.map((row) => row.org_id), [ORG]);
});

Deno.test("a failed read or row delete is reported", async () => {
  const readRows = pending(ORG, 1);
  const read = await sweepOrgStorage(fake(readRows, new Set(readRows.map((r) => r.object_key)), { failRead: true }).client, ORG);
  assertEquals(read.failures.map((failure) => failure.step), ["message-photos pending read", "report-photos pending read", "event-images pending read", "team-files pending read"]);
  const clearRows = pending(ORG, 1);
  const clear = await sweepOrgStorage(fake(clearRows, new Set(clearRows.map((r) => r.object_key)), { failClear: true }).client, ORG);
  assertEquals(clear.removed, 1);
  assertEquals(clear.failures.map((failure) => failure.step), ["message-photos pending delete"]);
  assertEquals(clearRows.length, 1);
});

Deno.test("runs each church and summarizes, with any failure listed", async () => {
  const rows = [...pending(ORG, 1), ...pending(OTHER_ORG, 1)];
  const files = new Set([key(ORG, 0)]);
  const { client } = fake(rows, files);
  const results = await sweepOrgsStorage(client, [ORG, OTHER_ORG]);
  assertEquals(summarizeStorageSweep(results), { removed: 1, settled: 1, failed: [] });
  assertEquals(
    summarizeStorageSweep([{ orgId: ORG, removed: 0, settled: 0, failures: [{ step: "s", error: "e" }] }]),
    { removed: 0, settled: 0, failed: [{ org: ORG, step: "s", error: "e" }] },
  );
});

function orgList(result: { data: Array<{ id: string }> | null; error: { message: string } | null }) {
  const calls: string[] = [];
  const client = {
    from(table: string) {
      calls.push(`from:${table}`);
      return {
        select(columns: string) {
          calls.push(`select:${columns}`);
          return {
            order(column: string) {
              calls.push(`order:${column}`);
              return Promise.resolve(result);
            },
          };
        },
      };
    },
  } as unknown as SweepOrgListClient;
  return { client, calls };
}

Deno.test("the sweep lists every church with no status filter, so a suspended church's files are still removed", async () => {
  const { client, calls } = orgList({ data: [{ id: ORG }, { id: OTHER_ORG }], error: null });
  assertEquals(await listSweepOrgs(client), [ORG, OTHER_ORG]);
  assertEquals(calls, ["from:organizations", "select:id", "order:id"]);
});

Deno.test("a failed church list throws rather than sweeping nothing", async () => {
  const { client } = orgList({ data: null, error: { message: "refused" } });
  let threw = false;
  const lines = await logged(() => listSweepOrgs(client).catch(() => { threw = true; }));
  assertEquals(threw, true);
  assertEquals(lines.length, 1);
});
