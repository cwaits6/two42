import { keepUnread, keepWhenUnread } from "./keepUnread";

it("keeps the shown part when the new read couldn't bring it, and takes every other part", () => {
  expect(keepUnread({ body: "Old", comments: ["a"] as string[] | null }, { body: "New", comments: null })).toEqual({ body: "New", comments: ["a"] });
  expect(keepUnread({ comments: ["a"] as string[] | null }, { comments: [] })).toEqual({ comments: [] });
});

it("does the same for a read that is one such part", () => {
  expect(keepWhenUnread<number | null>(3, null)).toBe(3);
  expect(keepWhenUnread<number | null>(3, 0)).toBe(0);
});
