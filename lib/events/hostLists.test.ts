import { describe, expect, it } from "vitest";
import { answersForDate, namedOutsideGroup } from "./hostLists";

const KEY = { eventId: "e1", date: "2026-10-04", editedId: null };
const own = { event_id: "e1", user_id: "a", status: "no" as const, occurrence_date: KEY.date, waiting_order: null, from_series: false };

describe("answersForDate", () => {
  it("fills in the household's answer for every date only where the date has none", () => {
    const answers = answersForDate(new Map([["a", own]]), KEY, ["a", "b", "c"], { a: "yes", b: "yes" });
    expect([...answers].map(([id, row]) => [id, row.status])).toEqual([["a", "no"], ["b", "yes"]]);
  });

  it("is the date's own rows when no answer for every date counts", () => {
    expect([...answersForDate(new Map([["a", own]]), KEY, ["b"], undefined).keys()]).toEqual(["a"]);
  });
});

it("namedOutsideGroup() gives someone hidden no household", () => {
  const row = { id: "a", first_name: "A", last_name: "B", preferred_name: null, suffix: null, avatar_url: null, family_id: "f1" };
  expect(namedOutsideGroup([{ ...row, is_unlisted: false }, { ...row, id: "b", is_unlisted: true }])).toEqual([row, { ...row, id: "b", family_id: null }]);
});
