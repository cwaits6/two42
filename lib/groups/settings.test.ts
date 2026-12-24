import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  GROUP_SETTINGS_DEFAULTS,
  getGroupSettings,
  groupTextColor,
  validateGroupColor,
} from "@/lib/groups/settings";
import { loggedLines } from "@/lib/log/testing";

const MARKER = "ada.lovelace@example.test";

describe("validateGroupColor", () => {
  it("accepts Clay, which carries white text", () => {
    expect(validateGroupColor("#B85C38")).toEqual({ ok: true, color: "#B85C38" });
  });

  it("accepts a light color that carries dark text", () => {
    expect(validateGroupColor("#FFFF00")).toEqual({ ok: true, color: "#FFFF00" });
  });

  it("rejects a mid-tone that carries neither white nor dark text", () => {
    const result = validateGroupColor("#7A7A7A");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/4\.5:1/);
  });

  it("rejects anything that is not six-digit hex", () => {
    for (const raw of ["red", "#B85", "#B85C38; color: red", 12, null]) {
      expect(validateGroupColor(raw).ok).toBe(false);
    }
  });
});

describe("groupTextColor", () => {
  it("lays white over a dark color and Espresso over a light one", () => {
    expect(groupTextColor("#B85C38")).toBe("#FFFFFF");
    expect(groupTextColor("#FFFF00")).toBe("#2A211A");
  });
});

function makeClient(result: { data: unknown; error: unknown }) {
  const eq: [string, unknown][] = [];
  const client = {
    from: (table: string) => ({
      select: () => ({
        eq(col: string, val: unknown) {
          eq.push([col, val]);
          return this;
        },
        maybeSingle: async () => result,
        table,
      }),
    }),
  } as unknown as SupabaseClient;
  return { client, eq };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("getGroupSettings", () => {
  it("scopes the read to the org and the group", async () => {
    const { client, eq } = makeClient({ data: null, error: null });

    await getGroupSettings(client, "org-1", "grp-1");

    expect(eq).toEqual([
      ["org_id", "org-1"],
      ["group_id", "grp-1"],
    ]);
  });

  it("returns the defaults when no row has been saved", async () => {
    const { client } = makeClient({ data: null, error: null });

    expect(await getGroupSettings(client, "org-1", "grp-1")).toEqual(GROUP_SETTINGS_DEFAULTS);
  });

  it("maps a saved row, normalizing the link mode", async () => {
    const { client } = makeClient({
      data: {
        serving_link_mode: "login",
        calendar_meeting_details: false,
        calendar_event_notes: false,
        calendar_event_location: true,
        event_reminders_enabled: false,
        event_reminder_default_days: 7,
        supper_club_enabled: true,
        supper_about_hosting: "A simple meal is fine.",
        chat_enabled: false,
      },
      error: null,
    });

    expect(await getGroupSettings(client, "org-1", "grp-1")).toEqual({
      serving_link_mode: "login",
      calendar_meeting_details: false,
      calendar_event_notes: false,
      calendar_event_location: true,
      event_reminders_enabled: false,
      event_reminder_default_days: 7,
      supper_club_enabled: true,
      supper_about_hosting: "A simple meal is fine.",
      chat_enabled: false,
    });
  });

  it("leaves the link mode unset when the row never chose one", async () => {
    const { client } = makeClient({
      data: {
        serving_link_mode: null,
      },
      error: null,
    });

    expect((await getGroupSettings(client, "org-1", "grp-1")).serving_link_mode).toBeNull();
  });

  it("throws fixed text when the read fails instead of reporting the defaults", async () => {
    const logged = vi.mocked(console.log);
    logged.mockClear();
    const { client } = makeClient({ data: null, error: { code: "PGRST301", message: MARKER } });

    const thrown = await getGroupSettings(client, "org-1", "grp-1").catch((e: Error) => e);

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("Failed to load group settings");
    expect((thrown as Error).message).not.toContain(MARKER);
    expect(loggedLines(logged)).toEqual([
      expect.objectContaining({ what: "Failed to load group settings for group", code: "PGRST301" }),
    ]);
  });
});
