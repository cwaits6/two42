import { describe, expect, it, vi } from "vitest";
import { hostNoteHeading } from "@/lib/events/hostNotes";
import { getHostNotes } from "@/lib/events/hostNotesRead";

vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const note = { id: "n1", note: "Park behind", told_at: "2027-01-05T03:00:00Z", first_name: "Daniel", last_name: "Reyes", preferred_name: "Danny", suffix: null };

describe("hostNoteHeading", () => {
  it("names the host and the day it was sent, in the church's zone", () => {
    expect(hostNoteHeading(note, "America/New_York")).toBe("Note from Danny Reyes, January 4:");
  });
  it("names nobody once the host has no name or no account", () => {
    const gone = { ...note, first_name: null, last_name: null, preferred_name: null };
    expect(hostNoteHeading(gone, "UTC")).toBe("Note from a host, January 5:");
  });
});

describe("getHostNotes", () => {
  type Client = Parameters<typeof getHostNotes>[0];
  it("asks for one date, with the whole event's when no date is open", async () => {
    const rpc = vi.fn(async () => ({ data: [note], error: null }));
    expect(await getHostNotes({ rpc } as unknown as Client, { eventId: "e1", date: "2027-01-10" }, true)).toEqual([note]);
    expect(rpc).toHaveBeenCalledWith("event_notes", { _event_id: "e1", _occurrence_date: "2027-01-10", _whole: true });
  });
  it("is null when the read failed, never no notes", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "57014" } }));
    expect(await getHostNotes({ rpc } as unknown as Client, { eventId: "e1", date: "2027-01-10" }, false)).toBeNull();
  });
});
