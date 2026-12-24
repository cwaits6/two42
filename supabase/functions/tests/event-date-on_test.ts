// The check just before a send: a refusal is logged with the database's own code
// before it becomes text, and never read as a date that is on.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { eventDateIsOn } from "../_shared/event-date-on.ts";
import { logged } from "./logged.ts";

const ORG = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";

Deno.test("a check that fails throws, and logs the database's code with the church and the event", async () => {
  const client = {
    rpc: () => Promise.resolve({ data: null, error: { message: "canceling statement", code: "57014" } }),
  };
  const check = () => eventDateIsOn(client, ORG, EVENT, "2026-11-05");
  await assertRejects(check, Error, "event_date_is_on failed");
  const [line] = await logged(check);
  assertEquals([line.what, line.code, line.ids], ["event_date_is_on failed", "57014", { org: ORG, event: EVENT }]);
});
