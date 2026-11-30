// The import matches a row to a person by address, and the addresses come
// only from the church admin read. A hidden address has to match like any
// other, and a failed read has to stop the import: planned against no
// addresses, every row is a new person.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRosterClient, HIDDEN_ADDRESS, HIDDEN_ROSTER } from "@/lib/members/rosterTestHelpers";

const requireOrgAdmin = vi.fn();
vi.mock("@/lib/members/access", () => ({
  requireOrgAdmin: () => requireOrgAdmin(),
}));

const { GET } = await import("@/app/api/admin/members/export/route");
const { POST } = await import("@/app/api/admin/members/import/route");

function asAdmin(client: unknown) {
  requireOrgAdmin.mockResolvedValue({ ok: true, user: { id: "admin-1" }, orgId: "org-1", supabase: client });
}

function upload(csv: string, mode: "validate" | "apply") {
  return POST(
    new Request(`http://localhost/api/admin/members/import?mode=${mode}`, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: csv,
    }),
  );
}

/** The file the export hands a church admin for the one-person roster. */
async function exportedCsv() {
  asAdmin(fakeRosterClient({ tables: HIDDEN_ROSTER, addresses: { data: [HIDDEN_ADDRESS], error: null } }).client);
  return (await GET()).text();
}

beforeEach(() => {
  requireOrgAdmin.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/admin/members/import", () => {
  it("matches a person who hides their email instead of planning a new one", async () => {
    const csv = await exportedCsv();
    asAdmin(fakeRosterClient({ tables: HIDDEN_ROSTER, addresses: { data: [HIDDEN_ADDRESS], error: null } }).client);

    const res = await upload(csv, "validate");

    expect(res.status).toBe(200);
    expect((await res.json()).summary).toMatchObject({ rows: 1, create: 0, error: 0, noChange: 1 });
  });

  it("answers 500 when the address read has no row for someone on the roster", async () => {
    const csv = await exportedCsv();
    asAdmin(fakeRosterClient({ tables: HIDDEN_ROSTER, addresses: { data: [], error: null } }).client);

    const res = await upload(csv, "validate");

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to load member data" });
  });

  it("answers 500 and writes nothing when the addresses can't be read", async () => {
    const csv = await exportedCsv();
    const fake = fakeRosterClient({ tables: HIDDEN_ROSTER, addresses: { data: null, error: { code: "42501" } } });
    asAdmin(fake.client);

    const res = await upload(csv, "apply");

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to load member data" });
    expect(fake.writes).toEqual([]);
  });

  it("leaves a name locked by the church's records alone and says so on the row", async () => {
    const csv = (await exportedCsv()).replace("Chloe", "Chlo");
    const fake = fakeRosterClient({
      tables: HIDDEN_ROSTER,
      addresses: { data: [HIDDEN_ADDRESS], error: null },
      records: {
        records_field_settings: [{ org_id: "org-1", field: "name", mode: "locked" }],
        records_field_values: [{ org_id: "org-1", profile_id: "p1", field: "name", state: "records" }],
      },
    });
    asAdmin(fake.client);

    const res = await upload(csv, "validate");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary).toMatchObject({ rows: 1, update: 0, noChange: 1 });
    expect(body.rows[0].warnings).toContain("Name is managed by your church's records; left as it is.");
  });

  describe("a prayer team", () => {
    const roster = {
      ...HIDDEN_ROSTER,
      teams: [
        { id: "t-care", name: "Care team" },
        { id: "t-worship", name: "Worship" },
      ],
      team_members: [{ profile_id: "p1", team_id: "t-care", is_leader: false }],
    };
    const fileMovingToWorship = async () => {
      asAdmin(
        fakeRosterClient({ tables: roster, addresses: { data: [HIDDEN_ADDRESS], error: null }, prayerTeams: ["t-care"] })
          .client,
      );
      return (await (await GET()).text()).replace("Care team", "Worship");
    };

    it("is left as it is on apply, with a warning on the row, instead of a write the database refuses", async () => {
      const csv = await fileMovingToWorship();
      const fake = fakeRosterClient({
        tables: roster,
        addresses: { data: [HIDDEN_ADDRESS], error: null },
        prayerTeams: ["t-care"],
      });
      asAdmin(fake.client);

      const res = await upload(csv, "apply");

      expect(res.status).toBe(200);
      expect((await res.json()).rows[0].warnings).toContain(
        "\"Care team\" is a prayer team, and only a leader of its group or the team's lead changes who is on it — this member's place on it was left as it is",
      );
      expect(fake.writes).toEqual(["insert team_members"]);
    });

    it("answers 500 and writes nothing when the prayer team can't be checked", async () => {
      const csv = await fileMovingToWorship();
      const fake = fakeRosterClient({
        tables: roster,
        addresses: { data: [HIDDEN_ADDRESS], error: null },
        prayerTeams: { error: { code: "42501" } },
      });
      asAdmin(fake.client);

      const res = await upload(csv, "apply");

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Failed to load member data" });
      expect(fake.writes).toEqual([]);
    });
  });
});
