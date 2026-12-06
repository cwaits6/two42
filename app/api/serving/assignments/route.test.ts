// Pins what the assignments route answers for each refusal the two definer
// functions raise, and who is emailed: the person newly put on a date, never
// someone already on it and never the leader themselves, with the address
// read scoped to the org the function or the signup row named.
import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClient() }));

const withAddresses = vi.fn();
vi.mock("@/lib/serving/addresses", () => ({
  withAddresses: (...args: unknown[]) => withAddresses(...args),
}));

const notifyAssigned = vi.fn();
vi.mock("@/lib/serving/server", () => ({
  notifyAssigned: (...args: unknown[]) => notifyAssigned(...args),
}));

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { PATCH, POST } = await import("@/app/api/serving/assignments/route");

const LEO = { id: "leo", first_name: "Leo", last_name: "Sampleton", preferred_name: null, suffix: null };
const HENRY = { id: "henry", first_name: "Henry", last_name: "Mockingham", preferred_name: null, suffix: null };

type Result = { data: unknown; error: unknown };

function client(opts: {
  user?: { id: string } | null;
  rpc?: Result;
  signup?: Result;
  calls?: { name: string; args: unknown }[];
}) {
  const rows: Record<string, Result> = {
    teams: { data: { id: "team-1", name: "Greeters", group_id: "group-1" }, error: null },
    profiles: { data: [LEO, HENRY], error: null },
    serving_signups: opts.signup ?? { data: null, error: null },
  };
  return {
    auth: { getUser: async () => ({ data: { user: opts.user === undefined ? { id: "leo" } : opts.user } }) },
    rpc: (name: string, args: unknown) => {
      opts.calls?.push({ name, args });
      return { single: async () => opts.rpc ?? { data: null, error: null } };
    },
    from: (table: string) => {
      const terminal = rows[table];
      const chain = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        maybeSingle: async () => terminal,
        then: (resolve: (v: Result) => unknown) => Promise.resolve(terminal).then(resolve),
      };
      return chain;
    },
  };
}

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/serving/assignments", { method: "POST", body: JSON.stringify(body) }));
const patch = (body: unknown) =>
  PATCH(new Request("http://localhost/api/serving/assignments", { method: "PATCH", body: JSON.stringify(body) }));

const ASSIGN = { teamId: "team-1", serviceDate: "2026-11-08", profileId: "henry" };
const SIGNUP = {
  id: "signup-1",
  org_id: "org-1",
  team_id: "team-1",
  service_date: "2026-11-08",
  serving_signup_attendees: [{ profile_id: "chloe" }],
};

beforeEach(() => {
  createClient.mockReset();
  withAddresses.mockReset();
  notifyAssigned.mockReset();
  logError.mockReset();
  withAddresses.mockImplementation(async (people: { id: string }[]) =>
    people.map((p) => ({ ...p, email: `${p.id}@example.test`, role: "member", email_announcements: true })),
  );
});

describe("POST /api/serving/assignments", () => {
  it("answers 401 with no session", async () => {
    createClient.mockResolvedValue(client({ user: null }));
    expect((await post(ASSIGN)).status).toBe(401);
  });

  it("answers 400 when a field is missing", async () => {
    createClient.mockResolvedValue(client({}));
    expect((await post({ teamId: "team-1", serviceDate: "2026-11-08" })).status).toBe(400);
  });

  it.each([
    ["SV001", 409],
    ["SV002", 400],
    ["SV003", 404],
    ["SV004", 403],
    ["SV006", 400],
    ["XX000", 500],
  ])("answers %s with %i and emails nobody", async (code, status) => {
    createClient.mockResolvedValue(client({ rpc: { data: null, error: { code } } }));
    expect((await post(ASSIGN)).status).toBe(status);
    expect(notifyAssigned).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(code === "SV001" ? 0 : 1);
  });

  it("answers SV006 with copy that fits a date that has passed as well as one off the schedule", async () => {
    createClient.mockResolvedValue(client({ rpc: { data: null, error: { code: "SV006" } } }));
    const res = await post(ASSIGN);
    expect(await res.json()).toEqual({ error: "That date has passed or isn't one of the team's dates." });
  });

  it("passes the one person to the function and emails them, scoped to the org it returned", async () => {
    const calls: { name: string; args: unknown }[] = [];
    createClient.mockResolvedValue(
      client({ rpc: { data: { signup_id: "signup-1", signup_org_id: "org-1" }, error: null }, calls }),
    );
    const res = await post(ASSIGN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ signup: { id: "signup-1" } });
    expect(calls).toEqual([
      {
        name: "serving_signup_assign",
        args: { _team_id: "team-1", _service_date: "2026-11-08", _attendee_ids: ["henry"] },
      },
    ]);
    expect(withAddresses).toHaveBeenCalledWith([HENRY], "org-1");
    expect(notifyAssigned).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        signupId: "signup-1",
        orgId: "org-1",
        groupId: "group-1",
        teamId: "team-1",
        teamName: "Greeters",
        serviceDate: "2026-11-08",
        assignedByName: "Leo Sampleton",
        recipient: expect.objectContaining({ id: "henry", email: "henry@example.test" }),
      }),
    );
  });

  it("emails nobody when the leader put themselves on the date", async () => {
    createClient.mockResolvedValue(
      client({ rpc: { data: { signup_id: "signup-1", signup_org_id: "org-1" }, error: null } }),
    );
    expect((await post({ ...ASSIGN, profileId: "leo" })).status).toBe(200);
    expect(notifyAssigned).not.toHaveBeenCalled();
  });

  it("keeps the date when the email fails", async () => {
    notifyAssigned.mockRejectedValue(new Error("provider down"));
    createClient.mockResolvedValue(
      client({ rpc: { data: { signup_id: "signup-1", signup_org_id: "org-1" }, error: null } }),
    );
    expect((await post(ASSIGN)).status).toBe(200);
  });
});

describe("PATCH /api/serving/assignments", () => {
  it("answers 404 for a date the caller cannot read", async () => {
    createClient.mockResolvedValue(client({}));
    expect((await patch({ signupId: "signup-1", profileId: "henry" })).status).toBe(404);
  });

  it("answers 500 when the date could not be read", async () => {
    createClient.mockResolvedValue(client({ signup: { data: null, error: { code: "XX000" } } }));
    expect((await patch({ signupId: "signup-1", profileId: "henry" })).status).toBe(500);
  });

  it.each([
    ["SV002", 400],
    ["SV004", 403],
    ["SV005", 403],
    ["XX000", 500],
  ])("answers %s with %i and emails nobody", async (code, status) => {
    createClient.mockResolvedValue(
      client({ signup: { data: SIGNUP, error: null }, rpc: { data: null, error: { code } } }),
    );
    expect((await patch({ signupId: "signup-1", profileId: "henry" })).status).toBe(status);
    expect(notifyAssigned).not.toHaveBeenCalled();
  });

  it("emails the person newly on the date, scoped to the signup row's org", async () => {
    const calls: { name: string; args: unknown }[] = [];
    createClient.mockResolvedValue(
      client({ signup: { data: SIGNUP, error: null }, rpc: { data: { added: 1, removed: 1 }, error: null }, calls }),
    );
    const res = await patch({ signupId: "signup-1", profileId: "henry" });
    expect(await res.json()).toEqual({ added: 1, removed: 1 });
    expect(calls).toEqual([
      { name: "serving_signup_reassign", args: { _signup_id: "signup-1", _attendee_ids: ["henry"] } },
    ]);
    expect(withAddresses).toHaveBeenCalledWith([HENRY], "org-1");
    expect(notifyAssigned).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ signupId: "signup-1", orgId: "org-1", serviceDate: "2026-11-08" }),
    );
  });

  it("emails nobody when the person was already on the date", async () => {
    createClient.mockResolvedValue(
      client({
        signup: { data: { ...SIGNUP, serving_signup_attendees: [{ profile_id: "henry" }] }, error: null },
        rpc: { data: { added: 0, removed: 0 }, error: null },
      }),
    );
    expect((await patch({ signupId: "signup-1", profileId: "henry" })).status).toBe(200);
    expect(notifyAssigned).not.toHaveBeenCalled();
  });
});
