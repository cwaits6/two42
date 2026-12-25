// @vitest-environment jsdom
import { act, createElement } from "react";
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
let answers: Record<string, { data: unknown[] | null; error: { code: string } | null }>;
const rpc = vi.fn(async (_name: string, args: { _group_id: string }) => answers[args._group_id]);
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { useGroupDates } = await import("./useGroupDates");

let root: Root;
let seen!: ReturnType<typeof useGroupDates>;

async function show(groupId: string | null) {
  await act(async () =>
    root.render(
      createElement(() => {
        seen = useGroupDates(groupId);
        return null;
      }),
    ),
  );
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
  expect(seen.dates).toEqual({});
});

it("reads the one group's dates by person", async () => {
  await show("g1");
  expect(rpc).toHaveBeenCalledWith("group_member_dates", { _group_id: "g1" });
  expect(seen.dates.ava.since).toEqual({ year: 2015, month: 9, day: null });
  expect(seen.dates.ben.since).toBeNull();
});

it("drops one group's dates on the way to another, and on leaving for no group", async () => {
  await show("g1");
  await show("g2");
  expect(Object.keys(seen.dates)).toEqual(["cal"]);
  await show(null);
  expect(seen.dates).toEqual({});
});

it("shows no dates when the read fails", async () => {
  await show("broken");
  expect(seen.dates).toEqual({});
});

it("reads again on reload", async () => {
  await show("g1");
  answers.g1 = { data: [row("ava", 2014)], error: null };
  await act(async () => seen.reload());
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(seen.dates.ava.since?.year).toBe(2014);
});
