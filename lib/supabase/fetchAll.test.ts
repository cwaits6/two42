import { describe, expect, it, vi } from "vitest";
import { fetchAll } from "@/lib/supabase/fetchAll";

/** `serverLimit` caps each response the way the API's max_rows does. */
function source(total: number, serverLimit = Infinity) {
  const all = Array.from({ length: total }, (_, i) => ({ id: i }));
  return vi.fn(async (from: number, to: number) => ({
    data: all.slice(from, Math.min(to + 1, from + serverLimit)),
    error: null as string | null,
  }));
}

describe("fetchAll", () => {
  it("asks again after a short page and stops on the empty one", async () => {
    const page = source(3);
    const result = await fetchAll(page, 5);
    expect(result.data).toHaveLength(3);
    expect(page.mock.calls).toEqual([
      [0, 4],
      [3, 7],
    ]);
  });

  it("returns every row when the server's limit is below the page size", async () => {
    const page = source(11, 4);
    const result = await fetchAll(page, 10);
    expect(result.error).toBeNull();
    expect(result.data?.map((r) => r.id)).toEqual(Array.from({ length: 11 }, (_, i) => i));
    expect(page.mock.calls).toEqual([
      [0, 9],
      [4, 13],
      [8, 17],
      [11, 20],
    ]);
  });

  it("concatenates pages in order past the page size", async () => {
    const page = source(12);
    const result = await fetchAll(page, 5);
    expect(result.error).toBeNull();
    expect(result.data?.map((r) => r.id)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(page.mock.calls).toEqual([
      [0, 4],
      [5, 9],
      [10, 14],
      [12, 16],
    ]);
  });

  it("requests one extra empty page when the total is an exact multiple", async () => {
    const page = source(10);
    const result = await fetchAll(page, 5);
    expect(result.data).toHaveLength(10);
    expect(page).toHaveBeenCalledTimes(3);
  });

  it("returns an empty array for no rows after one request", async () => {
    const page = source(0);
    const result = await fetchAll(page, 5);
    expect(result).toEqual({ data: [], error: null });
    expect(page).toHaveBeenCalledTimes(1);
  });

  it("stops at the first error and returns no data", async () => {
    const page = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 1 }, { id: 2 }], error: null })
      .mockResolvedValueOnce({ data: null, error: "boom" });
    const result = await fetchAll<{ id: number }, string>(page, 2);
    expect(result).toEqual({ data: null, error: "boom" });
    expect(page).toHaveBeenCalledTimes(2);
  });
});
