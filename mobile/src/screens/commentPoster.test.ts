import type { PrayerBoard, PrayerComment, Viewer } from "@/data/types";
import { backend } from "@/services";

import { commentWriterLabel } from "@/shared/prayerThread";
import { commentPoster } from "./commentPoster";

jest.mock("@/services", () => ({ backend: { addPrayerComment: jest.fn() } }));

const addPrayerComment = jest.mocked(backend.addPrayerComment);
const viewer = { userId: "u1", firstName: "Henry", preferredName: null, lastName: "Smith", suffix: "Jr." } as Viewer;
const existing: PrayerComment = {
  id: "e1",
  request_id: "r1",
  body: "Earlier",
  only_asker: false,
  hide_name: false,
  created_at: "2026-11-30T00:00:00Z",
  mine: false,
  can_delete: false,
  first_name: "Maya",
  last_name: "Lee",
  preferred_name: null,
  suffix: null,
};
const board = (comments: PrayerBoard["comments"]): PrayerBoard => ({ requests: [], comments });

function post(start: PrayerBoard, hideName = false) {
  let shown = start;
  const updateData = jest.fn((change: (b: PrayerBoard) => PrayerBoard) => {
    shown = change(shown);
  });
  const result = commentPoster(viewer, "g1", updateData)("r1", { body: "Praying", only_asker: false, hide_name: hideName });
  return result.then((r) => ({ result: r, shown: () => shown, updateData }));
}

describe("commentPoster", () => {
  it("adds the stored comment to the thread without reading the wall again", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    const { result, shown } = await post(board({ r1: [] }));
    expect(result).toEqual({ ok: true });
    expect(shown().comments!.r1).toEqual([
      expect.objectContaining({ id: "c1", body: "Praying", mine: true, first_name: "Henry", created_at: "2026-12-01T00:00:00Z" }),
    ]);
  });

  it("keeps the comments already in this thread and in other threads", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    const other = { ...existing, id: "e2", request_id: "r2" };
    const { shown } = await post(board({ r1: [existing], r2: [other] }));
    expect(shown().comments!.r1.map((c) => c.id)).toEqual(["e1", "c1"]);
    expect(shown().comments!.r2).toEqual([other]);
  });

  it("labels a named comment with the writer's full name", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    const { shown } = await post(board({ r1: [] }));
    expect(commentWriterLabel(shown().comments!.r1[0])).toBe("Henry Smith Jr.");
  });

  it("adds a hidden-name comment with no name", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    const { shown } = await post(board({}), true);
    expect(shown().comments!.r1).toEqual([expect.objectContaining({ first_name: null, last_name: null, preferred_name: null, suffix: null, hide_name: true })]);
  });

  it("adds the comment once when a refresh already brought it back", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    const refreshed = { ...existing, id: "c1", body: "Praying", mine: true };
    const { shown } = await post(board({ r1: [existing, refreshed] }));
    expect(shown().comments!.r1.map((c) => c.id)).toEqual(["e1", "c1"]);
  });

  it("leaves the thread alone when the post fails", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: false, message: "Couldn't post your comment. Try again." });
    const { result, updateData } = await post(board({ r1: [] }));
    expect(result).toEqual({ ok: false, message: "Couldn't post your comment. Try again." });
    expect(updateData).not.toHaveBeenCalled();
  });
});
