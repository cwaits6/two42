import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

type Result = { data: unknown; error: { code: string } | null };
let organizations: Result;
let conversations: Result;
const selected: Record<string, string> = {};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) => {
        selected[table] = columns;
        return { maybeSingle: async () => organizations };
      },
    }),
    rpc: (name: string) => ({
      select: async (columns: string) => {
        selected[name] = columns;
        return conversations;
      },
    }),
  }),
}));

const { getEventChatOpen, getGroupChatOn, getMessagesOn, getUnreadConversations } = await import("./web");
const { logError } = await import("@/lib/log");

beforeEach(() => {
  vi.mocked(logError).mockClear();
  for (const key of Object.keys(selected)) delete selected[key];
});

describe("getMessagesOn", () => {
  it("is on only when the church's switch is on", async () => {
    organizations = { data: { messages_enabled: true }, error: null };
    expect(await getMessagesOn()).toBe(true);
    organizations = { data: { messages_enabled: false }, error: null };
    expect(await getMessagesOn()).toBe(false);
    expect(selected.organizations).toBe("messages_enabled");
  });

  it("is off when the switch can't be read, and when no church is visible", async () => {
    organizations = { data: null, error: { code: "57014" } };
    expect(await getMessagesOn()).toBe(false);
    expect(logError).toHaveBeenCalledTimes(1);
    organizations = { data: null, error: null };
    expect(await getMessagesOn()).toBe(false);
  });
});

describe("getUnreadConversations", () => {
  it("asks for the sequence numbers and mute, and nothing that names a conversation", async () => {
    conversations = {
      data: [
        { last_seq: 4, last_read_seq: 1, muted: false },
        { last_seq: 4, last_read_seq: 4, muted: false },
        { last_seq: 9, last_read_seq: 0, muted: true },
      ],
      error: null,
    };
    expect(await getUnreadConversations()).toBe(1);
    expect(selected.conversation_list).toBe("last_seq, last_read_seq, muted");
  });

  it("is null, not zero, when the count can't be read", async () => {
    conversations = { data: null, error: { code: "57014" } };
    expect(await getUnreadConversations()).toBeNull();
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

function client(result: Result) {
  const filters: [string, unknown][] = [];
  const chain = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    maybeSingle: async () => result,
  };
  return { supabase: { from: () => chain } as unknown as SupabaseClient, filters };
}

describe("getGroupChatOn", () => {
  it("reads the group's row in the caller's org", async () => {
    const { supabase, filters } = client({ data: { chat_enabled: false }, error: null });
    expect(await getGroupChatOn(supabase, "org-1", "grp-1")).toBe(false);
    expect(filters).toEqual([
      ["org_id", "org-1"],
      ["group_id", "grp-1"],
    ]);
  });

  it("is on for a group that has saved no settings", async () => {
    expect(await getGroupChatOn(client({ data: null, error: null }).supabase, "org-1", "grp-1")).toBe(true);
  });

  it("is off when the setting can't be read", async () => {
    expect(await getGroupChatOn(client({ data: null, error: { code: "57014" } }).supabase, "org-1", "grp-1")).toBe(false);
  });
});

describe("getEventChatOpen", () => {
  it("is yes when the caller's own read returns the event's conversation, in their org", async () => {
    const { supabase, filters } = client({ data: { id: "cv-1" }, error: null });
    expect(await getEventChatOpen(supabase, "org-1", "evt-1")).toBe(true);
    expect(filters).toEqual([
      ["org_id", "org-1"],
      ["event_id", "evt-1"],
    ]);
  });

  it("is no when row security returns nothing, and when it can't be read", async () => {
    expect(await getEventChatOpen(client({ data: null, error: null }).supabase, "org-1", "evt-1")).toBe(false);
    expect(await getEventChatOpen(client({ data: null, error: { code: "57014" } }).supabase, "org-1", "evt-1")).toBe(false);
  });
});
