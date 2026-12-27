import { describe, expect, it } from "vitest";
import { eventAreas } from "./eventAreas";

const NOTHING = { photo: false, about: false, map: false, there: false, side: false, replies: false };
const areas = (parts: Partial<typeof NOTHING>) => eventAreas({ ...NOTHING, ...parts }) as Record<string, string>;

describe("eventAreas", () => {
  it("puts the answer beside the details, About and the map, and the side column beside who's coming", () => {
    expect(areas({ about: true, map: true, side: true, replies: true })).toEqual({
      "--areas-two": '"details answer" "about answer" "map answer" "replies side"',
      "--areas-three": '"details answer answer" "about answer answer" "map answer answer" "replies replies side"',
      "--rows": "auto auto 1fr auto",
    });
  });

  it("gives an online event with no map, and one with no About, no empty area", () => {
    expect(areas({ about: true, side: true, replies: true })["--areas-two"]).toBe('"details answer" "about answer" "replies side"');
    expect(areas({ side: true })["--areas-three"]).toBe('"details answer answer" "side side side"');
  });

  it("gives who's coming the whole width when nothing stands in the side column", () => {
    expect(areas({ replies: true })).toEqual({
      "--areas-two": '"details answer" "replies replies"',
      "--areas-three": '"details answer answer" "replies replies replies"',
      "--rows": "1fr auto",
    });
  });

  it("gives Getting there the whole width below the answer and above who's coming, with a map", () => {
    expect(areas({ about: true, map: true, there: true, side: true, replies: true })).toEqual({
      "--areas-two": '"details answer" "about answer" "map answer" "there there" "replies side"',
      "--areas-three":
        '"details answer answer" "about answer answer" "map answer answer" "there there there" "replies replies side"',
      "--rows": "auto auto 1fr auto auto",
    });
  });

  it("keeps Getting there in the same place on an event with no map", () => {
    expect(areas({ about: true, there: true, side: true, replies: true })).toEqual({
      "--areas-two": '"details answer" "about answer" "there there" "replies side"',
      "--areas-three": '"details answer answer" "about answer answer" "there there there" "replies replies side"',
      "--rows": "auto 1fr auto auto",
    });
  });

  it("ends the page with Getting there when nothing stands below it", () => {
    expect(areas({ there: true })).toEqual({
      "--areas-two": '"details answer" "there there"',
      "--areas-three": '"details answer answer" "there there there"',
      "--rows": "1fr auto",
    });
  });

  it("puts a Wide photo first in the left column, with the answer beside it and all below it", () => {
    expect(areas({ photo: true, about: true, side: true, replies: true })).toEqual({
      "--areas-two": '"photo answer" "details answer" "about answer" "replies side"',
      "--areas-three": '"photo answer answer" "details answer answer" "about answer answer" "replies replies side"',
      "--rows": "auto auto 1fr auto",
    });
  });

  it("keeps the buttons beside the details when that is all there is", () => {
    expect(areas({})).toEqual({ "--areas-two": '"details answer"', "--areas-three": '"details answer answer"', "--rows": "1fr" });
  });
});
