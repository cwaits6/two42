import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: { code: string } | null };
let answers: Record<"root" | "edited" | "event_answer_choices" | "notification_choices", Answer>;
let filters: Record<string, [string, unknown][]>;

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const mine: [string, unknown][] = [];
      const chain = {
        select: () => chain,
        order: () => chain,
        eq: (column: string, value: unknown) => {
          mine.push([column, value]);
          return chain;
        },
        maybeSingle: async () => {
          const key = table === "events" ? "root" : (table as keyof typeof answers);
          filters[key] = mine;
          return answers[key];
        },
        range: async () => {
          filters.edited = mine;
          return answers.edited;
        },
      };
      return chain;
    },
  }),
}));

const { getAnswerNotices } = await import("./answerNoticesRead");

const ok = (data: unknown): Answer => ({ data, error: null });
const SERIES = {
  id: "s1",
  start_time: "2026-01-01T15:00:00Z",
  end_time: null,
  is_rsvp_enabled: true,
  recurrence_frequency: "weekly",
  recurrence_end_mode: "never",
};
const read = (event = { id: "s1", series_id: null as string | null }) => getAnswerNotices(event, "me", "America/New_York");

beforeEach(() => {
  filters = {};
  answers = {
    root: ok(SERIES),
    edited: ok([]),
    event_answer_choices: ok(null),
    notification_choices: ok({ push_answers: true, email_answers: false }),
  };
  logError.mockClear();
});

describe("getAnswerNotices", () => {
  it("is Once a day for a host who never chose, with their switches", async () => {
    expect(await read()).toEqual({ choice: "daily", push: true, email: false, repeats: true });
  });

  it("reads the one choice for every date from an edited date's page", async () => {
    answers.event_answer_choices = ok({ choice: "each" });
    expect(await read({ id: "x1", series_id: "s1" })).toMatchObject({ choice: "each" });
    expect(filters.root).toEqual([["id", "s1"]]);
    expect(filters.event_answer_choices).toEqual([["event_id", "s1"], ["profile_id", "me"]]);
  });

  it("is nothing for an event with no answers to come", async () => {
    answers.root = ok({ ...SERIES, is_rsvp_enabled: false });
    expect(await read()).toBeNull();
  });

  it.each(["root", "edited", "event_answer_choices", "notification_choices"] as const)(
    "is nothing, never a guess, when %s can't be read",
    async (table) => {
      answers[table] = { data: null, error: { code: "57014" } };
      expect(await read()).toBeNull();
      expect(logError).toHaveBeenCalledOnce();
    },
  );
});
