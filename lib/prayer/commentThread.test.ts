import { describe, expect, it } from "vitest";
import { authorHash, encryptBody, isAuthor, parsePrayerKeys } from "./crypto";
import { PAGE_SIZE } from "@/lib/supabase/fetchAll";
import {
  authorHashes,
  dropBlockedWriters,
  hashedCommentsOf,
  mergeCommentRows,
  openComments,
  HASH_ONLY_CHUNK,
  readHashOnlyPrivateComments,
  type SealedCommentRow,
} from "./commentThread";
import { newKey, testKeys } from "./testKeys";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const ASKER = "a0000000-0000-4000-8000-000000000001";
const WRITER = "a0000000-0000-4000-8000-000000000002";
const MEMBER = "a0000000-0000-4000-8000-000000000003";
const REQUEST = "b0000000-0000-4000-8000-000000000001";
const keys = testKeys();

function comment(id: string, opts: { privately?: boolean; hidden?: boolean; writer?: string; org?: string } = {}) {
  const writer = opts.writer ?? WRITER;
  const org = opts.org ?? ORG;
  return {
    id,
    request_id: REQUEST,
    body_ciphertext: encryptBody(keys, org, id, `text of ${id}`),
    only_asker: opts.privately ?? false,
    hide_name: opts.hidden ?? false,
    writer_id: opts.hidden ? null : writer,
    writer_hash: opts.hidden ? authorHash(keys, org, id, writer) : null,
    created_at: "2026-01-01T00:00:00Z",
  } satisfies SealedCommentRow;
}

const GROUP = comment("c0000000-0000-4000-8000-000000000001");
const PRIVATE = comment("c0000000-0000-4000-8000-000000000002", { privately: true });
const HIDDEN_PRIVATE = comment("c0000000-0000-4000-8000-000000000003", { privately: true, hidden: true });
const rows = [GROUP, PRIVATE, HIDDEN_PRIVATE];

const view = (viewerId: string, opts: { asked?: boolean; moderates?: boolean } = {}) =>
  openComments(rows, {
    viewerId,
    orgId: ORG,
    keys,
    requests: new Map([[REQUEST, { mine: opts.asked ?? false, can_moderate: opts.moderates ?? false }]]),
  });
const plain = { mine: false, can_moderate: false };
const ids = (opened: ReturnType<typeof view>) => opened.map((c) => c.view.id);

describe("openComments", () => {
  it("shows a private comment to its writer, named or hidden, and to the person who asked", () => {
    expect(ids(view(WRITER))).toEqual([GROUP.id, PRIVATE.id, HIDDEN_PRIVATE.id]);
    // `mine` on the wall row is how an anonymous request's author is recognised by hash.
    expect(ids(view(ASKER, { asked: true }))).toEqual([GROUP.id, PRIVATE.id, HIDDEN_PRIVATE.id]);
  });

  it("shows another member, a moderator or a church admin only the group comment", () => {
    expect(ids(view(MEMBER))).toEqual([GROUP.id]);
    expect(ids(view(MEMBER, { moderates: true }))).toEqual([GROUP.id]);
  });

  it("recognises the hidden-name writer by hash, and gives no writer id for their comment", () => {
    const hidden = view(WRITER).find((c) => c.view.id === HIDDEN_PRIVATE.id)!;
    expect(hidden.view.mine).toBe(true);
    expect(hidden.writerId).toBeNull();
    expect(JSON.stringify(view(ASKER, { asked: true }).map((c) => c.view))).not.toContain(WRITER);
  });

  it("lets the writer, the person who asked and a moderator delete, and no one else", () => {
    const canDelete = (opened: ReturnType<typeof view>) => opened.map((c) => c.view.can_delete);
    expect(canDelete(view(WRITER))).toEqual([true, true, true]);
    expect(canDelete(view(ASKER, { asked: true }))).toEqual([true, true, true]);
    expect(canDelete(view(MEMBER, { moderates: true }))).toEqual([true]);
    expect(canDelete(view(MEMBER))).toEqual([false]);
  });

  it("opens the text, and drops comments on requests the viewer was not given", () => {
    expect(view(MEMBER)[0].view.body).toBe(`text of ${GROUP.id}`);
    expect(openComments(rows, { viewerId: WRITER, orgId: ORG, keys, requests: new Map() })).toEqual([]);
  });

  it("throws when text it may show fails to open, but not for a comment it drops", () => {
    const sealedElsewhere = { ...GROUP, body_ciphertext: PRIVATE.body_ciphertext };
    expect(() => openComments([sealedElsewhere], { viewerId: MEMBER, orgId: ORG, keys, requests: new Map([[REQUEST, plain]]) })).toThrow();
    const brokenPrivate = { ...PRIVATE, body_ciphertext: "v1.x.y.z" };
    expect(() => openComments([brokenPrivate], { viewerId: MEMBER, orgId: ORG, keys, requests: new Map([[REQUEST, plain]]) })).not.toThrow();
  });
});

describe("readHashOnlyPrivateComments", () => {
  function fakeClient() {
    const calls: [string, unknown[]][] = [];
    const chain = {
      from: (...a: unknown[]) => (calls.push(["from", a]), chain),
      select: () => chain,
      eq: (...a: unknown[]) => (calls.push(["eq", a]), chain),
      in: (...a: unknown[]) => (calls.push(["in", a]), chain),
      or: (...a: unknown[]) => (calls.push(["or", a]), chain),
      is: (...a: unknown[]) => (calls.push(["is", a]), chain),
      order: () => chain,
      range: () => chain,
      returns: () => Promise.resolve({ data: [], error: null }),
    };
    return { client: chain as never, calls };
  }

  it("reads private comments only on the requests it was given, in the church it was given", async () => {
    const { client, calls } = fakeClient();
    await readHashOnlyPrivateComments(client, ORG, { requestIds: [REQUEST, "r2"], anonymousRequestIds: ["r2"] });
    expect(calls).toContainEqual(["eq", ["org_id", ORG]]);
    expect(calls).toContainEqual(["eq", ["only_asker", true]]);
    expect(calls).toContainEqual(["in", ["request_id", [REQUEST, "r2"]]]);
    expect(calls).toContainEqual(["or", ["writer_id.is.null,request_id.in.(r2)"]]);
  });

  it("reads only hidden-name ones when no request is anonymous", async () => {
    const { client, calls } = fakeClient();
    await readHashOnlyPrivateComments(client, ORG, { requestIds: [REQUEST], anonymousRequestIds: [] });
    expect(calls).toContainEqual(["is", ["writer_id", null]]);
    expect(calls.some(([name]) => name === "or")).toBe(false);
  });

  it("splits a long wall into bounded reads, each carrying only its own anonymous ids, and merges them", async () => {
    const ids = Array.from({ length: HASH_ONLY_CHUNK * 2 + 1 }, (_, i) => `r${i}`);
    const { client, calls } = fakeClient();
    await readHashOnlyPrivateComments(client, ORG, { requestIds: ids, anonymousRequestIds: ["r0", ids.at(-1)!] });
    const reads = calls.filter(([name, a]) => name === "in" && a[0] === "request_id").map(([, a]) => a[1] as string[]);
    expect(reads).toEqual([ids.slice(0, HASH_ONLY_CHUNK), ids.slice(HASH_ONLY_CHUNK, -1), ids.slice(-1)]);
    expect(calls.filter(([name]) => name === "or")).toEqual([
      ["or", ["writer_id.is.null,request_id.in.(r0)"]],
      ["or", [`writer_id.is.null,request_id.in.(${ids.at(-1)})`]],
    ]);
    expect(calls.filter(([name]) => name === "is")).toEqual([["is", ["writer_id", null]]]);
  });

  it("reads nothing when the wall is empty", async () => {
    const { client, calls } = fakeClient();
    expect(await readHashOnlyPrivateComments(client, ORG, { requestIds: [], anonymousRequestIds: [] })).toEqual({
      data: [],
      error: null,
    });
    expect(calls).toEqual([]);
  });
});

describe("authorHashes", () => {
  it("lists every hash isAuthor accepts for the person, under each configured key", () => {
    const old = testKeys();
    const rotating = parsePrayerKeys({
      PRAYER_BODY_KEY: newKey(),
      PRAYER_AUTHOR_KEY: newKey(),
      PRAYER_AUTHOR_KEY_PREVIOUS: old.author.current.toString("base64"),
    })!;
    const hashes = authorHashes(rotating, ORG, REQUEST, WRITER);
    expect(hashes).toEqual([authorHash(rotating, ORG, REQUEST, WRITER), authorHash(old, ORG, REQUEST, WRITER)]);
    expect(hashes.every((hash) => isAuthor(rotating, ORG, REQUEST, WRITER, hash))).toBe(true);
    expect(hashes.some((hash) => isAuthor(rotating, ORG, REQUEST, MEMBER, hash))).toBe(false);
    expect(authorHashes(keys, ORG, REQUEST, WRITER)).toEqual([authorHash(keys, ORG, REQUEST, WRITER)]);
  });
});

describe("mergeCommentRows", () => {
  it("keeps one of each comment, oldest first", () => {
    const later = { ...PRIVATE, created_at: "2026-01-02T00:00:00Z" };
    expect(mergeCommentRows([later, GROUP], [later, HIDDEN_PRIVATE]).map((c) => c.id)).toEqual([
      GROUP.id,
      HIDDEN_PRIVATE.id,
      later.id,
    ]);
  });
});

describe("hashedCommentsOf", () => {
  function fakeClient(data: SealedCommentRow[]) {
    const filters: [string, unknown][] = [];
    const chain = {
      from: () => chain,
      select: () => chain,
      eq: (c: string, v: unknown) => (filters.push([c, v]), chain),
      is: (c: string, v: unknown) => (filters.push([c, v]), chain),
      gt: (c: string, v: unknown) => (filters.push([c, v]), chain),
      order: () => chain,
      limit: () => chain,
      range: () => chain,
      returns: () => Promise.resolve({ data, error: null }),
    };
    return { client: chain as never, filters };
  }

  it("matches only the person's hidden-name comments, in the church it was given", async () => {
    const theirs = comment("c0000000-0000-4000-8000-000000000010", { hidden: true });
    const someoneElse = comment("c0000000-0000-4000-8000-000000000011", { hidden: true, writer: MEMBER });
    const otherChurch = comment("c0000000-0000-4000-8000-000000000012", { hidden: true, org: OTHER_ORG });
    const { client, filters } = fakeClient([theirs, someoneElse, otherChurch]);
    const { data } = await hashedCommentsOf(client, ORG, WRITER, keys);
    expect(data?.map((c) => c.id)).toEqual([theirs.id]);
    expect(filters).toContainEqual(["org_id", ORG]);
    expect(filters).toContainEqual(["writer_id", null]);
  });

  it("pages by id, so a comment deleted between pages can't hide the next one", async () => {
    const ids = Array.from({ length: PAGE_SIZE + 1 }, (_, i) =>
      `c0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    const table = ids.map((id) => comment(id, { hidden: true, writer: MEMBER }));
    table[PAGE_SIZE] = comment(ids[PAGE_SIZE], { hidden: true });
    let after: string | null = null;
    const chain = {
      from: () => chain,
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      gt: (_c: string, v: string) => ((after = v), chain),
      order: () => chain,
      limit: () => chain,
      returns: () => {
        const page = table.filter((c) => after === null || c.id > after).slice(0, PAGE_SIZE);
        // Someone else's comment on the first page goes while the scan runs.
        if (after === null) table.splice(0, 1);
        return Promise.resolve({ data: page, error: null });
      },
    };
    const { data } = await hashedCommentsOf(chain as never, ORG, WRITER, keys);
    expect(data?.map((c) => c.id)).toEqual([ids[PAGE_SIZE]]);
  });
});

describe("dropBlockedWriters", () => {
  const OTHER = comment("c0000000-0000-4000-8000-000000000004", { privately: true, writer: MEMBER });
  const read = [PRIVATE, HIDDEN_PRIVATE, OTHER];
  const shown = (opts: { blocked?: string[]; moderates?: boolean; churchAdmin?: boolean }) =>
    dropBlockedWriters(read, {
      blocked: new Set(opts.blocked ?? []),
      requests: new Map([[REQUEST, { can_moderate: opts.moderates ?? false }]]),
      churchAdmin: opts.churchAdmin ?? false,
    }).map((c) => c.id);

  it("leaves out a named writer the viewer blocked", () => {
    expect(shown({ blocked: [WRITER] })).toEqual([HIDDEN_PRIVATE.id, OTHER.id]);
  });

  it("never leaves out a hidden-name comment, whose writer only the hash knows", () => {
    expect(shown({ blocked: [WRITER, MEMBER] })).toEqual([HIDDEN_PRIVATE.id]);
  });

  it("leaves everything in for someone who looks after the request, and for a church admin", () => {
    expect(shown({ blocked: [WRITER], moderates: true })).toEqual(read.map((c) => c.id));
    expect(shown({ blocked: [WRITER], churchAdmin: true })).toEqual(read.map((c) => c.id));
  });

  it("leaves everything in when the viewer blocked nobody", () => {
    expect(shown({})).toEqual(read.map((c) => c.id));
  });
});
