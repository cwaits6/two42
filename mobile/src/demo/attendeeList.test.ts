import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const GROUP_B = "c0000000-0000-0000-0000-00000000000b";

async function listFor(email: string, groupId: string, title: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  const viewer = (await backend.viewer()) as Viewer;
  const event = (await backend.upcomingEvents(viewer, groupId)).find((e) => e.title === title)!;
  return backend.attendeeList(groupId, event.id, "2026-10-04");
}

it("gives a host a file named for the event and the date", async () => {
  await expect(listFor("zoe.dummyfield@example.test", GROUP_B, "Canoe Trip")).resolves.toMatchObject({
    ok: true,
    fileName: "attendee-list-canoe-trip-2026-10-04.csv",
  });
});

it("refuses a member who is not a host", async () => {
  await expect(listFor("henry.mockingham@example.test", GROUP_A, "Potluck Dinner")).resolves.toEqual({
    ok: false,
    message: "Couldn't make the attendee list. You don't have permission to do that.",
  });
});
