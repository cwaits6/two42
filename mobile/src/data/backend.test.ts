import { ReadError } from "./backend";

it.each([
  ["403", { status: 403 }],
  ["404", { status: 404 }],
  ["Postgres's insufficient privilege", { code: "42501" }],
  ["a row that is missing or hidden", { code: "no_rows" }],
])("counts %s as a refusal, which takes a kept page away", (_what, cause) => {
  expect(new ReadError("R1", cause).refused).toBe(true);
});

it.each([
  ["no cause", undefined],
  ["an expired session, which signs the person out", { status: 401 }],
  ["a server error", { status: 500 }],
  ["too many requests", { status: 429 }],
  ["a statement that ran too long", { code: "57014" }],
  ["a dropped connection", new TypeError("Network request failed")],
])("doesn't count %s", (_what, cause) => {
  expect(new ReadError("R1", cause).refused).toBe(false);
});
