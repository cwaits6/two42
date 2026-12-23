// Pins that the signup route judges "already passed" against today in the
// church's time zone, not the server's (UTC on Vercel): on a Sunday evening
// in New York it is already Monday in UTC. That a request books only the
// team's dates and the weeks the team asks for. That a spouse added to a date
// is told about the couple. That a cancel tells leaders only when a row
// went: a delete RLS refuses still succeeds, with 0 rows. And that someone on
// a date who is not the caller's spouse stays on it through a change or a
// cancel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

const createClient = vi.fn();
const createServiceClient = vi.fn();
const readHiddenPeople = vi.fn(async (): Promise<HiddenPerson[]> => []);
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: () => readHiddenPeople() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  createServiceClient: () => createServiceClient(),
}));

const notifyLeadersOfCancel = vi.fn();
const sendSignupConfirmation = vi.fn();
vi.mock("@/lib/serving/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/serving/server")>()),
  notifyLeadersOfCancel: (...args: unknown[]) => notifyLeadersOfCancel(...args),
  sendSignupConfirmation: (...args: unknown[]) => sendSignupConfirmation(...args),
}));

const { DELETE, PATCH, POST } = await import("@/app/api/serving/signups/route");

// Every read resolves to `terminal`, so a request that clears the date check
// stops at the "not enabled" 404 for the missing team row.
function chain(terminal: { data: unknown; error: unknown }) {
  const obj = {
    select: () => obj,
    eq: () => obj,
    in: () => obj,
    single: async () => terminal,
    maybeSingle: async () => terminal,
  };
  return obj;
}

function cookieClient(timezone: string) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) =>
      chain(table === "organizations" ? { data: { timezone }, error: null } : { data: null, error: null }),
  };
}

// The request client carries no address; they come from a service read of
// profiles scoped to an org. Any other table is a different read, and throws.
function serviceClient(result: { data: unknown; error: unknown }, filters: [string, unknown][] = []) {
  return {
    from: (table: string) => {
      if (table !== "profiles") throw new Error(`unexpected service read of ${table}`);
      return {
        select: () => ({
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            return {
              in: async (inColumn: string, ids: unknown) => {
                filters.push([inColumn, ids]);
                return result;
              },
            };
          },
        }),
      };
    },
  };
}

function signup(serviceDate: string) {
  return POST(
    new Request("http://localhost/api/serving/signups", {
      method: "POST",
      body: JSON.stringify({ groupId: "team-1", serviceDate, attendeeProfileIds: ["user-1"] }),
    }),
  );
}

beforeEach(() => {
  createServiceClient.mockReset();
  vi.useFakeTimers();
  // 9:30pm Sunday, Nov 1 in New York.
  vi.setSystemTime(new Date("2026-11-02T02:30:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/serving/signups date check", () => {
  it("accepts tonight's date while it is still Sunday in the church's zone", async () => {
    createClient.mockResolvedValue(cookieClient("America/New_York"));
    const res = await signup("2026-11-01");

    expect(res.status).toBe(404);
  });

  it("refuses the same date for a church whose zone has already reached Monday", async () => {
    createClient.mockResolvedValue(cookieClient("UTC"));
    const res = await signup("2026-11-01");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Signups are for upcoming service dates only" });
  });
});

describe("POST /api/serving/signups team dates", () => {
  // Sunday, Nov 1 in New York. The block holds Nov 1, 8 and 15, and the team
  // asks for one more week.
  const me = { id: "user-1", first_name: "Ann", last_name: "Lee", preferred_name: null, email: null, family_id: null, relationship: null };
  const booked: string[] = [];

  function teamClient(rpcError: { code: string } | null = null) {
    const rows: Record<string, unknown> = {
      organizations: { timezone: "America/New_York" },
      teams: { id: "team-1", name: "Greeters", org_id: "org-1", group_id: "grp-1" },
      serving_team_settings: {
        enabled: true,
        schedule: "set",
        window_weeks: 8,
        date_from: "2026-11-01",
        date_to: "2026-11-15",
        extra_weeks: 1,
      },
      profiles: me,
    };
    return {
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
      from: (table: string) => {
        const read = chain({ data: rows[table], error: null });
        // The attendee read is awaited as a list.
        return { ...read, select: () => ({ ...read, in: async () => ({ data: [rows[table]], error: null }) }) };
      },
      rpc: (_fn: string, args: { _service_date: string }) => ({
        single: async () => {
          if (rpcError) return { data: null, error: rpcError };
          booked.push(args._service_date);
          return { data: { signup_id: `s-${args._service_date}`, signup_org_id: "org-1", created: true }, error: null };
        },
      }),
    };
  }

  function request(serviceDate: string, extraDates?: string[]) {
    return POST(
      new Request("http://localhost/api/serving/signups", {
        method: "POST",
        body: JSON.stringify({ groupId: "team-1", serviceDate, extraDates, attendeeProfileIds: ["user-1"] }),
      }),
    );
  }

  beforeEach(() => {
    booked.length = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("refuses a date after the team's set dates", async () => {
    createClient.mockResolvedValue(teamClient());
    const res = await request("2026-11-22");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That date is not one of the team's dates" });
    expect(booked).toEqual([]);
  });

  it("refuses more weeks than the team asks for", async () => {
    createClient.mockResolvedValue(teamClient());
    const res = await request("2026-11-01", ["2026-11-08", "2026-11-15"]);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "The team does not ask for those weeks" });
    expect(booked).toEqual([]);
  });

  it("refuses a following week that is not after the chosen date", async () => {
    createClient.mockResolvedValue(teamClient());
    const res = await request("2026-11-08", ["2026-11-01"]);

    expect(res.status).toBe(400);
    expect(booked).toEqual([]);
  });

  it("books the chosen date and the one more week the team asks for", async () => {
    createClient.mockResolvedValue(teamClient());
    const res = await request("2026-11-01", ["2026-11-08"]);

    expect(res.status).toBe(200);
    expect(booked).toEqual(["2026-11-01", "2026-11-08"]);
  });

  it("mails the confirmation to the address read for the attendee in the team's church", async () => {
    sendSignupConfirmation.mockReset();
    createClient.mockResolvedValue(teamClient());
    const filters: [string, unknown][] = [];
    createServiceClient.mockResolvedValue(
      serviceClient({ data: [{ id: "user-1", email: "ann@example.test" }], error: null }, filters),
    );

    const res = await request("2026-11-01");

    expect(res.status).toBe(200);
    expect(filters).toEqual([
      ["org_id", "org-1"],
      ["id", ["user-1"]],
    ]);
    expect(sendSignupConfirmation).toHaveBeenCalledTimes(1);
    expect(sendSignupConfirmation.mock.calls[0][1]).toMatchObject({
      orgId: "org-1",
      serviceDate: "2026-11-01",
      recipient: { id: "user-1", email: "ann@example.test" },
    });
  });

  it("keeps the booking and mails nobody when the address can't be read", async () => {
    sendSignupConfirmation.mockReset();
    createClient.mockResolvedValue(teamClient());
    createServiceClient.mockResolvedValue(serviceClient({ data: null, error: { code: "XX000" } }));

    expect((await request("2026-11-01")).status).toBe(200);
    expect(booked).toEqual(["2026-11-01"]);
    expect(sendSignupConfirmation).not.toHaveBeenCalled();
  });

  it("answers 400 when the database refuses the date", async () => {
    createClient.mockResolvedValue(teamClient({ code: "SV006" }));
    const res = await request("2026-11-01");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That date is not one of the team's dates" });
  });
});

describe("PATCH /api/serving/signups", () => {
  const david = { id: "david", first_name: "David", last_name: "Reyes", preferred_name: null };
  const lena = { id: "lena", first_name: "Lena", last_name: "Reyes", preferred_name: null };
  const addresses = [
    { id: "david", email: "david@example.test" },
    { id: "lena", email: "lena@example.test" },
  ];
  const couple = (id: string, relationship: string) => ({ id, family_id: "fam-1", relationship });
  const rpc = vi.fn();

  // `on` is who the date holds; `caller` is David's own household row.
  function changeClient(
    on: { profile_id: string; profiles: unknown }[] = [{ profile_id: "david", profiles: couple("david", "primary") }],
    caller: { data: unknown; error: unknown } = { data: couple("david", "primary"), error: null },
  ) {
    return {
      auth: { getUser: async () => ({ data: { user: { id: "david" } } }) },
      from: (table: string) =>
        table === "serving_signups"
          ? chain({
              data: {
                id: "signup-1",
                org_id: "org-1",
                team_id: "team-1",
                service_date: "2026-11-08",
                teams: { name: "Greeters", group_id: "grp-1" },
                serving_signup_attendees: on,
              },
              error: null,
            })
          : { ...chain(caller), select: () => ({ ...chain(caller), in: async () => ({ data: [david, lena], error: null }) }) },
      rpc: (...args: unknown[]) => {
        rpc(...args);
        return { single: async () => ({ data: { added: 1, removed: 0 }, error: null }) };
      },
    };
  }

  const change = (attendeeProfileIds: string[]) =>
    PATCH(
      new Request("http://localhost/api/serving/signups", {
        method: "PATCH",
        body: JSON.stringify({ signupId: "signup-1", attendeeProfileIds }),
      }),
    );
  const addLena = () => change(["david", "lena"]);

  beforeEach(() => {
    rpc.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("mails only the spouse just added and reads only their address, naming both people on the date", async () => {
    sendSignupConfirmation.mockReset();
    createClient.mockResolvedValue(changeClient());
    const filters: [string, unknown][] = [];
    createServiceClient.mockResolvedValue(serviceClient({ data: addresses, error: null }, filters));

    const res = await addLena();

    expect(res.status).toBe(200);
    expect(filters).toEqual([
      ["org_id", "org-1"],
      ["id", ["lena"]],
    ]);
    expect(sendSignupConfirmation).toHaveBeenCalledTimes(1);
    expect(sendSignupConfirmation.mock.calls[0][1]).toMatchObject({
      serviceDate: "2026-11-08",
      recipient: { id: "lena", email: "lena@example.test" },
      attendees: [david, lena],
    });
  });

  it("keeps the change and mails nobody when the addresses can't be read", async () => {
    sendSignupConfirmation.mockReset();
    createClient.mockResolvedValue(changeClient());
    createServiceClient.mockResolvedValue(serviceClient({ data: null, error: { code: "XX000" } }));
    expect((await addLena()).status).toBe(200);

    createServiceClient.mockRejectedValue(new Error("no service key"));
    expect((await addLena()).status).toBe(200);
    expect(sendSignupConfirmation).not.toHaveBeenCalled();
  });

  it("changes a couple's date through the change function", async () => {
    createClient.mockResolvedValue(
      changeClient([
        { profile_id: "david", profiles: couple("david", "primary") },
        { profile_id: "lena", profiles: couple("lena", "spouse") },
      ]),
    );
    createServiceClient.mockResolvedValue(serviceClient({ data: [], error: null }));

    expect((await change(["david"])).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("serving_signup_change", { _signup_id: "signup-1", _attendee_ids: ["david"] });
  });

  describe("on a date a former spouse is still on", () => {
    // Lena has moved to a household of her own since the two took the date.
    const withFormerSpouse = [
      { profile_id: "david", profiles: couple("david", "primary") },
      { profile_id: "lena", profiles: { id: "lena", family_id: "fam-2", relationship: "primary" } },
    ];

    it.each([
      ["the member and a new spouse", ["david", "nora"]],
      ["the new spouse alone", ["nora"]],
      ["the member and the former spouse", ["david", "lena"]],
    ])("refuses %s and never reaches the change function", async (_name, ids) => {
      createClient.mockResolvedValue(changeClient(withFormerSpouse));

      const res = await change(ids);

      expect(res.status).toBe(409);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("answers that nothing changed when the member keeps their own place", async () => {
      createClient.mockResolvedValue(changeClient(withFormerSpouse));

      const res = await change(["david"]);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ added: 0, removed: 0 });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("refuses the member who signed up but is no longer on the date", async () => {
      createClient.mockResolvedValue(changeClient([withFormerSpouse[1]]));

      expect((await change(["david"])).status).toBe(403);
      expect(rpc).not.toHaveBeenCalled();
    });

    it("keeps someone whose profile the member can't read", async () => {
      createClient.mockResolvedValue(
        changeClient([withFormerSpouse[0], { profile_id: "hidden", profiles: null }]),
      );

      expect((await change(["david", "lena"])).status).toBe(409);
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  it("answers 500 and changes nothing when the member's own household can't be read", async () => {
    createClient.mockResolvedValue(changeClient(undefined, { data: null, error: { code: "XX000" } }));

    expect((await change(["david"])).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/serving/signups", () => {
  const signupRow = {
    id: "signup-1",
    org_id: "org-1",
    team_id: "team-1",
    service_date: "2026-11-08",
    family_id: "family-1",
    created_by: "someone-else",
    teams: { name: "Greeters", group_id: "group-1" },
    serving_signup_attendees: [] as unknown[],
  };
  const me = { id: "user-1", family_id: "fam-1", relationship: "primary" };
  const named = (id: string, first: string, family_id: string | null, relationship: string | null) => ({
    profile_id: id,
    profiles: { id, first_name: first, last_name: "Reyes", preferred_name: null, suffix: null, family_id, relationship },
  });
  const mine = named("user-1", "David", "fam-1", "primary");
  const spouse = named("lena", "Lena", "fam-1", "spouse");
  const formerSpouse = named("lena", "Lena", "fam-2", "primary");

  const wholeDelete = vi.fn();
  const permissions = vi.fn();

  function cancelAs(
    deleted: unknown[],
    row: Record<string, unknown> = signupRow,
    can: { lead?: boolean; manages?: boolean; error?: boolean; offTeam?: boolean; teamError?: boolean } = {},
  ) {
    const read = (table: string) => {
      if (table === "profiles") return { data: me, error: null };
      if (table !== "team_members") return { data: row, error: null };
      if (can.teamError) return { data: null, error: { code: "XX000" } };
      return { data: can.offTeam ? null : { profile_id: "user-1" }, error: null };
    };
    createClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
      from: (table: string) => ({
        ...chain(read(table)),
        delete: () => {
          wholeDelete(table);
          return { eq: () => ({ select: async () => ({ data: deleted, error: null }) }) };
        },
      }),
      rpc: async (fn: string) => {
        permissions(fn);
        if (can.error) return { data: null, error: { code: "XX000" } };
        return { data: fn === "is_team_lead" ? can.lead === true : can.manages === true, error: null };
      },
    });
    return DELETE(
      new Request("http://localhost/api/serving/signups", {
        method: "DELETE",
        body: JSON.stringify({ signupId: "signup-1" }),
      }),
    );
  }

  // The service client the own-part removal runs on: every write is recorded
  // with its filters, and answers with the rows it is told to.
  type Write = { table: string; verb: string; values?: unknown; filters: [string, unknown][] };
  function ownPartClient(
    rows: { label?: unknown[]; removed?: unknown[]; left?: unknown[]; error?: "label" | "removed" | "left" } = {},
  ) {
    const writes: Write[] = [];
    const write = (table: string, verb: string, values?: unknown) => {
      const call: Write = { table, verb, values, filters: [] };
      writes.push(call);
      const kind = verb === "update" ? "label" : "removed";
      const builder = {
        eq: (column: string, value: unknown) => {
          call.filters.push([column, value]);
          return builder;
        },
        select: async () =>
          rows.error === kind
            ? { data: null, error: { code: "XX000" } }
            : { data: (kind === "label" ? rows.label : rows.removed) ?? [{}], error: null },
        // The delete of an emptied sign-up is awaited without a select.
        then: (resolve: (value: { error: null }) => unknown) => resolve({ error: null }),
      };
      return builder;
    };
    // Who is still on the date once the member is off it.
    const remaining = { eq: () => remaining, limit: async () =>
        rows.error === "left" ? { data: null, error: { code: "XX000" } } : { data: rows.left ?? [{}], error: null },
    };
    createServiceClient.mockResolvedValue({
      from: (table: string) => ({
        select: () => remaining,
        update: (values: unknown) => write(table, "update", values),
        delete: () => write(table, "delete"),
      }),
    });
    return writes;
  }

  beforeEach(() => {
    notifyLeadersOfCancel.mockClear();
    wholeDelete.mockClear();
    permissions.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("gives leaders the usual notice when someone who did not sign up cancels", async () => {
    const res = await cancelAs([{ id: "signup-1" }], { ...signupRow, serving_signup_attendees: [mine] });

    expect(res.status).toBe(200);
    expect(notifyLeadersOfCancel).toHaveBeenCalledTimes(1);
    expect(notifyLeadersOfCancel.mock.calls[0][1]).toMatchObject({
      groupId: "group-1",
      teamId: "team-1",
      orgId: "org-1",
      serviceDates: ["2026-11-08"],
      memberLabel: "David Reyes",
      excludeProfileId: "user-1",
    });
  });

  describe("with a hidden person on the date", () => {
    const hidden = { profile_id: "hana", profiles: null };
    afterEach(() => {
      readHiddenPeople.mockResolvedValue([]);
    });

    it.each([
      ["named", [hiddenPerson("hana")], "Hana Hidden"],
      ["unnamed", [], "Someone"],
    ])("removes the date when a team lead cancels it, with them %s in the leaders' notice", async (_, people, label) => {
      readHiddenPeople.mockResolvedValue(people);
      const res = await cancelAs([{ id: "signup-1" }], { ...signupRow, serving_signup_attendees: [hidden] }, { lead: true });
      expect(res.status).toBe(200);
      expect(wholeDelete).toHaveBeenCalledTimes(1);
      expect(notifyLeadersOfCancel.mock.calls[0][1].memberLabel).toBe(label);
    });

    it.each([
      ["named", [hiddenPerson("hana")], "Hana Hidden"],
      ["unnamed", [], "Someone"],
    ])("keeps them on the date when the member cancels their own part, %s in the answer", async (_, people, label) => {
      readHiddenPeople.mockResolvedValue(people);
      ownPartClient();
      const res = await cancelAs([], { ...signupRow, serving_signup_attendees: [mine, hidden] });
      expect(await res.json()).toEqual({ success: true, stays: [label] });
      expect(wholeDelete).not.toHaveBeenCalled();
    });
  });

  it("answers 403 and tells nobody when the delete removes 0 rows", async () => {
    const res = await cancelAs([], { ...signupRow, serving_signup_attendees: [mine] });

    expect(res.status).toBe(403);
    expect(notifyLeadersOfCancel).not.toHaveBeenCalled();
  });

  describe("on a sign-up nobody is on", () => {
    it("removes it in the sign-up's org and tells the leads the date opened", async () => {
      const writes = ownPartClient({ left: [] });

      const res = await cancelAs([]);

      expect(res.status).toBe(200);
      expect(writes).toEqual([
        {
          table: "serving_signups",
          verb: "delete",
          values: undefined,
          filters: [
            ["id", "signup-1"],
            ["org_id", "org-1"],
          ],
        },
      ]);
      expect(wholeDelete).not.toHaveBeenCalled();
      expect(notifyLeadersOfCancel).toHaveBeenCalledTimes(1);
    });

    it("answers 403, removes nothing and tells nobody for someone off the team who did not make it", async () => {
      const writes = ownPartClient({ left: [] });

      const res = await cancelAs([], signupRow, { offTeam: true });

      expect(res.status).toBe(403);
      expect(writes).toEqual([]);
      expect(wholeDelete).not.toHaveBeenCalled();
      expect(notifyLeadersOfCancel).not.toHaveBeenCalled();
    });

    it.each([
      ["whoever made it", { ...signupRow, created_by: "user-1" }, { offTeam: true }],
      ["the team's lead", signupRow, { offTeam: true, lead: true }],
      ["someone who manages teams", signupRow, { offTeam: true, manages: true }],
    ])("removes it for %s, on the team or not", async (_who, row, can) => {
      const writes = ownPartClient({ left: [] });

      const res = await cancelAs([], row, can);

      expect(res.status).toBe(200);
      expect(writes).toHaveLength(1);
    });

    it.each([
      ["the team", { teamError: true }],
      ["the caller's permissions", { error: true }],
    ])("answers 500 and removes nothing when it can't read %s", async (_what, can) => {
      const writes = ownPartClient({ left: [] });

      expect((await cancelAs([], signupRow, can)).status).toBe(500);
      expect(writes).toEqual([]);
    });

    it("removes nothing when someone turns out to be on it", async () => {
      const writes = ownPartClient();

      const res = await cancelAs([]);

      expect(res.status).toBe(409);
      expect(writes).toEqual([]);
      expect(wholeDelete).not.toHaveBeenCalled();
      expect(notifyLeadersOfCancel).not.toHaveBeenCalled();
    });

    it("answers 500 when it can't tell whether anyone is on it", async () => {
      const writes = ownPartClient({ error: "left" });

      expect((await cancelAs([])).status).toBe(500);
      expect(writes).toEqual([]);
    });
  });

  it("cancels a couple's date for both of them", async () => {
    const res = await cancelAs([{ id: "signup-1" }], { ...signupRow, serving_signup_attendees: [mine, spouse] });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(wholeDelete).toHaveBeenCalledWith("serving_signups");
    expect(notifyLeadersOfCancel).toHaveBeenCalledTimes(1);
  });

  describe("on a date a former spouse is still on", () => {
    const shared = { ...signupRow, created_by: "user-1", serving_signup_attendees: [mine, formerSpouse] };

    it("takes only the member off, in the sign-up's org, and tells no leader the date opened", async () => {
      const writes = ownPartClient();

      const res = await cancelAs([{ id: "signup-1" }], shared);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, stays: ["Lena Reyes"] });
      expect(writes).toEqual([
        {
          table: "serving_signups",
          verb: "update",
          values: { family_id: null },
          filters: [
            ["id", "signup-1"],
            ["org_id", "org-1"],
          ],
        },
        {
          table: "serving_signup_attendees",
          verb: "delete",
          values: undefined,
          filters: [
            ["signup_id", "signup-1"],
            ["profile_id", "user-1"],
            ["org_id", "org-1"],
          ],
        },
      ]);
      expect(wholeDelete).not.toHaveBeenCalled();
      expect(notifyLeadersOfCancel).not.toHaveBeenCalled();
    });

    it("does the same for the member when the former spouse made the sign-up", async () => {
      const writes = ownPartClient();

      const res = await cancelAs([{ id: "signup-1" }], { ...shared, created_by: "lena" });

      expect(res.status).toBe(200);
      expect(writes.map((w) => w.verb)).toEqual(["update", "delete"]);
      expect(wholeDelete).not.toHaveBeenCalled();
    });

    it("removes the sign-up and tells the leads when the other person left at the same moment", async () => {
      const writes = ownPartClient({ left: [] });

      const res = await cancelAs([{ id: "signup-1" }], shared);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true });
      expect(writes.map((w) => [w.table, w.verb])).toEqual([
        ["serving_signups", "update"],
        ["serving_signup_attendees", "delete"],
        ["serving_signups", "delete"],
      ]);
      expect(writes[2].filters).toEqual([
        ["id", "signup-1"],
        ["org_id", "org-1"],
      ]);
      expect(wholeDelete).not.toHaveBeenCalled();
      expect(notifyLeadersOfCancel).toHaveBeenCalledTimes(1);
    });

    it("does not call it a cancel when the removal matches no row", async () => {
      ownPartClient({ removed: [] });

      const res = await cancelAs([{ id: "signup-1" }], shared);

      expect(res.status).toBe(409);
      expect((await res.json()).success).toBeUndefined();
      expect(wholeDelete).not.toHaveBeenCalled();
    });

    it("does not call it a cancel, and removes nobody, when the sign-up is gone", async () => {
      const writes = ownPartClient({ label: [] });

      const res = await cancelAs([{ id: "signup-1" }], shared);

      expect(res.status).toBe(409);
      expect(writes.map((w) => w.verb)).toEqual(["update"]);
    });

    it("answers 500 when a write fails", async () => {
      ownPartClient({ error: "removed" });
      expect((await cancelAs([{ id: "signup-1" }], shared)).status).toBe(500);

      const writes = ownPartClient({ error: "label" });
      expect((await cancelAs([{ id: "signup-1" }], shared)).status).toBe(500);
      expect(writes.map((w) => w.verb)).toEqual(["update"]);
    });

    it("answers 500, so the member tries again, when it can't tell whether the date emptied", async () => {
      ownPartClient({ error: "left" });

      const res = await cancelAs([{ id: "signup-1" }], shared);

      expect(res.status).toBe(500);
      expect(notifyLeadersOfCancel).not.toHaveBeenCalled();
    });

    it("refuses the member who signed up but is no longer on the date", async () => {
      const res = await cancelAs([{ id: "signup-1" }], { ...shared, serving_signup_attendees: [formerSpouse] });

      expect(res.status).toBe(403);
      expect(permissions).toHaveBeenCalledWith("is_team_lead");
      expect(wholeDelete).not.toHaveBeenCalled();
      expect(notifyLeadersOfCancel).not.toHaveBeenCalled();
    });

    it("removes nothing when it can't tell whether that member leads the team", async () => {
      const res = await cancelAs([{ id: "signup-1" }], { ...shared, serving_signup_attendees: [formerSpouse] }, { error: true });

      expect(res.status).toBe(500);
      expect(wholeDelete).not.toHaveBeenCalled();
    });

    it.each([
      ["a team lead", { lead: true }],
      ["someone who manages teams", { manages: true }],
    ])("still lets %s who made the sign-up remove the date", async (_name, can) => {
      const res = await cancelAs([{ id: "signup-1" }], { ...shared, serving_signup_attendees: [formerSpouse] }, can);

      expect(res.status).toBe(200);
      expect(wholeDelete).toHaveBeenCalledWith("serving_signups");
    });

    it("leaves a lead's removal of someone else's date to the delete policy", async () => {
      const res = await cancelAs([{ id: "signup-1" }], { ...signupRow, serving_signup_attendees: [formerSpouse] });

      expect(res.status).toBe(200);
      expect(permissions).not.toHaveBeenCalled();
      expect(wholeDelete).toHaveBeenCalledWith("serving_signups");
      expect(notifyLeadersOfCancel).toHaveBeenCalledTimes(1);
    });
  });
});
