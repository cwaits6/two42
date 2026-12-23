import { logError } from "@/log";

import {
  addAnnouncementComment,
  deleteAnnouncementComment,
  readAnnouncementResponses,
  saveAnnouncementComment,
  setAnnouncementReaction,
} from "./announcementResponses";
import { ReadError } from "./backend";
import { failed, has, ok, pagingClient, recordingClient, type Statement } from "./recordingClient";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer = { userId: "me", orgId: "o1", firstName: "Henry", lastName: "Mockingham", preferredName: null, suffix: null } as Viewer;
const ROW = { id: "c1", announcement_id: "a1", author_id: "me", body: "See you there", created_at: "2026-12-01T10:00:00Z", edited_at: null };

beforeEach(() => jest.mocked(logError).mockClear());

describe("readAnnouncementResponses", () => {
  const answer = (statement: Statement) => {
    if (statement.table === "announcement_reactions") {
      return ok([
        { announcement_id: "a1", profile_id: "ann", emoji: "👍" },
        { announcement_id: "a1", profile_id: "me", emoji: "👍" },
        { announcement_id: "a1", profile_id: "hidden", emoji: "🎉" },
      ]);
    }
    if (statement.table === "announcement_comments") {
      return ok([{ ...ROW, id: "c0", author_id: "ann", body: "Count me in", edited_at: "2026-12-01T11:00:00Z" }, ROW]);
    }
    return ok([
      { id: "ann", first_name: "Ann", last_name: "Able", preferred_name: null, suffix: null },
      { id: "me", first_name: "Henry", last_name: "Mockingham", preferred_name: null, suffix: null },
    ]);
  };

  it("tallies the reactions and names each writer, the viewer as You and an unreadable person as A member", async () => {
    const { client } = pagingClient(answer);
    await expect(readAnnouncementResponses(client, viewer, "a1")).resolves.toEqual({
      reactions: [
        { emoji: "👍", count: 2, mine: true, names: ["Ann Able", "You"] },
        { emoji: "🎉", count: 1, mine: false, names: ["A member"] },
      ],
      comments: [
        { id: "c0", writer: "Ann Able", body: "Count me in", created_at: ROW.created_at, edited: true, mine: false },
        { id: "c1", writer: "Henry Mockingham", body: "See you there", created_at: ROW.created_at, edited: false, mine: true },
      ],
    });
  });

  it("names a hidden person who reacted or commented, and fails when hidden people can't be read", async () => {
    const { client } = pagingClient(answer, [hiddenPerson("hidden", "Ruth", "Fixtureton")]);
    const read = await readAnnouncementResponses(client, viewer, "a1");
    expect(read.reactions[1].names).toEqual(["Ruth Fixtureton"]);
    await expect(readAnnouncementResponses(pagingClient(answer, failed()).client, viewer, "a1")).rejects.toBeInstanceOf(ReadError);
  });

  it("scopes every read to the org and the announcement, oldest first, and reads only name columns", async () => {
    const { client, statements } = pagingClient(answer);
    await readAnnouncementResponses(client, viewer, "a1");
    for (const table of ["announcement_reactions", "announcement_comments"]) {
      const read = statements.find((s) => s.table === table)!;
      expect(has(read, "eq", "org_id", "o1")).toBe(true);
      expect(has(read, "eq", "announcement_id", "a1")).toBe(true);
      expect(read.filters.filter(([method]) => method === "order")).toEqual([["order", "created_at"], ["order", "id"]]);
    }
    const names = statements.find((s) => s.table === "profiles")!;
    expect(names.columns).toBe("id, first_name, last_name, preferred_name, suffix");
    expect(has(names, "eq", "org_id", "o1")).toBe(true);
    expect(has(names, "in", "id", ["ann", "me", "hidden"])).toBe(true);
  });

  it("reads no names when nobody reacted or commented", async () => {
    const { client, statements } = pagingClient(() => ok([]));
    await expect(readAnnouncementResponses(client, viewer, "a1")).resolves.toEqual({ reactions: [], comments: [] });
    expect(statements.some((s) => s.table === "profiles")).toBe(false);
  });

  it.each(["announcement_reactions", "announcement_comments", "profiles"])(
    "throws a logged read error when the %s read fails",
    async (table) => {
      const { client } = pagingClient((statement) => (statement.table === table ? failed() : answer(statement)));
      await expect(readAnnouncementResponses(client, viewer, "a1")).rejects.toBeInstanceOf(ReadError);
      expect(logError).toHaveBeenCalledTimes(1);
    },
  );
});

describe("setAnnouncementReaction", () => {
  it("adds a reaction with only the announcement and the emoji, and asks for the row back", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "r1" }]));
    await expect(setAnnouncementReaction(client, viewer, "a1", " 👍 ", true)).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ table: "announcement_reactions", op: "insert", columns: "id" });
    expect(statements[0].values).toEqual({ announcement_id: "a1", emoji: "👍" });
  });

  it("counts a reaction that is already there as added", async () => {
    const { client } = recordingClient(() => failed("23505"));
    await expect(setAnnouncementReaction(client, viewer, "a1", "👍", true)).resolves.toEqual({ ok: true });
    expect(logError).not.toHaveBeenCalled();
  });

  it("removes only the member's own reaction with that emoji", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "r1" }]));
    await expect(setAnnouncementReaction(client, viewer, "a1", "👍", false)).resolves.toEqual({ ok: true });
    const [remove] = statements;
    expect(remove).toMatchObject({ table: "announcement_reactions", op: "delete", columns: "id" });
    for (const filter of [["org_id", "o1"], ["announcement_id", "a1"], ["profile_id", "me"], ["emoji", "👍"]]) {
      expect(has(remove, "eq", ...filter)).toBe(true);
    }
  });

  it.each([true, false])("refuses when no row comes back (adding: %s)", async (on) => {
    const { client } = recordingClient(() => ok([]));
    const result = await setAnnouncementReaction(client, viewer, "a1", "👍", on);
    expect(result).toEqual({ ok: false, message: `Couldn't ${on ? "add" : "remove"} your reaction. Try again.` });
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("sends nothing that is not one emoji", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "r1" }]));
    await expect(setAnnouncementReaction(client, viewer, "a1", "I'll be there", true)).resolves.toEqual({
      ok: false,
      message: "Choose one emoji.",
    });
    expect(statements).toHaveLength(0);
  });
});

describe("announcement comments", () => {
  it("adds a comment with only the announcement and the trimmed text, signed as the viewer", async () => {
    const { client, statements } = recordingClient(() => ok([ROW]));
    await expect(addAnnouncementComment(client, viewer, "a1", "  See you there ")).resolves.toEqual({
      ok: true,
      comment: { id: "c1", writer: "Henry Mockingham", body: "See you there", created_at: ROW.created_at, edited: false, mine: true },
    });
    expect(statements[0]).toMatchObject({ table: "announcement_comments", op: "insert" });
    expect(statements[0].values).toEqual({ announcement_id: "a1", body: "See you there" });
  });

  it("saves only the text of the comment, scoped to the org, and marks it edited from the row", async () => {
    const { client, statements } = recordingClient(() => ok([{ ...ROW, body: "At six", edited_at: "2026-12-01T12:00:00Z" }]));
    const result = await saveAnnouncementComment(client, viewer, "c1", "At six");
    expect(result).toMatchObject({ ok: true, comment: { body: "At six", edited: true } });
    expect(statements[0]).toMatchObject({ table: "announcement_comments", op: "update", values: { body: "At six" } });
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "eq", "id", "c1")).toBe(true);
  });

  it("deletes by id, scoped to the org", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "c1" }]));
    await expect(deleteAnnouncementComment(client, viewer, "c1")).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({ table: "announcement_comments", op: "delete", columns: "id" });
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "eq", "id", "c1")).toBe(true);
  });

  it("refuses each write that row-level security filtered out, which reports no error", async () => {
    const { client } = recordingClient(() => ok([]));
    expect(await addAnnouncementComment(client, viewer, "a1", "Hi")).toEqual({ ok: false, message: "Couldn't post your comment. Try again." });
    expect(await saveAnnouncementComment(client, viewer, "c1", "Hi")).toEqual({ ok: false, message: "Couldn't save your comment. Try again." });
    expect(await deleteAnnouncementComment(client, viewer, "c1")).toEqual({ ok: false, message: "Couldn't delete the comment. Try again." });
    expect(logError).toHaveBeenCalledTimes(3);
  });

  it("sends neither a blank comment nor one over 500 characters", async () => {
    const { client, statements } = recordingClient(() => ok([ROW]));
    expect((await addAnnouncementComment(client, viewer, "a1", "   ")).ok).toBe(false);
    expect((await saveAnnouncementComment(client, viewer, "c1", "a".repeat(501))).ok).toBe(false);
    expect((await addAnnouncementComment(client, viewer, "a1", "🎉".repeat(500))).ok).toBe(true);
    expect(statements).toHaveLength(1);
  });
});
