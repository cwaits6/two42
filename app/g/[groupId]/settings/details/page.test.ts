// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { prerender } from "react-dom/static.edge";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TEXT = "The host makes the main dish.\n\nA simple meal is fine.";

let settingsRow: Record<string, unknown> | null;

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/lib/groups/server", () => ({ requireGroupSettingsAccess: async () => ({ id: "g1", name: "Group" }) }));
vi.mock("@/lib/groups/calendar", () => ({ getGroupCalendar: async () => null, GROUP_DEFAULT_COLOR: "#B85C38" }));
vi.mock("@/lib/groups/prayerTeam", () => ({ getPrayerTeam: async () => null }));
vi.mock("@/lib/messages/web", () => ({ getMessagesOn: async () => false }));
vi.mock("@/lib/pageTitle", () => ({ groupPageTitle: () => async () => ({}) }));
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => [] }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const row = {
        profiles: { org_id: "o1" },
        groups: { name: "Group", description: null },
        group_settings: settingsRow,
      }[table];
      let columns: string[] = [];
      const answer = async () => ({
        // Like the real API, only the columns asked for come back.
        data: row ? Object.fromEntries(Object.entries(row).filter(([column]) => columns.includes(column))) : null,
        error: null,
      });
      const query = {
        select: (list: string) => {
          columns = list.split(",").map((column) => column.trim());
          return query;
        },
        eq: () => query,
        order: async () => ({ data: [], error: null }),
        single: answer,
        maybeSingle: answer,
      };
      return query;
    },
  }),
}));

const { default: GroupDetailsSettingsPage } = await import("./page");

async function open(): Promise<HTMLTextAreaElement | null> {
  const { prelude } = await prerender(await GroupDetailsSettingsPage({ params: Promise.resolve({ groupId: "g1" }) }));
  const page = new DOMParser().parseFromString(await new Response(prelude).text(), "text/html");
  expect(page.querySelector("#group-name")).not.toBeNull();
  return page.querySelector("#supper_about_hosting");
}

beforeEach(() => {
  settingsRow = { supper_club_enabled: true, supper_about_hosting: TEXT };
});

describe("About hosting when Details opens", () => {
  it("holds the saved text", async () => {
    expect((await open())?.value).toBe(TEXT);
  });

  it("is blank when no text is saved", async () => {
    settingsRow = { supper_club_enabled: true, supper_about_hosting: null };
    expect((await open())?.value).toBe("");
  });

  it("isn't shown while the Supper club is off", async () => {
    settingsRow = { supper_club_enabled: false, supper_about_hosting: TEXT };
    expect(await open()).toBeNull();
  });
});
