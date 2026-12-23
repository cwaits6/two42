import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { hasEq, orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";
import { loadGroupHomeReads } from "./groupHomeReads";

vi.mock("@/lib/log", () => ({ logError: vi.fn(), stepOf: (what: string) => what }));
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => null }));

describe("loadGroupHomeReads", () => {
  it("reads the whole roster and every upcoming serving date past one page, each page for the caller's org", async () => {
    const fake = pagedTestClient({
      tables: {
        group_members: rowsOf(1001, (i) => ({ profile_id: `p${i}`, joined_at: "2026-01-01T00:00:00Z" })),
        serving_signups: rowsOf(1001, (i) => ({ team_id: "team", service_date: `date-${i}`, serving_signup_attendees: [] })),
      },
    });

    const reads = await loadGroupHomeReads(fake.client as unknown as SupabaseClient<Database>, {
      orgId: "org",
      groupId: "group",
      isLeader: false,
      userId: "me",
      timeZone: "America/New_York",
      now: new Date("2026-06-01T12:00:00Z"),
      hiddenPeople: [],
    });

    expect(reads.roster).toHaveLength(1001);
    expect(reads.roster?.at(-1)?.profile_id).toBe("p1000");
    expect(reads.signups).toHaveLength(1001);
    expect(reads.signups?.at(-1)?.service_date).toBe("date-1000");
    const pages = [...fake.readsOf("group_members"), ...fake.readsOf("serving_signups")];
    expect(pages).toHaveLength(6);
    for (const page of pages) expect(hasEq(page, "org_id", "org")).toBe(true);
    for (const page of fake.readsOf("group_members")) expect(orderOf(page)).toEqual(["profile_id"]);
    for (const page of fake.readsOf("serving_signups")) expect(orderOf(page)).toEqual(["service_date", "id"]);
  });
});
