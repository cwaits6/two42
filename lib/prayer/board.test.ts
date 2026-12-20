import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptBody } from "./crypto";
import { testKeys } from "./testKeys";

const ORG = "11111111-1111-4111-8111-111111111111";
const GROUP = "22222222-2222-4222-8222-222222222222";
const ME = "a0000000-0000-4000-8000-000000000001";
const BLOCKED = "a0000000-0000-4000-8000-000000000002";
const OTHER = "a0000000-0000-4000-8000-000000000003";
const REQUEST = "b0000000-0000-4000-8000-000000000001";
const keys = testKeys();

let wall: Record<string, unknown>[];
let blocked: { blocked_id: string }[];
let churchAdmin: boolean;
let serviceRows: Record<string, unknown>[];
const filters: [string, string, string, unknown][] = [];

function privateComment(id: string, writer: string) {
  return {
    id,
    request_id: REQUEST,
    body_ciphertext: encryptBody(keys, ORG, id, `from ${writer}`),
    only_asker: true,
    hide_name: false,
    writer_id: writer,
    writer_hash: null,
    created_at: "2026-01-01T00:00:00Z",
  };
}

/** A chain that resolves to `rows` however it is built; a range past the first page reads empty. */
function chain(source: string, table: string, rows: () => unknown[]) {
  let offset = 0;
  const c: Record<string, unknown> = {};
  for (const method of ["select", "in", "or", "is", "order", "returns"]) c[method] = () => c;
  c.eq = (column: string, value: unknown) => {
    filters.push([source, table, column, value]);
    return c;
  };
  c.range = (from: number) => {
    offset = from;
    return c;
  };
  c.then = (resolve: (v: unknown) => void) => resolve({ data: offset === 0 ? rows() : [], error: null });
  return c;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) =>
      chain("request", table, () =>
        table === "prayer_wall" ? wall : table === "blocked_people" ? blocked : table === "profiles" ? [] : [],
      ),
    rpc: async (name: string) => ({ data: name === "is_admin" ? churchAdmin : null, error: null }),
  }),
  createServiceClient: async () => ({ from: (table: string) => chain("service", table, () => serviceRows) }),
}));

const { readPrayerBoard } = await import("./board");

const read = async () => {
  const board = await readPrayerBoard({ orgId: ORG, groupId: GROUP, viewerId: ME, keys });
  if (board === "failed") throw new Error("failed");
  return (board.comments?.[REQUEST] ?? []).map((c) => c.body);
};

beforeEach(() => {
  // The viewer asked this anonymous request, so its private comments are read on the service key.
  wall = [
    {
      id: REQUEST,
      org_id: ORG,
      group_id: GROUP,
      body: "Pray for us",
      body_ciphertext: null,
      is_anonymous: true,
      author_hash: null,
      mine: true,
      can_moderate: false,
      audience: "group",
      created_at: "2026-01-01T00:00:00Z",
    },
  ];
  blocked = [{ blocked_id: BLOCKED }];
  churchAdmin = false;
  serviceRows = [privateComment("c0000000-0000-4000-8000-000000000001", BLOCKED), privateComment("c0000000-0000-4000-8000-000000000002", OTHER)];
  filters.length = 0;
});

describe("readPrayerBoard", () => {
  it("leaves out a private comment by someone the viewer blocked from the service-key read", async () => {
    expect(await read()).toEqual([`from ${OTHER}`]);
    expect(filters).toContainEqual(["request", "blocked_people", "org_id", ORG]);
    expect(filters).toContainEqual(["request", "blocked_people", "blocker_id", ME]);
  });

  it("keeps it for someone who looks after the request, and for a church admin", async () => {
    wall[0].can_moderate = true;
    expect(await read()).toHaveLength(2);
    wall[0].can_moderate = false;
    churchAdmin = true;
    expect(await read()).toHaveLength(2);
  });

  it("keeps it once the viewer unblocks them", async () => {
    blocked = [];
    expect(await read()).toHaveLength(2);
  });
});
