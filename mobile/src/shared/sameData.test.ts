import { sameData } from "./sameData";

const read = () => ({ name: "A", at: new Date(5), list: [1, { a: null }], map: new Map([["k", { v: 1 }]]), set: new Set(["x"]), none: undefined });

it("finds two reads of the same data the same", () => {
  expect(sameData(read(), read())).toBe(true);
  expect(sameData(NaN, NaN)).toBe(true);
});

it.each([
  ["a value", { name: "B" }],
  ["a date", { at: new Date(6) }],
  ["an item deep in a list", { list: [1, { a: 0 }] }],
  ["the order of a list", { list: [{ a: null }, 1] }],
  ["a map's value", { map: new Map([["k", { v: 2 }]]) }],
  ["a map's key", { map: new Map([["j", { v: 1 }]]) }],
  ["a set", { set: new Set(["y"]) }],
  ["an object for a list", { list: { 0: 1 } }],
  ["a part that is gone", { list: null }],
])("finds a change in %s", (_what, change) => {
  expect(sameData(read(), { ...read(), ...change })).toBe(false);
});

it("tells a field that is missing from one that is undefined", () => {
  const { none: _none, ...without } = read();
  expect(sameData(read(), without)).toBe(false);
  expect(sameData({ a: undefined }, { b: undefined })).toBe(false);
});
