import { ReadError } from "@/data/backend";
import type { Event, Viewer } from "@/data/types";
import type { NewEvent } from "@/screens/calendar/eventFormRows";

import { createDemoEventWrites } from "./eventWrites";
import { createDemoGettingThere } from "./gettingThere";

const viewer = { userId: "mia" } as Viewer;
const ZONE = "America/New_York";
const person = (id: string) => ({ id, first_name: id, last_name: null });

function demo() {
  const events = ([
    { id: "supper", group_id: "g1", series_id: null, start_time: "2027-03-10T23:00:00Z", end_time: "2027-03-11T01:00:00Z", is_rsvp_enabled: true },
    { id: "study", group_id: "g1", series_id: null, start_time: "2027-03-03T23:00:00Z", end_time: null, recurrence_frequency: "weekly", is_rsvp_enabled: false },
    { id: "moved", group_id: "g1", series_id: "study", series_occurrence_date: "2027-03-10T23:00:00Z", start_time: "2027-03-12T23:00:00Z", end_time: null, is_rsvp_enabled: false },
    { id: "off", group_id: "g1", series_id: "study", series_occurrence_date: "2027-03-17T23:00:00Z", start_time: "2027-03-17T23:00:00Z", end_time: null, is_cancelled: true },
  ] as Partial<Event>[]) as Event[];
  const who = { edits: true, member: true, answered: false, listed: true, hosts: ["lead", "mia"], now: "2027-03-10T15:00:00Z" };
  const there = createDemoGettingThere({
    events,
    zone: ZONE,
    canEdit: () => who.edits,
    hosts: () => who.hosts,
    person: (id) => (id === "hidden" ? null : person(id)),
    phoneOf: () => "+15555550142",
    isListed: () => who.listed,
    isMember: () => who.member,
    answered: () => who.answered,
    now: () => new Date(who.now),
  });
  return { events, who, there };
}

describe("the demo's Getting there", () => {
  it("is kept for the event, read by anyone, and changed only by someone who edits it", async () => {
    const { there, who } = demo();
    expect(await there.saveGettingThere(viewer, "g1", "supper", { parking: "Lot B", contact_profile_id: "lead" })).toEqual({ ok: true });
    expect(await there.saveGettingThere(viewer, "g1", "supper", { entrance: "Side door" })).toEqual({ ok: true });
    who.edits = false;
    expect((await there.saveGettingThere(viewer, "g1", "supper", { parking: null })).ok).toBe(false);
    expect(await there.eventGettingThere(viewer, "g1", "supper", "2027-03-10")).toEqual({
      parking: "Lot B",
      entrance: "Side door",
      accessibility: null,
      contact: person("lead"),
      contactId: "lead",
      phone: null,
    });
  });

  it("is never kept on one date of a series, and takes only a host as the contact", async () => {
    const { there } = demo();
    expect((await there.saveGettingThere(viewer, "g1", "moved", { parking: "Lot B" })).ok).toBe(false);
    expect((await there.saveGettingThere(viewer, "g1", "supper", { contact_profile_id: "ned" })).ok).toBe(false);
    await expect(there.eventGettingThere(viewer, "g1", "moved", "2027-03-12")).rejects.toBeInstanceOf(ReadError);
  });

  it("lists the hosts to someone who edits the event or adds one, and no one to anyone else", async () => {
    const { there, who } = demo();
    expect((await there.eventContactChoices(viewer, "g1", "supper")).map((p) => p.id)).toEqual(["lead", "mia"]);
    expect(await there.eventContactChoices(viewer, "g1", null)).toHaveLength(2);
    who.edits = false;
    expect(await there.eventContactChoices(viewer, "g1", "supper")).toEqual([]);
  });

  it("gives the number on the day of the date to someone Going with a spot or Maybe, and on no other day", async () => {
    const { there, who } = demo();
    await there.saveGettingThere(viewer, "g1", "supper", { contact_profile_id: "lead" });
    const phone = async () => (await there.eventGettingThere(viewer, "g1", "supper", "2027-03-10")).phone;
    expect(await phone()).toBeNull();
    who.answered = true;
    expect(await phone()).toBe("+15555550142");
    who.now = "2027-03-10T03:00:00Z";
    expect(await phone()).toBeNull();
    // The supper ends at 8 p.m., so its last day is the day it starts.
    who.now = "2027-03-11T12:00:00Z";
    expect(await phone()).toBeNull();
  });

  it("gives it to the group when the event asks for no RSVPs, on the day the date was moved to", async () => {
    const { there, who } = demo();
    await there.saveGettingThere(viewer, "g1", "study", { contact_profile_id: "lead" });
    const phone = async (date: string) => (await there.eventGettingThere(viewer, "g1", "study", date)).phone;
    expect(await phone("2027-03-10")).toBeNull();
    who.now = "2027-03-12T15:00:00Z";
    expect(await phone("2027-03-10")).toBe("+15555550142");
    who.member = false;
    expect(await phone("2027-03-10")).toBeNull();
    who.member = true;
    who.now = "2027-03-17T15:00:00Z";
    expect(await phone("2027-03-17")).toBeNull();
    who.now = "2027-03-24T15:00:00Z";
    expect(await phone("2027-03-24")).toBe("+15555550142");
  });

  it("gives no number for a contact who is not listed or no longer a host, and no name for one the viewer can't see", async () => {
    const { there, who } = demo();
    who.answered = true;
    await there.saveGettingThere(viewer, "g1", "supper", { contact_profile_id: "lead" });
    who.listed = false;
    expect((await there.eventGettingThere(viewer, "g1", "supper", "2027-03-10")).phone).toBeNull();
    who.listed = true;
    who.hosts = ["mia"];
    expect((await there.eventGettingThere(viewer, "g1", "supper", "2027-03-10")).phone).toBeNull();
    who.hosts = ["hidden"];
    await there.saveGettingThere(viewer, "g1", "supper", { contact_profile_id: "hidden" });
    expect(await there.eventGettingThere(viewer, "g1", "supper", "2027-03-10")).toMatchObject({ contact: null, contactId: "hidden", phone: null });
  });

  it("keeps what a new event was added with, off the event's own row", async () => {
    const { there, events } = demo();
    const writes = createDemoEventWrites(events, new Map(), undefined, ZONE, new Set(), there.keep);
    const added = await writes.addEvent(
      viewer,
      { groupId: "g1" } as Parameters<typeof writes.addEvent>[1],
      { id: "x", title: "Walk", group_id: "g1", start_time: "2027-04-01T15:00:00Z", parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "mia" } as NewEvent,
      [],
      false,
    );
    const id = added.ok ? added.id : "";
    expect(events.find((e) => e.id === id)).not.toHaveProperty("parking");
    expect(await there.eventGettingThere(viewer, "g1", id, "2027-04-01")).toMatchObject({ parking: "Lot B", contactId: "mia" });
  });
});
