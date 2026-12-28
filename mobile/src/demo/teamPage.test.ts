import type { GroupMembership, Viewer } from "@/data/types";

import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";
import { createDemoServing } from "./serving";
import { createDemoTeamPages } from "./teamPage";

const TEAM = "t1";
const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const link = (n: number) => ({ title: `Link ${n}`, url: `https://a.test/${n}` });
const titles = async (pages: ReturnType<typeof createDemoTeamPages>) =>
  (await pages.backend.teamReading(viewer, TEAM)).items!.map((item) => item.title);

describe("the demo's team pages", () => {
  it("adds, renames, moves and deletes, and holds the limit of 10", async () => {
    const pages = createDemoTeamPages("other");
    for (let n = 1; n <= 10; n++) expect(await pages.backend.teamAddLink(TEAM, link(n))).toEqual({ ok: true });
    expect(await pages.backend.teamAddLink(TEAM, link(11))).toEqual({
      ok: false,
      message: "A team can have up to 10 files and links. Delete one to add another.",
    });
    const items = (await pages.backend.teamReading(viewer, TEAM)).items!;
    for (const item of items.slice(3)) await pages.backend.teamDeleteItem(item);
    await pages.backend.teamRenameItem(items[2].id, "Notes");
    await pages.backend.teamReorderItems(TEAM, [items[2].id, items[0].id]);
    expect(await titles(pages)).toEqual(["Notes", "Link 1", "Link 2"]);
    expect(await pages.backend.teamRenameItem(items[9].id, "Gone")).toMatchObject({ ok: false });
    expect(await pages.backend.teamAddLink(TEAM, { title: "Plain", url: "http://a.test" })).toMatchObject({ ok: false });
  });

  it("clears About", async () => {
    const pages = createDemoTeamPages(TEAM);
    expect((await pages.backend.teamReading(viewer, TEAM)).about?.text).toContain("We open the doors");
    await pages.backend.teamSaveAbout(TEAM, " ");
    expect((await pages.backend.teamReading(viewer, TEAM)).about).toEqual({ text: null });
    expect(pages.hasReading(TEAM)).toBe(true);
    pages.drop(TEAM);
    expect(pages.hasReading(TEAM)).toBe(false);
  });

  it("opens a team's page, and Serving, to a member on no team only while it has something to read", async () => {
    const pages = createDemoTeamPages("other");
    const isaac = DEMO_PEOPLE.find((p) => p.first_name === "Isaac")!.id;
    const group: GroupMembership = { groupId: DEMO_GROUPS[0].id, name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
    const admin = { ...group, isLeader: true };
    const serving = createDemoServing(() => isaac, undefined, undefined, pages);
    for (const team of (await serving.servingTeamsAdmin(viewer, admin)).teams) await serving.servingDeleteTeam(group.groupId, team.id);
    await serving.servingSaveTeam(group.groupId, null, { name: "Class team", description: "", color: "", icon: "", is_serving_role: false }, 0);
    const teamId = (await serving.servingTeamsAdmin(viewer, admin)).teams[0].id;
    const seen = async () => [
      await serving.servingOffered(viewer, group),
      (await serving.servingTeams(viewer, group)).access[teamId].can_open,
      (await serving.servingTeam(viewer, group, teamId)) !== null,
    ];
    expect(await seen()).toEqual([false, false, false]);
    await pages.backend.teamAddLink(teamId, link(1));
    expect(await seen()).toEqual([true, true, true]);
    await pages.backend.teamDeleteItem((await pages.backend.teamReading(viewer, teamId)).items![0]);
    expect(await seen()).toEqual([false, false, false]);
  });
});
