// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (profile_id: string, since_year: number | null) => ({
  profile_id,
  since_year,
  since_month: since_year === null ? null : 9,
  since_day: null,
  since_origin: null,
  changed_by: null,
  joined_year: null,
  joined_month: null,
});
type Answer = { data: unknown[] | null; error: { code: string } | null };
let answers: Record<string, Answer | Promise<Answer>>;
// Answers one page of the group's rows, so the hook's paged read ends on an empty one.
const rpc = vi.fn((_name: string, args: { _group_id: string }) => ({
  order: () => ({
    range: async (from: number, to: number) => {
      const answer = await answers[args._group_id];
      return { ...answer, data: answer.data?.slice(from, to + 1) ?? null };
    },
  }),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { useGroupDates } = await import("./useGroupDates");

let root: Root;
const probe: { seen: ReturnType<typeof useGroupDates> | null } = { seen: null };

// One component for every render, so the hook keeps its state from one group to the next.
function Probe({ groupId, report }: { groupId: string | null; report: (seen: ReturnType<typeof useGroupDates>) => void }) {
  const dates = useGroupDates(groupId);
  useEffect(() => report(dates));
  return null;
}
const report = (seen: ReturnType<typeof useGroupDates>) => {
  probe.seen = seen;
};

async function show(groupId: string | null) {
  await act(async () => root.render(createElement(Probe, { groupId, report })));
}

beforeEach(() => {
  rpc.mockClear();
  answers = {
    g1: { data: [row("ava", 2015), row("ben", null)], error: null },
    g2: { data: [row("cal", 2020)], error: null },
    broken: { data: null, error: { code: "XX000" } },
  };
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
});

it("reads nothing and holds no dates while the directory is not on one group", async () => {
  await show(null);
  expect(rpc).not.toHaveBeenCalled();
  expect(probe.seen!.dates).toEqual({});
});

it("reads the one group's dates by person", async () => {
  await show("g1");
  expect(rpc).toHaveBeenCalledWith("group_member_dates", { _group_id: "g1" });
  expect(probe.seen!.dates.ava.since).toEqual({ year: 2015, month: 9, day: null });
  expect(probe.seen!.dates.ben.since).toBeNull();
});

it("drops one group's dates on leaving for no group", async () => {
  await show("g1");
  expect(Object.keys(probe.seen!.dates)).toEqual(["ava", "ben"]);
  await show(null);
  expect(probe.seen!.dates).toEqual({});
});

it("shows no dates on the way to another group, until that group's own arrive", async () => {
  let answer!: (value: Answer) => void;
  answers.g2 = new Promise<Answer>((resolve) => (answer = resolve));
  await show("g1");
  expect(probe.seen!.status).toBe("ready");
  await show("g2");
  expect(probe.seen!.dates).toEqual({});
  expect(probe.seen!.status).toBe("loading");
  await act(async () => answer({ data: [row("cal", 2020)], error: null }));
  expect(Object.keys(probe.seen!.dates)).toEqual(["cal"]);
  expect(probe.seen!.status).toBe("ready");
});

it("shows no dates when the read fails, and says it failed", async () => {
  await show("broken");
  expect(probe.seen!.dates).toEqual({});
  expect(probe.seen!.status).toBe("failed");
});

it("keeps the dates it has while a reload is on its way, and says they are not the latest", async () => {
  await show("g1");
  let answer!: (value: Answer) => void;
  answers.g1 = new Promise<Answer>((resolve) => (answer = resolve));
  await act(async () => probe.seen!.reload());
  expect(probe.seen!.status).toBe("loading");
  expect(probe.seen!.dates.ava.since?.year).toBe(2015);
  await act(async () => answer({ data: [row("ava", 2014)], error: null }));
  expect(probe.seen!.status).toBe("ready");
  expect(probe.seen!.dates.ava.since?.year).toBe(2014);
});

it("reads again on reload", async () => {
  await show("g1");
  answers.g1 = { data: [row("ava", 2014)], error: null };
  rpc.mockClear();
  await act(async () => probe.seen!.reload());
  expect(rpc).toHaveBeenCalled();
  expect(probe.seen!.dates.ava.since?.year).toBe(2014);
});
