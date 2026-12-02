import type { PrayerBoard, Viewer } from "@/data/types";
import { backend } from "@/services";

import { commentPoster } from "./commentPoster";

jest.mock("@/services", () => ({ backend: { addPrayerComment: jest.fn() } }));

const addPrayerComment = jest.mocked(backend.addPrayerComment);
const viewer = { userId: "u1", firstName: "Henry", preferredName: null } as Viewer;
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

  it("adds a hidden-name comment with no name", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    const { shown } = await post(board({}), true);
    expect(shown().comments!.r1).toEqual([expect.objectContaining({ first_name: null, preferred_name: null, hide_name: true })]);
  });

  it("leaves the thread alone when the post fails", async () => {
    addPrayerComment.mockResolvedValueOnce({ ok: false, message: "Couldn't post your comment. Try again." });
    const { result, updateData } = await post(board({ r1: [] }));
    expect(result).toEqual({ ok: false, message: "Couldn't post your comment. Try again." });
    expect(updateData).not.toHaveBeenCalled();
  });
});
