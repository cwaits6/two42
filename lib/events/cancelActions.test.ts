import { describe, expect, it, vi } from "vitest";
import { runCancelAction } from "@/lib/events/cancelActions";

vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

type Client = Parameters<typeof runCancelAction>[0];
const client = (code?: string) => {
  const rpc = vi.fn(async () => ({ error: code ? { code } : null }));
  return { rpc, supabase: { rpc } as unknown as Client };
};
const DATE = { eventId: "s1", date: "2026-11-08" };

describe("runCancelAction", () => {
  it("names the day only when one date is meant", async () => {
    const { rpc, supabase } = client();
    expect(await runCancelAction(supabase, "cancel", { ...DATE, target: "date" })).toBeNull();
    await runCancelAction(supabase, "restore", { ...DATE, target: "series" });
    await runCancelAction(supabase, "remove", { ...DATE, target: "event" });
    expect(rpc.mock.calls).toEqual([
      ["event_cancel", { _event_id: "s1", _occurrence_date: "2026-11-08" }],
      ["event_restore", { _event_id: "s1" }],
      ["event_remove_from_calendar", { _event_id: "s1" }],
    ]);
  });

  it("says why the database refused, or that it failed", async () => {
    expect(await runCancelAction(client("EC003").supabase, "cancel", { ...DATE, target: "event" })).toBe(
      "This event has started, so it can't be changed.",
    );
    expect(await runCancelAction(client("42501").supabase, "cancel", { ...DATE, target: "date" })).toBe("Couldn't cancel the date. Try again.");
    expect(await runCancelAction(client("08006").supabase, "restore", { ...DATE, target: "series" })).toBe("Couldn't restore the event. Try again.");
    expect(await runCancelAction(client("08006").supabase, "remove", { ...DATE, target: "date" })).toBe(
      "Couldn't remove it from your calendar. Try again.",
    );
  });
});
