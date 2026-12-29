import { keepNamedParts, type PartRead } from "./unreadParts";

type Read = { title: string; rows: string[]; note: string | null } & PartRead;
const shown: Read = { title: "Old", rows: ["a"], note: "Hello" };

it("keeps the parts a read names as unread, and takes every other", () => {
  expect(keepNamedParts(shown, { title: "New", rows: [], note: null, unread: ["rows"] })).toEqual({ title: "New", rows: ["a"], note: null });
});

it("takes an answer that names nothing as it is", () => {
  const next: Read = { title: "New", rows: [], note: null };
  expect(keepNamedParts(shown, next)).toBe(next);
  expect(keepNamedParts<Read | null>(shown, null)).toBeNull();
  expect(keepNamedParts<Read | null>(null, { ...next, unread: ["rows"] })).toEqual({ ...next, unread: ["rows"] });
});

it("still calls a part unread that neither read could bring, so a later one can", () => {
  const never: Read = { title: "Old", rows: [], note: null, unread: ["rows"] };
  const again = keepNamedParts(never, { title: "New", rows: [], note: null, unread: ["rows"] });
  expect(again).toEqual({ title: "New", rows: [], note: null, unread: ["rows"] });
  expect(keepNamedParts(again, shown)).toEqual(shown);
});

it("looks into the reads an answer is made of", () => {
  const before = { events: ["e"], spots: { settings: { e: 1 }, read: { left: 4, waiting: 2 } as Record<string, unknown> & PartRead } };
  const next = { events: ["e", "f"], spots: { settings: { e: 2 }, read: { left: null, waiting: 1, unread: ["left"] } } };
  expect(keepNamedParts<object>(before, next)).toEqual({ events: ["e", "f"], spots: { settings: { e: 2 }, read: { left: 4, waiting: 1 } } });
});

it("matches the items of a list by id, and leaves one that wasn't there before", () => {
  const before = [{ id: "a", photo: "a.jpg" }, { id: "b", photo: "b.jpg" }];
  const next = [{ id: "c", photo: null, unread: ["photo"] }, { id: "b", photo: null, unread: ["photo"] }, { id: "a", photo: null }];
  expect(keepNamedParts<object[]>(before, next)).toEqual([{ id: "c", photo: null, unread: ["photo"] }, { id: "b", photo: "b.jpg" }, { id: "a", photo: null }]);
});
