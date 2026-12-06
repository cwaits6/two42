import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: unknown };
type Call = { table: string; op: "select" | "insert" | "delete"; payload?: unknown; filters: unknown[][] };

const calls: Call[] = [];
const rpcCalls: { name: string; args: unknown }[] = [];
const user = { value: { id: "leader" } as { id: string } | null };
const orgId = { value: "org-a" as string | null };
const GROUP = "11111111-1111-4111-8111-111111111111";
let groupRow: Result = { data: { id: GROUP, org_id: "org-a" }, error: null };
let startResult: Result = { data: null, error: null };
let rpcResult: Result = { data: null, error: null };
// Answers for successive rpc calls; rpcResult answers once it is empty.
const rpcQueue: Result[] = [];
const createUser = vi.fn();

const requestClient = {
  auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
  from(table: string) {
    const call: Call = { table, op: "select", filters: [] };
    const builder = {
      select: () => builder,
      insert(payload: unknown) {
        call.op = "insert";
        call.payload = payload;
        return builder;
      },
      delete() {
        call.op = "delete";
        return builder;
      },
      eq: (...args: unknown[]) => (call.filters.push(["eq", ...args]), builder),
      maybeSingle: () => builder,
      then(resolve: (v: Result) => unknown) {
        calls.push(call);
        const result =
          table === "groups" ? groupRow : call.op === "insert" ? startResult : { data: null, error: null };
        return Promise.resolve(result).then(resolve);
      },
    };
    return builder;
  },
  rpc(name: string, args: unknown) {
    rpcCalls.push({ name, args });
    return Promise.resolve(rpcQueue.shift() ?? rpcResult);
  },
};

const createServiceClient = vi.fn(() => Promise.resolve({ auth: { admin: { createUser } } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve(requestClient),
  createServiceClient: () => createServiceClient(),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve(orgId.value) }));
const logError = vi.fn();
const logWarn = vi.fn();
vi.mock("@/lib/log", () => ({
  logError: (...args: unknown[]) => logError(...args),
  logWarn: (...args: unknown[]) => logWarn(...args),
}));

const { POST } = await import("@/app/api/groups/[groupId]/members/without-account/route");

const add = (body: unknown, groupId = GROUP) =>
  POST(new Request("https://two42.example", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ groupId }),
  });

const NAME = { firstName: " Nora ", lastName: "Nolan" };
const starts = () => calls.filter((c) => c.table === "member_without_account_adds" && c.op === "insert");
const withdrawals = () => calls.filter((c) => c.table === "member_without_account_adds" && c.op === "delete");

beforeEach(() => {
  calls.length = 0;
  rpcCalls.length = 0;
  rpcQueue.length = 0;
  user.value = { id: "leader" };
  orgId.value = "org-a";
  groupRow = { data: { id: GROUP, org_id: "org-a" }, error: null };
  startResult = { data: null, error: null };
  rpcResult = { data: null, error: null };
  createUser.mockReset().mockResolvedValue({ data: {}, error: null });
  createServiceClient.mockClear();
  logError.mockReset();
  logWarn.mockReset();
});

describe("POST /api/groups/[groupId]/members/without-account", () => {
  it("refuses a request with no session", async () => {
    user.value = null;
    const res = await add(NAME);
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    [{ firstName: " ", lastName: "Nolan" }, "firstName"],
    [{ firstName: "Nora" }, "lastName"],
    [{ firstName: "N".repeat(101), lastName: "Nolan" }, "firstName"],
    [{ ...NAME, email: "not-an-address" }, "email"],
    [{ ...NAME, phone: "12" }, "phone"],
  ])("answers 400 naming the field for %j", async (body, field) => {
    const res = await add(body);
    expect(res.status).toBe(400);
    expect((await res.json()).field).toBe(field);
    expect(starts()).toEqual([]);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it("answers 404 for a group the caller cannot read, and for an id that is not one", async () => {
    groupRow = { data: null, error: null };
    expect((await add(NAME)).status).toBe(404);
    expect((await add(NAME, "nope")).status).toBe(404);
    expect(starts()).toEqual([]);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it("reads the group inside the caller's own church", async () => {
    await add(NAME);
    const lookup = calls.find((c) => c.table === "groups");
    expect(lookup?.filters).toEqual([
      ["eq", "id", GROUP],
      ["eq", "org_id", "org-a"],
    ]);
  });

  it("answers 403 and creates nobody when RLS refuses the add", async () => {
    startResult = { data: null, error: { code: "42501" } };
    const res = await add(NAME);
    expect(res.status).toBe(403);
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
  });

  it("starts the add as the caller with the group's org, then creates a person who cannot sign in", async () => {
    const res = await add(NAME);
    expect(res.status).toBe(200);
    const { id } = await res.json();

    expect(starts()).toHaveLength(1);
    expect(starts()[0].payload).toEqual({
      id,
      org_id: "org-a",
      group_id: GROUP,
      first_name: "Nora",
      last_name: "Nolan",
      created_by: "leader",
    });

    expect(createUser).toHaveBeenCalledTimes(1);
    const args = createUser.mock.calls[0][0];
    expect(Object.keys(args).sort()).toEqual(["ban_duration", "email", "email_confirm", "id"]);
    expect(args.id).toBe(id);
    expect(args.email).toMatch(/^no-login-[0-9a-f-]{36}@no-login\.invalid$/);
    expect(args.email).not.toContain(id);
    expect(args.email_confirm).toBe(true);
    expect(args.ban_duration).toBe("876000h");

    expect(rpcCalls).toEqual([]);
    expect(withdrawals()).toEqual([]);
  });

  it("withdraws the add when the person cannot be created", async () => {
    createUser.mockResolvedValue({ data: null, error: { code: "unexpected_failure" } });
    const res = await add(NAME);
    expect(res.status).toBe(500);
    expect((await res.json()).id).toBeUndefined();
    expect(withdrawals()).toHaveLength(1);
    expect(withdrawals()[0].filters).toEqual([
      ["eq", "id", (starts()[0].payload as { id: string }).id],
      ["eq", "org_id", "org-a"],
    ]);
    expect(rpcCalls).toEqual([]);
  });

  it("saves an email and phone through the group's own function", async () => {
    const res = await add({ ...NAME, email: " nora@example.test ", phone: "(212) 555-0142" });
    const { id, field } = await res.json();
    expect(field).toBeUndefined();
    expect(rpcCalls).toEqual([
      {
        name: "group_member_without_account_update",
        args: {
          _group_id: GROUP,
          _profile_id: id,
          _first_name: "Nora",
          _last_name: "Nolan",
          _email: "nora@example.test",
          _phone: "+12125550142",
        },
      },
    ]);
  });

  it("keeps the member and says so when the email is already in use", async () => {
    rpcResult = { data: null, error: { code: "NA003" } };
    const res = await add({ ...NAME, email: "taken@example.test" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toEqual(expect.any(String));
    expect(body.field).toBe("email");
    expect(body.error).toBe("Someone in this church already uses that email.");
    expect(withdrawals()).toEqual([]);
  });

  it("saves the phone on its own when only the email is refused", async () => {
    rpcQueue.push({ data: null, error: { code: "NA003" } });
    const res = await add({ ...NAME, email: "taken@example.test", phone: "(212) 555-0142" });
    const body = await res.json();
    expect(body.field).toBe("email");
    expect(body.error).toBe("Someone in this church already uses that email.");
    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls[1].args).toMatchObject({ _email: "", _phone: expect.stringMatching(/2125550142$/) });
  });

  it("keeps the member when saving the contact details fails another way", async () => {
    rpcResult = { data: null, error: { code: "XX000" } };
    const res = await add({ ...NAME, phone: "(212) 555-0142" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.id).toEqual(expect.any(String));
    expect(body.field).toBe("phone");
    expect(logError).toHaveBeenCalled();
  });

  it("never logs what the person typed", async () => {
    createUser.mockResolvedValue({ data: null, error: { code: "unexpected_failure" } });
    await add({ ...NAME, email: "nora@example.test" });
    const logged = JSON.stringify(logError.mock.calls.map(([what, , context]) => [what, context]));
    expect(logged).not.toContain("Nora");
    expect(logged).not.toContain("nora@example.test");
  });
});
