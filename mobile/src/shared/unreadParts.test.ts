import { keepNamedParts, type PartRead } from "./unreadParts";

type Read = { title: string; rows: string[]; note: string | null } & PartRead;
const shown: Read = { title: "Old", rows: ["a"], note: "Hello" };

it("keeps the parts a read names as unread, and takes every other", () => {
  expect(keepNamedParts(shown, { title: "New", rows: [], note: null, unreadParts: ["rows"] })).toEqual({ title: "New", rows: ["a"], note: null });
});

it("takes an answer that names nothing as it is", () => {
  const next: Read = { title: "New", rows: [], note: null };
  expect(keepNamedParts(shown, next)).toBe(next);
  expect(keepNamedParts<Read | null>(shown, null)).toBeNull();
  expect(keepNamedParts<Read | null>(null, { ...next, unreadParts: ["rows"] })).toEqual({ ...next, unreadParts: ["rows"] });
});

it("still calls a part unread that neither read could bring, so a later one can", () => {
  const never: Read = { title: "Old", rows: [], note: null, unreadParts: ["rows"] };
  const again = keepNamedParts(never, { title: "New", rows: [], note: null, unreadParts: ["rows"] });
  expect(again).toEqual({ title: "New", rows: [], note: null, unreadParts: ["rows"] });
  expect(keepNamedParts(again, shown)).toEqual(shown);
});

it("looks into the reads an answer is made of", () => {
  const before = { events: ["e"], spots: { settings: { e: 1 }, read: { left: 4, waiting: 2 } as Record<string, unknown> & PartRead } };
  const next = { events: ["e", "f"], spots: { settings: { e: 2 }, read: { left: null, waiting: 1, unreadParts: ["left"] } } };
  expect(keepNamedParts<object>(before, next)).toEqual({ events: ["e", "f"], spots: { settings: { e: 2 }, read: { left: 4, waiting: 1 } } });
});

it("matches the items of a list by id, and leaves one that wasn't there before", () => {
  const before = [{ id: "a", photo: "a.jpg" }, { id: "b", photo: "b.jpg" }];
  const next = [{ id: "c", photo: null, unreadParts: ["photo"] }, { id: "b", photo: null, unreadParts: ["photo"] }, { id: "a", photo: null }];
  expect(keepNamedParts<object[]>(before, next)).toEqual([{ id: "c", photo: null, unreadParts: ["photo"] }, { id: "b", photo: "b.jpg" }, { id: "a", photo: null }]);
});

it("takes a conversation's count of unread messages as data, not as the parts of a read", () => {
  const next = [{ id: "a", unread: 3 }, { id: "b", unread: 0 }];
  expect(keepNamedParts<object[]>([{ id: "a", unread: 2 }], next)).toBe(next);
  expect(keepNamedParts<object>({ id: "a", unread: 2 }, next[0])).toEqual(next[0]);
});
