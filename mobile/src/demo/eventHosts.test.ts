import type { Event, Viewer } from "@/data/types";
import type { HostPerson } from "@/shared/coHosts";
import type { NewEvent } from "@/screens/calendar/eventFormRows";

import { createDemoEventHosts } from "./eventHosts";
import { createDemoEventWrites } from "./eventWrites";

const viewer = { userId: "mia" } as Viewer;
const person = (id: string): HostPerson => ({ id, first_name: id, last_name: null, avatar_url: null });

function demo() {
  const events = [
    { id: "s1", group_id: "g1", series_id: null },
    { id: "d1", group_id: "g1", series_id: "s1" },
    { id: "e2", group_id: "g1", series_id: null },
  ] as Event[];
  const makers = new Map([["s1", "mia"], ["e2", "lead"]]);
  const who = { me: "mia", members: ["lead", "mia", "cole", "ned"] };
  const makerHidden = new Set<string>();
  const hosts = createDemoEventHosts({
    events,
    makers,
    makerHidden,
    me: () => who.me,
    manages: () => who.me === "lead",
    person,
    members: () => who.members.map(person),
  });
  return { events, makers, makerHidden, who, hosts };
}

describe("the demo's event hosts", () => {
  it("let the maker add a co-host, who then edits every date of that event and no other", async () => {
    const { hosts, who } = demo();
    expect(await hosts.addCoHost(viewer, "g1", "s1", "cole")).toEqual({ ok: true });
    who.me = "cole";
    expect(await hosts.eventAccess(viewer, "g1", "s1")).toEqual({ canEdit: true, canDelete: false });
    expect(await hosts.eventAccess(viewer, "g1", "d1")).toEqual({ canEdit: true, canDelete: false });
    expect(await hosts.eventAccess(viewer, "g1", "e2")).toEqual({ canEdit: false, canDelete: false });
    expect((await hosts.addCoHost(viewer, "g1", "s1", "ned")).ok).toBe(false);
    expect((await hosts.removeCoHost(viewer, "g1", "s1", "cole")).ok).toBe(false);
  });

  it("refuse the maker themselves and anyone outside the group, and end when someone leaves", async () => {
    const { hosts, who } = demo();
    expect((await hosts.addCoHost(viewer, "g1", "s1", "mia")).ok).toBe(false);
    expect((await hosts.addCoHost(viewer, "g1", "s1", "stranger")).ok).toBe(false);
    await hosts.addCoHost(viewer, "g1", "s1", "cole");
    expect((await hosts.eventHosts(viewer, "g1", "s1")).coHosts.map((h) => h.id)).toEqual(["cole"]);
    who.members = ["lead", "ned"];
    expect((await hosts.eventHosts(viewer, "g1", "s1")).coHosts).toEqual([]);
    expect(await hosts.eventAccess(viewer, "g1", "s1")).toEqual({ canEdit: false, canDelete: false });
  });

  it("remove a co-host once", async () => {
    const { hosts } = demo();
    await hosts.addCoHost(viewer, "g1", "s1", "cole");
    expect(await hosts.removeCoHost(viewer, "g1", "s1", "cole")).toEqual({ ok: true });
    expect((await hosts.removeCoHost(viewer, "g1", "s1", "cole")).ok).toBe(false);
  });

  it("record who added an event as its maker", async () => {
    const { events, makers, hosts } = demo();
    const added = await createDemoEventWrites(events, makers).addEvent(viewer, { groupId: "g1", name: "Group" }, { title: "Supper", group_id: "g1", start_time: "2027-03-10T15:00:00.000Z" } as NewEvent, [], true);
    if (!added.ok) throw new Error("not added");
    expect((await hosts.eventHosts(viewer, "g1", added.id)).maker?.id).toBe("mia");
  });

  it("let only the maker choose whether they show as a host, on the event and never on one date", async () => {
    const { events, makers, makerHidden, hosts } = demo();
    const writes = createDemoEventWrites(events, makers, undefined, undefined, makerHidden);
    expect(await writes.eventForEdit(viewer, "g1", "s1")).toMatchObject({ created_by: "mia", show_maker_as_host: true });
    expect((await hosts.eventHosts(viewer, "g1", "s1")).makerShown).toBe(true);

    const lead = { userId: "lead" } as Viewer;
    expect((await writes.saveEvent(lead, "g1", "s1", { show_maker_as_host: false })).ok).toBe(false);
    expect((await writes.saveEvent(viewer, "g1", "d1", { show_maker_as_host: false })).ok).toBe(false);
    expect(await writes.saveEvent(viewer, "g1", "s1", { title: "Study", show_maker_as_host: false })).toEqual({ ok: true });
    expect(await hosts.eventHosts(viewer, "g1", "s1")).toMatchObject({ maker: { id: "mia" }, makerShown: false });
    expect(events[0]).not.toHaveProperty("show_maker_as_host");

    // Another person's save, which leaves the setting out, keeps it.
    expect(await writes.saveEvent(lead, "g1", "s1", { title: "Bible study" })).toEqual({ ok: true });
    expect(await writes.eventForEdit(viewer, "g1", "s1")).toMatchObject({ title: "Bible study", show_maker_as_host: false });
    expect(await writes.saveEvent(viewer, "g1", "s1", { show_maker_as_host: true })).toEqual({ ok: true });
    expect((await hosts.eventHosts(viewer, "g1", "s1")).makerShown).toBe(true);
  });

  it("add an event with the setting off when the person who adds it chose that", async () => {
    const { events, makers, makerHidden, hosts } = demo();
    const writes = createDemoEventWrites(events, makers, undefined, undefined, makerHidden);
    const row = { title: "Supper", group_id: "g1", start_time: "2027-03-10T15:00:00.000Z", show_maker_as_host: false } as NewEvent;
    const added = await writes.addEvent(viewer, { groupId: "g1", name: "Group" }, row, [], false);
    if (!added.ok) throw new Error("not added");
    expect(await hosts.eventHosts(viewer, "g1", added.id)).toMatchObject({ maker: { id: "mia" }, makerShown: false });
  });
});
