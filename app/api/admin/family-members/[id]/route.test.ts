// A church admin's failed save or removal answers with fixed copy; the
// database's own text, which names tables, columns and policies, stays out.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectSchemaHidden, fakeQueryClient, SCHEMA_REVEALING_ERROR, type QueryAnswer } from "@/lib/supabase/testing";

const db: { answers: Record<string, QueryAnswer[]>; updates: unknown[] } = { answers: {}, updates: [] };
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
              return query;
            };
          },
        });
      },
    };
  },
}));

const failed = { data: null, error: SCHEMA_REVEALING_ERROR };
const saved = { data: { id: "fm-1" }, error: null };
const admin = { data: { role: "admin" }, error: null };
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  db.updates = [];
  vi.restoreAllMocks();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});

const { PATCH, DELETE } = await import("./route");

const params = { params: Promise.resolve({ id: "fm-1" }) };

describe("/api/admin/family-members/[id] when the database refuses", () => {
  it("PATCH answers 500 with fixed copy", async () => {
    db.answers = { profiles: [admin], family_members: [failed] };
    const req = new Request("http://localhost/api/admin/family-members/fm-1", {
      method: "PATCH",
      body: JSON.stringify({ first_name: "Ruth" }),
    });
    await expectSchemaHidden(await PATCH(req, params), log, {
      status: 500,
      error: "Couldn't save their details. Try again.",
      what: "family-members PATCH error",
      route: "/api/admin/family-members/[id]",
    });
  });

  it("DELETE answers 500 with fixed copy", async () => {
    db.answers = { profiles: [admin], family_members: [failed] };
    const req = new Request("http://localhost/api/admin/family-members/fm-1", { method: "DELETE" });
    await expectSchemaHidden(await DELETE(req, params), log, {
      status: 500,
      error: "Couldn't remove them from the household. Try again.",
      what: "family-members DELETE error",
      route: "/api/admin/family-members/[id]",
    });
  });
});

describe("/api/admin/family-members/[id] names", () => {
  const patch = (body: unknown) =>
    PATCH(new Request("http://localhost/api/admin/family-members/fm-1", { method: "PATCH", body: JSON.stringify(body) }), params);

  it("saves names capitalized", async () => {
    db.answers = { profiles: [admin], family_members: [saved] };
    const res = await patch({ first_name: "john", last_name: "MCDONALD" });

    expect(res.status).toBe(200);
    expect(db.updates).toEqual([{ first_name: "John", last_name: "McDonald" }]);
  });

  it("refuses an empty first name on its field and saves nothing", async () => {
    db.answers = { profiles: [admin], family_members: [saved] };
    const res = await patch({ first_name: "  " });

    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toEqual({ first_name: "Enter a first name." });
    expect(db.updates).toEqual([]);
  });
});

describe("/api/admin/family-members/[id] when no row matches", () => {
  it("DELETE removes and answers success when a row went", async () => {
    db.answers = { profiles: [admin], family_members: [{ data: [{ id: "fm-1" }], error: null }] };
    const res = await DELETE(new Request("http://localhost/api/admin/family-members/fm-1", { method: "DELETE" }), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it("DELETE answers 404, never success, when nothing was deleted", async () => {
    db.answers = { profiles: [admin], family_members: [{ data: [], error: null }] };
    const res = await DELETE(new Request("http://localhost/api/admin/family-members/fm-1", { method: "DELETE" }), params);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("PATCH answers 404 when no row matched", async () => {
    db.answers = { profiles: [admin], family_members: [{ data: null, error: { code: "PGRST116", message: "0 rows" } }] };
    const res = await PATCH(
      new Request("http://localhost/api/admin/family-members/fm-1", { method: "PATCH", body: JSON.stringify({ first_name: "Ruth" }) }),
      params,
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });
});
