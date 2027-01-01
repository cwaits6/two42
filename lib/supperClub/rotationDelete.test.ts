import { describe, expect, it } from "vitest";
import { deleteNotices, rotationDeleteText, type RotationDeleteRows } from "./rotationDelete";

const NOW = new Date("2031-02-01T12:00:00Z");
const PAST = "2031-01-04T00:00:00Z";
const SOON = "2031-02-08T00:00:00Z";
const LATER = "2031-03-08T00:00:00Z";

/** Parties by id with their people; "couple" is two people, every other party one named like it. */
function rows(extra: Partial<RotationDeleteRows> & { who?: string[] } = {}): RotationDeleteRows {
  const { who = [], ...rest } = extra;
  const parties = rest.parties ?? who.map((id) => ({ id, status: "signed_up" }));
  return {
    status: "published",
    format: "same_table_one_host",
    parties,
    members: parties.flatMap((p) =>
      (p.id === "couple" ? ["ann", "bob"] : [p.id]).map((profile_id) => ({ party_id: p.id, profile_id })),
    ),
    dates: [],
    tables: [],
    seats: [],
    suppers: [],
    ...rest,
  };
}

const seat = (table_id: string, party_id: string, left_at: string | null = null) => ({ table_id, party_id, left_at });
const told = (r: RotationDeleteRows) => Object.fromEntries(deleteNotices(r, NOW).map((p) => [p.profileId, p.notice]));

describe("who is told", () => {
  it("is everyone signed up while taking sign-ups, and nobody for a draft or an ended rotation", () => {
    expect(told(rows({ status: "open", who: ["couple", "cat"] }))).toEqual({ ann: "signed_up", bob: "signed_up", cat: "signed_up" });
    expect(told(rows({ status: "draft", who: ["cat"] }))).toEqual({ cat: null });
    expect(told(rows({ status: "ended", who: ["cat"], tables: [], suppers: [] }))).toEqual({ cat: null });
  });

  it("leaves out a party that withdrew", () => {
    expect(told(rows({ status: "open", parties: [{ id: "cat", status: "withdrawn" }] }))).toEqual({});
  });

  it("goes by the suppers still to come at a table that stays the same", () => {
    const r = rows({
      parties: [
        { id: "couple", status: "signed_up" },
        { id: "done", status: "signed_up" },
        { id: "unseated", status: "signed_up" },
        { id: "moved", status: "signed_up" },
        { id: "wait", status: "waitlisted" },
      ],
      dates: [
        { id: "d1", starts_at: PAST },
        { id: "d2", starts_at: SOON },
      ],
      tables: [
        { id: "t1", rotation_date_id: null },
        { id: "t2", rotation_date_id: null },
      ],
      seats: [seat("t1", "couple"), seat("t2", "done"), seat("t1", "moved", PAST)],
      suppers: [
        { table_id: "t1", rotation_date_id: "d1", starts_at: PAST },
        { table_id: "t1", rotation_date_id: "d2", starts_at: SOON },
        { table_id: "t2", rotation_date_id: "d1", starts_at: PAST },
      ],
    });
    expect(told(r)).toEqual({ ann: "supper", bob: "supper", done: null, unseated: "waiting", moved: "waiting", wait: "waiting" });
  });

  it("counts a party with no table for a date still to come as waiting when tables change each supper", () => {
    const r = rows({
      format: "new_tables",
      who: ["both", "first", "past"],
      dates: [
        { id: "d1", starts_at: PAST },
        { id: "d2", starts_at: SOON },
      ],
      tables: [
        { id: "t1", rotation_date_id: "d1" },
        { id: "t2", rotation_date_id: "d2" },
      ],
      seats: [seat("t1", "both"), seat("t2", "both"), seat("t2", "first"), seat("t1", "past")],
      suppers: [
        { table_id: "t1", rotation_date_id: "d1", starts_at: PAST },
        { table_id: "t2", rotation_date_id: "d2", starts_at: SOON },
      ],
    });
    expect(told(r)).toEqual({ both: "supper", first: "supper", past: "waiting" });
    // A date with no suppers is still to come until its own start passes.
    const noSuppers = { ...r, suppers: r.suppers.slice(0, 1), tables: r.tables.slice(0, 1), seats: [seat("t1", "past")] };
    expect(told(noSuppers)).toMatchObject({ past: "waiting" });
    expect(told({ ...noSuppers, dates: r.dates.slice(0, 1) })).toMatchObject({ past: null });
  });

  it("goes by a moved supper's own time, not its date's", () => {
    const r = rows({
      format: "new_tables",
      who: ["cat", "dan"],
      dates: [{ id: "d1", starts_at: PAST }],
      tables: [
        { id: "t1", rotation_date_id: "d1" },
        { id: "t2", rotation_date_id: "d1" },
      ],
      seats: [seat("t1", "cat"), seat("t2", "dan")],
      suppers: [
        { table_id: "t1", rotation_date_id: "d1", starts_at: LATER },
        { table_id: "t2", rotation_date_id: "d1", starts_at: PAST },
      ],
    });
    expect(told(r)).toEqual({ cat: "supper", dan: null });
  });

  it("no longer counts a supper once its start time is reached", () => {
    const r = rows({
      who: ["cat"],
      tables: [{ id: "t1", rotation_date_id: null }],
      seats: [seat("t1", "cat")],
      suppers: [{ table_id: "t1", rotation_date_id: "d1", starts_at: NOW.toISOString() }],
    });
    expect(told(r)).toEqual({ cat: null });
  });
});

describe("the confirmation", () => {
  const text = (r: RotationDeleteRows, me = "leader") => rotationDeleteText(r, me, NOW);

  it("for a draft", () => {
    expect(text(rows({ status: "draft" }))).toBe("Its dates go with it. Nobody is told. This can't be undone.");
  });

  it("while taking sign-ups", () => {
    expect(text(rows({ status: "open", who: ["couple", "leader"] }))).toBe(
      "3 people are signed up. The dates and sign-ups go with it, and the people signed up are told it's off. This can't be undone.",
    );
    expect(text(rows({ status: "open", who: ["cat"] }))).toBe(
      "1 person is signed up. The dates and sign-ups go with it, and the people signed up are told it's off. This can't be undone.",
    );
    expect(text(rows({ status: "open", who: ["leader"] }))).toBe(
      "Only you are signed up. The dates and your sign-up go with it, and nobody is told. This can't be undone.",
    );
    expect(text(rows({ status: "open" }))).toBe(
      "Nobody has signed up. Its dates go with it, and nobody is told. This can't be undone.",
    );
  });

  /** One table with a supper at `startsAt`, these parties at it and these waiting. */
  const published = (startsAt: string, seated: string[], waiting: string[]) =>
    rows({
      parties: [
        ...seated.map((id) => ({ id, status: "signed_up" })),
        ...waiting.map((id) => ({ id, status: "waitlisted" })),
      ],
      dates: [{ id: "d1", starts_at: startsAt }],
      tables: [{ id: "t1", rotation_date_id: null }],
      seats: seated.map((id) => seat("t1", id)),
      suppers: [{ table_id: "t1", rotation_date_id: "d1", starts_at: startsAt }],
    });
  const goes = "The dates, sign-ups, tables, suppers, replies and what people said they'd bring go with it.";

  it.each([
    ["others with a supper and others waiting", published(SOON, ["cat"], ["dan"]), "2 people are", "Everyone with a supper still to come, or waiting for a table, is told it's off."],
    ["others with a supper", published(SOON, ["couple"], ["leader"]), "3 people are", "Everyone with a supper still to come is told it's off."],
    ["others waiting", published(SOON, ["leader"], ["cat"]), "2 people are", "Everyone waiting for a table is told it's off."],
    ["others waiting once every supper has happened", published(PAST, ["cat"], ["dan"]), "2 people are", "Everyone waiting for a table is told it's off."],
    ["only the person deleting", published(SOON, ["leader"], []), "1 person is", "Nobody else has a supper still to come or is waiting for a table, so nobody is told."],
    ["nobody", published(PAST, ["couple", "cat"], []), "3 people are", "No suppers are still to come, so nobody is told."],
  ])("for a published rotation with %s", (_name, r, count, who) => {
    expect(text(r)).toBe(`${count} signed up. ${goes} ${who} This can't be undone.`);
  });

  it("for a published rotation everyone withdrew from", () => {
    expect(text(rows({ parties: [{ id: "cat", status: "withdrawn" }] }))).toBe(
      "Nobody is signed up. The dates, tables and suppers go with it, and nobody is told. This can't be undone.",
    );
  });

  it("for an ended rotation", () => {
    const ended =
      "The dates, sign-ups, tables, suppers, replies and what people said they'd bring go with it, and members no longer see their past suppers. Nobody is told. This can't be undone.";
    expect(text(rows({ status: "ended", who: ["couple"] }))).toBe(`2 people signed up. ${ended}`);
    expect(text(rows({ status: "ended", who: ["leader"] }))).toBe(`1 person signed up. ${ended}`);
    expect(text(rows({ status: "ended" }))).toBe("Nobody signed up. The dates go with it, and nobody is told. This can't be undone.");
  });
});
