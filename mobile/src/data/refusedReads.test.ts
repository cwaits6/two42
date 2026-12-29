import { createSupabaseBackend } from "./supabaseBackend";
import { failed, recordingClient, type Result } from "./recordingClient";
import type { Backend } from "./backend";
import type { GroupMembership, Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;
const group = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "" } as GroupMembership;

// A page drops what it kept only for a read the server refused, so each read has to pass on why it failed.
const reads: [string, (backend: Backend) => Promise<unknown>][] = [
  ["announcement", (b) => b.announcement(viewer, "g1", "a1")],
  ["announcementResponses", (b) => b.announcementResponses(viewer, "a1")],
  ["churchGroups", (b) => b.churchGroups(viewer)],
  ["churchPeople", (b) => b.churchPeople(viewer)],
  ["directory", (b) => b.directory(viewer, ["g1"])],
  ["event", (b) => b.event(viewer, "g1", "e1", null)],
  ["findAGroup", (b) => b.findAGroup(viewer)],
  ["groupAbout", (b) => b.groupAbout(viewer, "g1")],
  ["groupRoster", (b) => b.groupRoster(viewer, "g1")],
  ["discoveryOn", (b) => b.discoveryOn(viewer)],
  ["ownProfile", (b) => b.ownProfile(viewer)],
  ["servingOffered", (b) => b.servingOffered(viewer, group)],
  ["servingTeams", (b) => b.servingTeams(viewer, group)],
  ["suggestedChildren", (b) => b.suggestedChildren(viewer, "h1")],
  ["supperClubEnabled", (b) => b.supperClubEnabled(viewer, "g1")],
  ["supperRotation", (b) => b.supperRotation(viewer, group, "r1")],
];

const answered = (read: (backend: Backend) => Promise<unknown>, error: Result) => read(createSupabaseBackend(recordingClient(() => error).client));

it.each(reads)("%s says it was refused when the database refuses it, and not when the connection drops", async (_name, read) => {
  await expect(answered(read, failed("42501"))).rejects.toMatchObject({ refused: true });
  await expect(answered(read, { data: null, error: { code: "", message: "TypeError: Network request failed" } })).rejects.toMatchObject({
    refused: false,
  });
});
