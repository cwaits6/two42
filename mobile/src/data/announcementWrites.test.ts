import { logError } from "@/log";

import {
  addAnnouncement,
  deleteAnnouncement,
  readManagedAnnouncement,
  readUnpublishedAnnouncements,
  saveAnnouncement,
} from "./announcementWrites";
import { ReadError } from "./backend";
import { failed, has, ok, recordingClient } from "./recordingClient";
import type { AnnouncementInput, Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const DRAFT: AnnouncementInput = { title: "Potluck", content: "[]", is_published: false, published_at: null };
const LATER: AnnouncementInput = { ...DRAFT, is_published: true, published_at: "2030-01-01T15:00:00.000Z" };

beforeEach(() => jest.mocked(logError).mockClear());

describe("readUnpublishedAnnouncements", () => {
  it("reads the group's drafts and scheduled announcements with the web page's filter, newest first", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "a1" }]));
    const now = new Date("2026-12-06T12:00:00.000Z");
    await expect(readUnpublishedAnnouncements(client, viewer, "g1", now)).resolves.toEqual([{ id: "a1" }]);
    const [read] = statements;
    expect(read).toMatchObject({ table: "announcements", op: "select" });
    expect(read.columns).toContain("is_published");
    expect(has(read, "eq", "org_id", "o1")).toBe(true);
    expect(has(read, "eq", "group_id", "g1")).toBe(true);
    expect(has(read, "or", "is_published.eq.false,published_at.gt.2026-12-06T12:00:00.000Z")).toBe(true);
    expect(has(read, "order", "created_at", { ascending: false })).toBe(true);
  });

  it("throws a logged read error when the read fails", async () => {
    const { client } = recordingClient(() => failed());
    await expect(readUnpublishedAnnouncements(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

describe("readManagedAnnouncement", () => {
  it("reads one announcement in any state, scoped to the org and the group", async () => {
    const { client, statements } = recordingClient(() => ok({ id: "a1", is_published: false }));
    await expect(readManagedAnnouncement(client, viewer, "g1", "a1")).resolves.toEqual({ id: "a1", is_published: false });
    const [read] = statements;
    expect(has(read, "eq", "org_id", "o1")).toBe(true);
    expect(has(read, "eq", "group_id", "g1")).toBe(true);
    expect(has(read, "eq", "id", "a1")).toBe(true);
    expect(has(read, "eq", "is_published", true)).toBe(false);
  });

  it("returns null when no row comes back", async () => {
    const { client } = recordingClient(() => ok(null));
    await expect(readManagedAnnouncement(client, viewer, "g1", "a1")).resolves.toBeNull();
  });
});

describe("addAnnouncement", () => {
  it.each([
    ["a draft", DRAFT],
    ["a scheduled announcement", LATER],
  ])("stores %s with the columns the web form writes, by the signed-in member", async (_name, input) => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(addAnnouncement(client, viewer, "g1", input)).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ table: "announcements", op: "insert" });
    expect(statements[0].values).toEqual({
      group_id: "g1",
      title: input.title,
      content: input.content,
      author_id: "u1",
      is_published: input.is_published,
      published_at: input.published_at,
    });
  });

  it("refuses with copy and logs when the insert fails", async () => {
    const { client } = recordingClient(() => failed("42501"));
    await expect(addAnnouncement(client, viewer, "g1", DRAFT)).resolves.toEqual({
      ok: false,
      message: "Couldn't add the announcement. Try again.",
    });
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

describe("saveAnnouncement", () => {
  it("updates the title, content and publication, scoped to the org, the group and the row", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "a1" }]));
    await expect(saveAnnouncement(client, viewer, "g1", "a1", LATER)).resolves.toEqual({ ok: true });
    const [write] = statements;
    expect(write).toMatchObject({ table: "announcements", op: "update", columns: "id" });
    expect(write.values).toEqual({
      title: LATER.title,
      content: LATER.content,
      is_published: true,
      published_at: LATER.published_at,
    });
    expect(has(write, "eq", "org_id", "o1")).toBe(true);
    expect(has(write, "eq", "group_id", "g1")).toBe(true);
    expect(has(write, "eq", "id", "a1")).toBe(true);
  });

  it("leaves the content column out when the content didn't change", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "a1" }]));
    const { content: _content, ...change } = LATER;
    await expect(saveAnnouncement(client, viewer, "g1", "a1", change)).resolves.toEqual({ ok: true });
    expect(Object.keys(statements[0].values as object).sort()).toEqual(["is_published", "published_at", "title"]);
  });

  it.each([
    ["an error", failed()],
    ["no row matched", ok([])],
  ])("refuses when %s", async (_name, result) => {
    const { client } = recordingClient(() => result);
    await expect(saveAnnouncement(client, viewer, "g1", "a1", DRAFT)).resolves.toEqual({
      ok: false,
      message: "Couldn't save the announcement. Try again.",
    });
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

describe("deleteAnnouncement", () => {
  it("deletes the one row, scoped to the org and the group", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "a1" }]));
    await expect(deleteAnnouncement(client, viewer, "g1", "a1")).resolves.toEqual({ ok: true });
    const [write] = statements;
    expect(write).toMatchObject({ table: "announcements", op: "delete", columns: "id" });
    expect(has(write, "eq", "org_id", "o1")).toBe(true);
    expect(has(write, "eq", "group_id", "g1")).toBe(true);
    expect(has(write, "eq", "id", "a1")).toBe(true);
  });

  it.each([
    ["an error", failed()],
    ["no row matched", ok([])],
  ])("refuses when %s", async (_name, result) => {
    const { client } = recordingClient(() => result);
    await expect(deleteAnnouncement(client, viewer, "g1", "a1")).resolves.toEqual({
      ok: false,
      message: "Couldn't delete the announcement. Try again.",
    });
  });
});
