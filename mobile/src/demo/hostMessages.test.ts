import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const GROUP_B = "c0000000-0000-0000-0000-00000000000b";

async function signedIn(email: string, on = createDemoBackend()) {
  await on.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend: on, viewer: (await on.viewer()) as Viewer };
}
async function dateOf({ backend, viewer }: Awaited<ReturnType<typeof signedIn>>, groupId: string, title: string) {
  const event = (await backend.upcomingEvents(viewer, groupId)).find((e) => e.title === title)!;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: viewer.timeZone }).format(new Date(event.start_time));
  return { id: event.id, date };
}

it("sends to the people a choice counts, once, and lists it for the host", async () => {
  const zoe = await signedIn("zoe.dummyfield@example.test");
  const { id, date } = await dateOf(zoe, GROUP_B, "Canoe Trip");
  const [all, waiting] = await Promise.all([zoe.backend.hostMessageCount(id, date, "everyone"), zoe.backend.hostMessageCount(id, date, "maybe")]);
  expect(all.people).toBeGreaterThan(waiting.people);
  const message = { date, choice: "everyone" as const, message: "Bring a hat", requestId: "r1" };
  const sent = { status: "sent", result: { sent: all.people, waiting: 0, missed: 0 } };
  expect(await zoe.backend.sendHostMessage(id, message)).toEqual(sent);
  expect(await zoe.backend.sendHostMessage(id, message)).toEqual(sent);
  const listed = await zoe.backend.eventMessages(id, date, true);
  expect(listed.rows).toHaveLength(1);
  expect(listed.rows[0]).toMatchObject({ body: "Bring a hat", choice: "everyone", people: all.people, first_name: "Zoe" });
});

it("gives a member the message sent to them, and nothing of a host's", async () => {
  const henry = await signedIn("henry.mockingham@example.test");
  const { id, date } = await dateOf(henry, GROUP_A, "Potluck Dinner");
  const received = await henry.backend.eventMessages(id, date, false);
  expect(received.rows).toEqual([expect.objectContaining({ is_own: true, about_names: ["Jack"], last_name: "Admin" })]);
  expect(received.rows[0]).not.toHaveProperty("people");
  await expect(henry.backend.eventMessages(id, date, true)).rejects.toThrow();
  await expect(henry.backend.hostMessageCount(id, date, "everyone")).rejects.toThrow();
  expect(await henry.backend.hostMessagePlace(received.rows[0].id)).toEqual({ eventId: id, occurrence: null });
  const ethan = await signedIn("ethan.placeholder@example.test");
  expect((await ethan.backend.eventMessages(id, date, false)).rows).toEqual([]);
  expect(await ethan.backend.hostMessagePlace(received.rows[0].id)).toBeNull();
});
