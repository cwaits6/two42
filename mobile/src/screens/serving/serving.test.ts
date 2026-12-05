import type { ServingIndexRead, ServingSignup, ServingTeamRead } from "@/data/servingBackend";

import { coverageLine, servingList, sortRoster } from "./servingList";
import { cancelPrompt, teamPage } from "./servingTeam";
import { allWeeksLabel, alsoServe, attendeesFor, signupTitle, whoIsOn } from "./signupChoices";

// A Wednesday; the Sundays after it are Nov 8, 15, 22 and 29.
const TODAY = "2026-11-04";
const ROLLING = { enabled: true, schedule: "rolling" as const, window_weeks: 4, date_from: null, date_to: null, extra_weeks: 2 };

const person = (id: string, first: string, last = "Mockingham") => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
});
const member = (id: string, first: string, is_leader = false) => ({ ...person(id, first), avatar_url: null, is_leader });
const team = (id: string, name: string, is_serving_role = true, description: string | null = null) => ({
  id,
  name,
  description,
  color: null,
  is_serving_role,
});

describe("coverageLine", () => {
  const window = ["2026-11-08", "2026-11-15"];

  it("counts the covered dates and names the next open one", () => {
    expect(coverageLine(window, new Set(["2026-11-08"]), TODAY)).toBe("1 of 2 dates covered · next open Sun, Nov 15");
  });

  it("leaves the next open date out when every date is taken", () => {
    expect(coverageLine(window, new Set(window), TODAY)).toBe("2 of 2 dates covered");
  });

  it("ignores a sign-up outside the window", () => {
    expect(coverageLine(window, new Set(["2027-01-03"]), TODAY)).toBe("0 of 2 dates covered · next open Sun, Nov 8");
  });
});

describe("sortRoster", () => {
  it("puts team leads first, then goes by name", () => {
    const sorted = sortRoster([member("1", "Noah"), member("2", "Chloe"), member("3", "Henry", true)]);
    expect(sorted.map((m) => m.first_name)).toEqual(["Henry", "Chloe", "Noah"]);
  });
});

describe("servingList", () => {
  const read = (memberships: Record<string, boolean>): ServingIndexRead => ({
    today: TODAY,
    teams: [team("s", "Serving Team"), team("w", "Welcome Team", true, "Greets people"), team("k", "Kitchen", false)],
    settings: { s: ROLLING, k: { ...ROLLING, enabled: false } },
    rosters: { s: [member("u1", "Henry")] },
    memberships,
    covered: { s: ["2026-11-08"] },
  });

  it("splits teams people sign up for from rosters, and leaves out a plain team", () => {
    const list = servingList(read({}), false);
    expect(list.signUp.map((t) => t.name)).toEqual(["Serving Team"]);
    expect(list.roster.map((t) => t.name)).toEqual(["Welcome Team"]);
  });

  it("tells someone who is not on a sign-up team that team members sign up", () => {
    const [card] = servingList(read({}), false).signUp;
    expect(card.lines).toEqual(["1 of 4 dates covered · next open Sun, Nov 15", "Team members sign up"]);
    expect(card.opens).toBe(true);
  });

  it("tells a member they are on the team", () => {
    expect(servingList(read({ s: false }), false).signUp[0].lines[1]).toBe("You're on this team");
  });

  it("marks the team lead's own team, with neither line", () => {
    const [card] = servingList(read({ s: true }), false).signUp;
    expect(card.lead).toBe(true);
    expect(card.lines).toHaveLength(1);
  });

  it("says nothing more to someone who manages teams", () => {
    expect(servingList(read({}), true).signUp[0].lines).toHaveLength(1);
  });

  it("opens a roster for whoever manages teams or leads it, and for nobody else", () => {
    expect(servingList(read({ w: false }), false).roster[0]).toMatchObject({
      opens: false,
      lines: ["Greets people", "You're on this team"],
      showEmptyRoster: true,
    });
    expect(servingList(read({}), true).roster[0].opens).toBe(true);
    expect(servingList(read({ w: true }), false).roster[0].opens).toBe(true);
  });

  it("shows a team lead their own plain team with sign-ups off", () => {
    expect(servingList(read({ k: true }), false).roster.map((t) => t.name)).toEqual(["Welcome Team", "Kitchen"]);
  });
});

describe("teamPage", () => {
  const signup = (id: string, date: string, createdBy: string, ...attendees: ReturnType<typeof person>[]): ServingSignup => ({
    id,
    service_date: date,
    created_by: createdBy,
    attendees,
  });
  const read = (over: Partial<ServingTeamRead> = {}): ServingTeamRead => ({
    today: TODAY,
    team: team("s", "Serving Team", true, "Sundays"),
    settings: ROLLING,
    membership: { is_leader: false },
    dates: ["2026-11-08", "2026-11-15", "2026-11-22", "2026-12-06"],
    signups: [
      signup("a", "2026-11-08", "u2", person("u1", "Henry"), person("u2", "Chloe")),
      signup("b", "2026-11-22", "u9", person("u9", "Ava", "Sampleton")),
    ],
    past: [signup("p2", "2026-11-01", "u9", person("u9", "Ava", "Sampleton")), signup("p1", "2026-10-18", "u1", person("u1", "Henry"))],
    spouse: null,
    ...over,
  });

  it("groups the dates by month, each with whoever is on it", () => {
    const page = teamPage(read(), "u1", false);
    expect(page.months.map((m) => [m.title, m.rows.length])).toEqual([
      ["November", 3],
      ["December", 1],
    ]);
    const [first, second, third] = page.months[0].rows;
    expect(first).toMatchObject({ label: "Sun, Nov 8", mine: true });
    expect(first.entry).toMatchObject({ label: "Chloe & Henry Mockingham", ownLabel: "You & Chloe", attendeeIds: ["u2", "u1"] });
    expect(second.entry).toBeNull();
    expect(third).toMatchObject({ mine: false });
    expect(third.entry?.label).toBe("Ava Sampleton");
  });

  it("counts a date the viewer signed someone else up for as theirs", () => {
    const page = teamPage(read({ signups: [signup("a", "2026-11-08", "u1", person("u2", "Chloe"))] }), "u1", false);
    expect(page.months[0].rows[0].mine).toBe(true);
  });

  it("says how many dates are open under the name", () => {
    expect(teamPage(read(), "u1", false).subtitle).toMatch(/^2 open dates/);
  });

  it("lets a member of the team sign up, and whoever manages teams, and nobody else", () => {
    expect(teamPage(read(), "u1", false)).toMatchObject({ canSignUp: true, canManage: false });
    expect(teamPage(read({ membership: null }), "u1", false).canSignUp).toBe(false);
    expect(teamPage(read({ membership: null }), "u1", true)).toMatchObject({ canSignUp: true, canManage: true });
    expect(teamPage(read({ membership: { is_leader: true } }), "u1", false).canManage).toBe(true);
  });

  it("shows the description, not open dates, while sign-ups are off", () => {
    const page = teamPage(read({ settings: null }), "u1", true);
    expect(page).toMatchObject({ signUpsOn: false, subtitle: "Sundays" });
  });

  it("lists every past date since the earliest sign-up, newest first, open ones included", () => {
    expect(teamPage(read(), "u1", false).history).toEqual([
      { date: "2026-11-01", label: "Sun, Nov 1", name: "Ava Sampleton" },
      { date: "2026-10-25", label: "Sun, Oct 25", name: null },
      { date: "2026-10-18", label: "Sun, Oct 18", name: "Henry Mockingham" },
    ]);
    expect(teamPage(read({ past: [] }), "u1", false).history).toEqual([]);
  });
});

describe("cancelPrompt", () => {
  const entry = { id: "a", date: "2026-11-08", createdBy: "u9", attendeeIds: ["u9"], label: "Ava Sampleton", ownLabel: "Ava Sampleton" };

  it("asks the viewer about their own date", () => {
    expect(cancelPrompt({ date: "2026-11-08", label: "Sun, Nov 8", entry, mine: true })).toEqual({
      title: "Cancel your serving for Sun, Nov 8?",
      message: "That date will open back up for someone else.",
      confirm: "Cancel serving",
    });
  });

  it("names whoever a manager is taking off a date", () => {
    expect(cancelPrompt({ date: "2026-11-08", label: "Sun, Nov 8", entry, mine: false })).toEqual({
      title: "Remove Ava Sampleton from Sun, Nov 8?",
      confirm: "Remove from date",
    });
  });
});

describe("the sign-up choices", () => {
  it("asks about the following dates by name", () => {
    expect(alsoServe(["2026-11-15"], TODAY)).toBe("Also serve Sun, Nov 15?");
    expect(alsoServe(["2026-11-15", "2026-11-22"], TODAY)).toBe("Also serve Sun, Nov 15 and Sun, Nov 22?");
  });

  it("heads the sheet with what is being asked", () => {
    expect(signupTitle("2026-11-08", TODAY, "Chloe", [])).toBe("Who's serving Nov 8?");
    expect(signupTitle("2026-11-08", TODAY, "Chloe", ["2026-11-15"])).toBe("Sun, Nov 8");
    expect(signupTitle("2026-11-08", TODAY, null, ["2026-11-15"])).toBe("Also serve Sun, Nov 15?");
  });

  it("counts the first date in the weeks", () => {
    expect(allWeeksLabel(["2026-11-15"])).toBe("Yes, both weeks");
    expect(allWeeksLabel(["2026-11-15", "2026-11-22"])).toBe("Yes, all 3 weeks");
  });

  it("starts Change on who is serving, and sends who was picked", () => {
    expect(whoIsOn(["me", "sp"], "me", "sp")).toBe("both");
    expect(whoIsOn(["sp"], "me", "sp")).toBe("spouse");
    expect(whoIsOn(["me"], "me", "sp")).toBe("me");
    expect(attendeesFor("both", "me", "sp")).toEqual(["me", "sp"]);
    expect(attendeesFor("spouse", "me", "sp")).toEqual(["sp"]);
    expect(attendeesFor("me", "me", "sp")).toEqual(["me"]);
  });
});
