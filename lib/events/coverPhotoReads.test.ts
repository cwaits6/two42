import { beforeEach, describe, expect, it, vi } from "vitest";

let answer: { data: object[] | null; error: { code: string } | null };
let asked: [string, unknown][];
const mintSignedUrls = vi.hoisted(() => vi.fn());
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const chain = {
        select: () => chain,
        in: (column: string, values: unknown) => {
          asked.push([column, values]);
          return chain;
        },
        then: (resolve: (value: unknown) => unknown) => resolve(answer),
      };
      return chain;
    },
  }),
}));
vi.spyOn(console, "log").mockImplementation(() => {});

const { getCovers } = await import("./coverPhotoReads");

const row = (id: string, url: string | null, series_id: string | null = null) => ({
  id,
  series_id,
  cover_photo_url: url,
  cover_photo_shape: url && "card",
  cover_photo_description: url && `About ${url}`,
});

beforeEach(() => {
  asked = [];
  answer = { data: [], error: null };
  mintSignedUrls.mockReset().mockImplementation(async (urls: string[]) => urls.map((url) => `signed:${url}`));
});

describe("getCovers", () => {
  it("signs every photo in one call, and reads nothing more when the events are all here", async () => {
    const covers = await getCovers([row("a", "1"), row("b", null), row("c", "3")], ["g1"]);
    expect(covers).toEqual({
      a: { src: "signed:1", shape: "card", description: "About 1" },
      c: { src: "signed:3", shape: "card", description: "About 3" },
    });
    expect(mintSignedUrls).toHaveBeenCalledExactlyOnceWith(["1", "3"]);
    expect(asked).toEqual([]);
  });

  it("gives a date saved on its own its event's photo, reading that event once within the groups", async () => {
    answer = { data: [row("s", "9")], error: null };
    const covers = await getCovers([row("d1", null, "s"), row("d2", null, "s")], ["g1", "g2"]);
    expect(covers).toEqual({ s: { src: "signed:9", shape: "card", description: "About 9" } });
    expect(asked).toEqual([["id", ["s"]], ["group_id", ["g1", "g2"]]]);
  });

  it("leaves out a photo that can't be read or signed", async () => {
    answer = { data: null, error: { code: "57014" } };
    mintSignedUrls.mockResolvedValue([null]);
    expect(await getCovers([row("a", "1"), row("d", null, "s")], ["g1"])).toEqual({});
  });

  it("asks Storage nothing without a photo", async () => {
    expect(await getCovers([row("a", null)], ["g1"])).toEqual({});
    expect(mintSignedUrls).not.toHaveBeenCalled();
  });
});
