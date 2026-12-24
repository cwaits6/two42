import type { SupabaseClient } from "@supabase/supabase-js";

import { colorOrDefault } from "@/shared/groups";

import { createSupabaseBackend } from "./supabaseBackend";
import type { Event, Viewer } from "./types";

type Result = { data: unknown; error: unknown };

/** A client whose every query on a table, however it is filtered, resolves to that table's result; a page past the first is empty. */
function stubClient(results: Record<string, Result>): SupabaseClient {
  const query = (result: Result): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) =>
          key === "then"
            ? (resolve: (r: Result) => void) => resolve(result)
            : (from: unknown) => query(key === "range" && from !== 0 ? { data: [], error: null } : result),
      },
    );
  return {
    from: (table: string) => query(results[table] ?? { data: [], error: null }),
    rpc: (fn: string) => query(results[fn] ?? ({ data: [], error: null } as Result)),
  } as unknown as SupabaseClient;
}

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Maya",
  preferredName: null,
  lastName: null,
  suffix: null,
  timeZone: "America/Chicago",
  churchName: null,
};

const event = {
  id: "e1",
  group_id: "g1",
  title: "Supper and study",
  start_time: "2099-03-01T00:00:00Z",
  end_time: "2099-03-01T02:00:00Z",
  is_rsvp_enabled: true,
  show_attendee_list: true,
  recurrence_frequency: null,
  series_id: null,
  series_occurrence_date: null,
  created_by: null,
  event_hosts: [],
} as unknown as Event;

const ok = (data: unknown): Result => ({ data, error: null });
const failed: Result = { data: null, error: { message: "boom" } };

describe("an event whose access check fails", () => {
  it("still shows the event, with nothing to edit or delete", async () => {
    const backend = createSupabaseBackend(
      stubClient({ events: ok(event), groups: ok({ name: "Tuesday group" }), rsvps: ok([]), can_manage_event: failed, can_delete_event: ok(true) }),
    );
    const detail = await backend.event(viewer, "g1", "e1", null);
    expect(detail?.event.id).toBe("e1");
    expect(detail?.access).toEqual({ canEdit: false, canDelete: false });
  });
});

describe("an event whose replies can't be read", () => {
  it("still shows the event and marks its replies unavailable", async () => {
    const backend = createSupabaseBackend(
      stubClient({ events: ok(event), groups: ok({ name: "Tuesday group" }), rsvps: failed }),
    );
    expect(await backend.event(viewer, "g1", "e1", null)).toEqual({
      event,
      groupName: "Tuesday group",
      replies: "unavailable",
      hasDateToCome: true,
      removed: false,
      hosts: { maker: null, coHosts: [] },
      access: { canEdit: false, canDelete: false },
    });
  });

  it("marks them unavailable when the names of those going can't be read", async () => {
    const backend = createSupabaseBackend(
      stubClient({
        events: ok(event),
        groups: ok({ name: "Tuesday group" }),
        rsvps: ok([{ event_id: "e1", user_id: "u2", status: "yes", occurrence_date: null }]),
        event_group_people: failed,
      }),
    );
    expect((await backend.event(viewer, "g1", "e1", null))?.replies).toBe("unavailable");
  });

  it("marks them unavailable, not as nobody coming, when a member's counts can't be read", async () => {
    const backend = createSupabaseBackend(
      stubClient({
        events: ok({ ...event, show_attendee_list: false }),
        groups: ok({ name: "Tuesday group" }),
        rsvps: ok([]),
        event_reply_counts: failed,
      }),
    );
    expect((await backend.event(viewer, "g1", "e1", null))?.replies).toBe("unavailable");
  });

  it("still fails the page when the event itself can't be read", async () => {
    const backend = createSupabaseBackend(stubClient({ events: failed }));
    await expect(backend.event(viewer, "g1", "e1", null)).rejects.toThrow("read failed");
  });
});

describe("labels that can't be read", () => {
  it("shows the event without its group's name", async () => {
    const backend = createSupabaseBackend(
      stubClient({ events: ok({ ...event, is_rsvp_enabled: false }), groups: failed }),
    );
    expect(await backend.event(viewer, "g1", "e1", null)).toEqual({
      event: { ...event, is_rsvp_enabled: false },
      groupName: "",
      replies: null,
      hasDateToCome: true,
      removed: false,
      hosts: { maker: null, coHosts: [] },
      access: { canEdit: false, canDelete: false },
    });
  });

  it("lists the member's groups in the default colour", async () => {
    const backend = createSupabaseBackend(
      stubClient({
        group_members: ok([{ group_id: "g1", role: "leader", joined_at: "2026-01-01", groups: { name: "Tuesday group" } }]),
        event_calendars: failed,
      }),
    );
    expect(await backend.memberships(viewer)).toEqual([
      { groupId: "g1", name: "Tuesday group", isLeader: true, permissions: [], color: colorOrDefault(null) },
    ]);
  });
});
