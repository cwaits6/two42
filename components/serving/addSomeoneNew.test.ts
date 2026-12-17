import { afterEach, describe, expect, it, vi } from "vitest";
import { EMAIL_IN_USE, CONTACT_NOT_SAVED } from "@/app/api/groups/[groupId]/members/without-account/response";
import { INVITE_IN_USE } from "@/app/api/groups/[groupId]/members/[profileId]/response";
import { addSomeoneNew, addToTeamThenDate, assignToDate, type AddSomeoneNewInput, type AddSomeoneNewSteps } from "./addSomeoneNew";

const RUTH = "p-ruth";

const INPUT: AddSomeoneNewInput = {
  groupId: "g1",
  groupName: "Young Families",
  teamId: "t1",
  teamName: "Welcome desk",
  date: "2026-11-08",
  dateLabel: "Nov 8",
  draft: { firstName: " Ruth ", lastName: "Rowe", email: "", phone: "" },
  invite: true,
};
const WITH_EMAIL = { ...INPUT, draft: { ...INPUT.draft, email: " ruth@example.test " } };

function steps(over: Partial<AddSomeoneNewSteps> = {}) {
  const calls: string[] = [];
  const s = {
    add: vi.fn(async () => {
      calls.push("add");
      return { id: RUTH, errors: null };
    }),
    joinTeam: vi.fn(async () => {
      calls.push("team");
      return null;
    }),
    assign: vi.fn(async () => {
      calls.push("date");
      return null;
    }),
    invite: vi.fn(async () => {
      calls.push("invite");
      return { sent: true as const };
    }),
    ...over,
  } as unknown as { [K in keyof AddSomeoneNewSteps]: ReturnType<typeof vi.fn> & AddSomeoneNewSteps[K] };
  return { s, calls };
}

describe("addSomeoneNew", () => {
  it("adds to the group, then the team, then the date, and sends no invite without an email", async () => {
    const { s, calls } = steps();
    const result = await addSomeoneNew(INPUT, s);
    expect(calls).toEqual(["add", "team", "date"]);
    expect(s.add).toHaveBeenCalledWith("g1", INPUT.draft);
    expect(s.joinTeam).toHaveBeenCalledWith({ id: RUTH, name: "Ruth Rowe" }, { id: "t1", name: "Welcome desk" }, true);
    expect(s.assign).toHaveBeenCalledWith(INPUT, [RUTH]);
    expect(s.invite).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, profileId: RUTH, message: "Ruth Rowe is serving on Nov 8.", warning: false });
  });

  it("sends the invite last, to the new member and the address entered, when the box is ticked", async () => {
    const { s, calls } = steps();
    const result = await addSomeoneNew(WITH_EMAIL, s);
    expect(calls).toEqual(["add", "team", "date", "invite"]);
    expect(s.invite).toHaveBeenCalledWith("g1", RUTH, "ruth@example.test");
    expect(result).toMatchObject({
      ok: true,
      message: "Ruth Rowe is serving on Nov 8. We emailed them an invite to two42.",
    });
  });

  it("sends no invite when the box is unticked", async () => {
    const { s, calls } = steps();
    const result = await addSomeoneNew({ ...WITH_EMAIL, invite: false }, s);
    expect(calls).toEqual(["add", "team", "date"]);
    expect(result).toMatchObject({ ok: true, message: "Ruth Rowe is serving on Nov 8." });
  });

  it("passes the signup through when changing who is on a taken date", async () => {
    const { s } = steps();
    const changing = { ...INPUT, signupId: "s1" };
    await addSomeoneNew(changing, s);
    expect(s.assign).toHaveBeenCalledWith(changing, [RUTH]);
  });

  it("stops before anything else when the add is refused, and returns the field messages", async () => {
    const { s, calls } = steps({
      add: vi.fn(async () => ({ id: null, errors: { firstName: "Forbidden" } })),
    });
    const result = await addSomeoneNew(WITH_EMAIL, s);
    expect(calls).toEqual([]);
    expect(result).toEqual({ ok: false, step: "add", errors: { firstName: "Forbidden" } });
  });

  for (const refusal of [EMAIL_IN_USE, CONTACT_NOT_SAVED]) {
    it(`still puts them on the date without the email, and sends no invite, on "${refusal}"`, async () => {
      const { s, calls } = steps({
        add: vi.fn(async () => ({ id: RUTH, errors: { email: refusal } })),
      });
      const result = await addSomeoneNew(WITH_EMAIL, s);
      expect(calls).toEqual(["team", "date"]);
      expect(s.invite).not.toHaveBeenCalled();
      expect(result).toEqual({
        ok: true,
        profileId: RUTH,
        message: `Ruth Rowe is serving on Nov 8. ${refusal}`,
        warning: true,
      });
    });
  }

  it("keeps the add and names the team step when the team refuses", async () => {
    const { s, calls } = steps({
      joinTeam: vi.fn(async () => "Couldn't add Ruth Rowe to Welcome desk. Try again."),
    });
    const result = await addSomeoneNew(WITH_EMAIL, s);
    expect(calls).toEqual(["add"]);
    expect(s.assign).not.toHaveBeenCalled();
    expect(s.invite).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: false,
      step: "team",
      profileId: RUTH,
      message: "Added Ruth Rowe to Young Families. Couldn't add Ruth Rowe to Welcome desk. Try again.",
    });
  });

  it("keeps the group and team and names the date step when the date is taken", async () => {
    const { s, calls } = steps({ assign: vi.fn(async () => "Someone is already on that date.") });
    const result = await addSomeoneNew(WITH_EMAIL, s);
    expect(calls).toEqual(["add", "team"]);
    expect(s.invite).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: false,
      step: "date",
      profileId: RUTH,
      message: "Added Ruth Rowe to Welcome desk, but the date wasn't saved: Someone is already on that date.",
    });
  });

  it("keeps the refused email in the message when a later step fails", async () => {
    const team = steps({
      add: vi.fn(async () => ({ id: RUTH, errors: { email: EMAIL_IN_USE } })),
      joinTeam: vi.fn(async () => "Couldn't add Ruth Rowe to Welcome desk. Try again."),
    });
    expect(await addSomeoneNew(WITH_EMAIL, team.s)).toMatchObject({
      step: "team",
      message: `Added Ruth Rowe to Young Families. Couldn't add Ruth Rowe to Welcome desk. Try again. ${EMAIL_IN_USE}`,
    });

    const date = steps({
      add: vi.fn(async () => ({ id: RUTH, errors: { email: EMAIL_IN_USE } })),
      assign: vi.fn(async () => "Someone is already on that date."),
    });
    expect(await addSomeoneNew(WITH_EMAIL, date.s)).toMatchObject({
      step: "date",
      message: `Added Ruth Rowe to Welcome desk, but the date wasn't saved: Someone is already on that date. ${EMAIL_IN_USE}`,
    });
  });

  it("keeps the date and names the invite step when the invite is refused", async () => {
    const { s, calls } = steps({
      invite: vi.fn(async () => ({ sent: false as const, error: INVITE_IN_USE, field: "email" as const })),
    });
    const result = await addSomeoneNew(WITH_EMAIL, s);
    expect(calls).toEqual(["add", "team", "date"]);
    expect(result).toEqual({
      ok: false,
      step: "invite",
      profileId: RUTH,
      message: `Ruth Rowe is serving on Nov 8, but the invite wasn't sent: ${INVITE_IN_USE}`,
    });
  });
});

describe("addToTeamThenDate", () => {
  const DATE = { teamId: "t1", teamName: "Welcome desk", date: "2026-11-08" };
  const ISAAC = { id: "p-isaac", name: "Isaac Seedly" };

  it("adds the person to the team, then puts them on the date", async () => {
    const { s, calls } = steps();
    expect(await addToTeamThenDate(DATE, ISAAC, s)).toEqual({ joined: true, error: null });
    expect(calls).toEqual(["team", "date"]);
    expect(s.joinTeam).toHaveBeenCalledWith(ISAAC, { id: "t1", name: "Welcome desk" }, true);
    expect(s.assign).toHaveBeenCalledWith(DATE, ["p-isaac"]);
  });

  it("stops when they could not be added to the team", async () => {
    const { s, calls } = steps({ joinTeam: vi.fn(async () => "Couldn't add Isaac Seedly to Welcome desk. Try again.") });
    expect(await addToTeamThenDate(DATE, ISAAC, s)).toEqual({
      joined: false,
      error: "Couldn't add Isaac Seedly to Welcome desk. Try again.",
    });
    expect(calls).toEqual([]);
    expect(s.assign).not.toHaveBeenCalled();
  });

  it("says they are on the team but not the date when the date fails", async () => {
    const { s } = steps({ assign: vi.fn(async () => "Someone is already on that date.") });
    expect(await addToTeamThenDate(DATE, ISAAC, s)).toEqual({
      joined: true,
      error: "Added Isaac Seedly to Welcome desk, but the date wasn't saved: Someone is already on that date.",
    });
  });
});

describe("assignToDate", () => {
  const fetchMock = vi.fn();
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("posts an open date and says when someone is already on it", async () => {
    vi.stubGlobal("fetch", fetchMock.mockResolvedValue({ ok: false, status: 409 }));
    expect(await assignToDate({ teamId: "t1", date: "2026-11-08" }, [RUTH])).toBe("Someone is already on that date.");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/assignments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ teamId: "t1", serviceDate: "2026-11-08", profileIds: [RUTH] }),
      }),
    );
  });

  it("patches a taken date with a couple", async () => {
    vi.stubGlobal("fetch", fetchMock.mockResolvedValue({ ok: true, status: 200 }));
    expect(await assignToDate({ teamId: "t1", date: "2026-11-08", signupId: "s1" }, [RUTH, "p-ben"])).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/assignments",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ signupId: "s1", profileIds: [RUTH, "p-ben"] }) }),
    );
  });

  it("says the connection failed when the request never got an answer", async () => {
    vi.stubGlobal("fetch", fetchMock.mockRejectedValue(new TypeError("offline")));
    expect(await assignToDate({ teamId: "t1", date: "2026-11-08" }, [RUTH])).toBe(
      "Couldn't add them to the date. Check your connection and try again.",
    );
  });
});
