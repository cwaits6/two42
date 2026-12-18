// A failed save or removal of a household member answers with fixed copy; the
// database's own text, which names tables, columns and policies, stays out.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectSchemaHidden, fakeQueryClient, SCHEMA_REVEALING_ERROR, type QueryAnswer } from "@/lib/supabase/testing";

const db: { answers: Record<string, QueryAnswer[]>; updates: unknown[]; updateFilters: unknown[][] } = {
  answers: {},
  updates: [],
  updateFilters: [],
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const client = fakeQueryClient(db.answers);
    return {
      ...client,
      from(table: string) {
        const query = client.from(table) as object;
        return new Proxy(query, {
          get(target, prop) {
            if (prop !== "update") return Reflect.get(target, prop);
            return (values: unknown) => {
              db.updates.push(values);
              const filters: unknown[] = [];
              db.updateFilters.push(filters);
              const recorded: object = new Proxy(query, {
                get(inner, method) {
                  const call = Reflect.get(inner, method);
                  if (method !== "eq" && method !== "is") return call;
                  return (...args: unknown[]) => {
                    filters.push([method, ...args]);
                    return recorded;
                  };
                },
              });
              return recorded;
            };
          },
        });
      },
    };
  },
}));

const failed = { data: null, error: SCHEMA_REVEALING_ERROR };
const saved = { data: { id: "fm-1" }, error: null };
const primary = { data: { role: "member", family_id: "fam-1", setup_completed: true, relationship: "primary" }, error: null };
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  db.updates = [];
  db.updateFilters = [];
  vi.restoreAllMocks();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});

const { PATCH, DELETE } = await import("./route");

const own = { data: { family_id: "fam-1" }, error: null };
const params = { params: Promise.resolve({ id: "fm-1" }) };

describe("/api/household/members/[id] when the database refuses", () => {
  it("PATCH answers 500 with fixed copy", async () => {
    db.answers = { profiles: [primary], family_members: [own, failed] };
    const req = new Request("http://localhost/api/household/members/fm-1", {
      method: "PATCH",
      body: JSON.stringify({ first_name: "Ruth" }),
    });
    await expectSchemaHidden(await PATCH(req, params), log, {
      status: 500,
      error: "Couldn't save their details. Try again.",
      what: "household/members PATCH error",
      route: "/api/household/members/[id]",
    });
  });

  it("DELETE answers 500 with fixed copy", async () => {
    db.answers = { profiles: [primary], family_members: [own, failed] };
    const req = new Request("http://localhost/api/household/members/fm-1", { method: "DELETE" });
    await expectSchemaHidden(await DELETE(req, params), log, {
      status: 500,
      error: "Couldn't remove them from your household. Try again.",
      what: "household/members DELETE error",
      route: "/api/household/members/[id]",
    });
  });
});

describe("/api/household/members/[id] names", () => {
  const patch = (body: unknown) =>
    PATCH(new Request("http://localhost/api/household/members/fm-1", { method: "PATCH", body: JSON.stringify(body) }), params);

  it("saves names capitalized", async () => {
    db.answers = { profiles: [primary], family_members: [own, saved] };
    const res = await patch({ first_name: "john", last_name: "MCDONALD" });

    expect(res.status).toBe(200);
    expect(db.updates).toEqual([{ first_name: "John", last_name: "McDonald" }]);
  });

  it("refuses an empty first name on its field and saves nothing", async () => {
    db.answers = { profiles: [primary], family_members: [own, saved] };
    const res = await patch({ first_name: "  " });

    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toEqual({ first_name: "Enter a first name." });
    expect(db.updates).toEqual([]);
  });
});

describe("/api/household/members/[id] grade", () => {
  const patch = (body: unknown) =>
    PATCH(new Request("http://localhost/api/household/members/fm-1", { method: "PATCH", body: JSON.stringify(body) }), params);

  it("saves a graduation year and clears one with null", async () => {
    db.answers = { profiles: [primary, primary], family_members: [own, saved, own, saved] };
    expect((await patch({ graduation_year: 2036 })).status).toBe(200);
    expect((await patch({ graduation_year: null })).status).toBe(200);
    expect(db.updates).toEqual([{ graduation_year: 2036 }, { graduation_year: null }]);
  });

  it("leaves the grade alone when the body has none", async () => {
    db.answers = { profiles: [primary], family_members: [own, saved] };
    await patch({ first_name: "Ruth" });
    expect(db.updates).toEqual([{ first_name: "Ruth" }]);
  });

  it("refuses a year out of range and saves nothing", async () => {
    db.answers = { profiles: [primary], family_members: [own, saved] };
    const res = await patch({ graduation_year: 1999 });
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toEqual({ graduation_year: "Choose a grade." });
    expect(db.updates).toEqual([]);
  });
});

describe("/api/household/members/[id] after the person or household changed", () => {
  const patch = () =>
    PATCH(
      new Request("http://localhost/api/household/members/fm-1", { method: "PATCH", body: JSON.stringify({ first_name: "Ruth" }) }),
      params,
    );
  const changed = { error: "Your household changed. Go back and open it again." };

  it("writes only to an unclaimed person in the caller's household, in the update itself", async () => {
    db.answers = { profiles: [primary], family_members: [own, saved] };
    expect((await patch()).status).toBe(200);
    expect(db.updateFilters).toEqual([
      expect.arrayContaining([
        ["eq", "id", "fm-1"],
        ["eq", "family_id", "fam-1"],
        ["is", "claimed_profile_id", null],
      ]),
    ]);
  });

  it("answers 409 and writes nothing when the person has claimed an account", async () => {
    db.answers = { profiles: [primary], family_members: [{ data: { family_id: "fam-1", claimed_profile_id: "u-9" }, error: null }] };
    const res = await patch();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(changed);
    expect(db.updates).toEqual([]);
  });

  it("answers 409 when the person claims an account between the check and the write", async () => {
    db.answers = { profiles: [primary], family_members: [own, { data: null, error: null }] };
    const res = await patch();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(changed);
  });
});

describe("/api/household/members/[id] for someone who can't change the household", () => {
  const child = { data: { ...primary.data, relationship: "child" }, error: null };

  it("refuses an edit and a removal, and writes nothing", async () => {
    db.answers = { profiles: [child, child] };
    const url = "http://localhost/api/household/members/fm-1";
    const edit = await PATCH(new Request(url, { method: "PATCH", body: JSON.stringify({ first_name: "Ruth" }) }), params);
    const removal = await DELETE(new Request(url, { method: "DELETE" }), params);

    expect(edit.status).toBe(403);
    expect(removal.status).toBe(403);
    expect(db.updates).toEqual([]);
  });
});
