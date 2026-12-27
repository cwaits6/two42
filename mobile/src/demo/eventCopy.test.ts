import { randomUUID } from "node:crypto";

import { readEventCopy, saveCopiedParts } from "@/data/eventCopy";
import { copyEventValues, newEventRow, withCopiedStart } from "@/screens/calendar/eventFormRows";
import { itemsToAdd } from "@/shared/copyEvent";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const ZONE = "America/New_York";

describe("a copy in the demo", () => {
  it("adds one event with the first one's items, on a second try too", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const groups = await backend.memberships(viewer);
    const all = await Promise.all(groups.map((g) => backend.upcomingEvents(viewer, g.groupId)));
    const dinner = all.flat().find((e) => e.title === "Harvest Dinner")!;
    const group = groups.find((g) => g.groupId === dinner.group_id)!;
    const copy = (await readEventCopy(backend, viewer, group.groupId, { eventId: dinner.id, occurrence: null }, randomUUID))!;
    expect(copy.items.map((item) => item.name)).toEqual(["Main dish", "Dessert", "Setup crew"]);

    const values = withCopiedStart(copyEventValues(copy, ZONE), { date: "2035-01-09" });
    const id = randomUUID();
    const row = { ...newEventRow(values, group.groupId, ZONE, copy.messagesOn, copy.contactChoices), id };
    for (let i = 0; i < 2; i += 1) expect(await backend.addEvent(viewer, group, row, copy.questions, false)).toEqual({ ok: true, id });
    const items = itemsToAdd({ ...copy.event, ...row }, copy.items, ZONE, new Date());
    expect(await saveCopiedParts(backend, viewer, group.groupId, id, { coHostIds: [], contactId: null, membersAddItems: true, items, itemsLater: () => null })).toBe(true);

    const made = (await backend.eventsBetween(viewer, group.groupId, new Date("2035-01-01"), new Date("2035-02-01"))).filter((e) => e.title === "Harvest Dinner");
    expect(made.map((e) => e.id)).toEqual([id]);
    const list = (await backend.eventItems(id, "2035-01-09"))!;
    expect(list.items.map((item) => `${item.name} ${item.needed} ${item.taken}`)).toEqual(["Main dish 2 0", "Dessert 1 0", "Setup crew 3 0"]);
    expect(list.members_add_items).toBe(true);
  });
});
