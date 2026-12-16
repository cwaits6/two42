// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RoleRoster, type RosterMember } from "./RoleRoster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const team = (count: number): RosterMember[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p-${i}`,
    first_name: `Sam${i}`,
    last_name: "Member",
    preferred_name: null,
    avatar_url: null,
    is_leader: i === 0,
  }));

async function render(members: RosterMember[], showAll?: { teamName: string }) {
  await act(async () => root.render(createElement(RoleRoster, { members, showAll })));
}

const photos = () => host.querySelectorAll('[data-slot="avatar"]').length;
const button = () => host.querySelector("button");
/** The card's lines without the names on them, so two teams can be compared. */
const shape = () => [...host.querySelectorAll("p")].map((p) => p.className);

describe("RoleRoster", () => {
  it("shows a few photos, the count and the team lead", async () => {
    await render(team(3));
    expect(photos()).toBe(3);
    expect(host.textContent).toContain("3 people");
    expect(host.textContent).toContain("Team lead: Sam0 Member");
    expect(host.textContent).not.toContain("Sam1 Member");
  });

  it("takes the same lines for 40 people as for 3, with five photos at most", async () => {
    await render(team(3));
    const small = shape();
    await render(team(40));
    expect(shape()).toEqual(small);
    expect(photos()).toBe(5);
    expect(host.textContent).toContain("40 people");
  });

  it("keeps the lead's name on one line", async () => {
    await render(team(3));
    expect([...host.querySelectorAll("p")].find((p) => p.textContent?.startsWith("Team lead"))?.className).toContain(
      "truncate",
    );
  });

  it("says when no one is on the team, with nothing to show", async () => {
    await render([], { teamName: "Prayer team" });
    expect(host.textContent).toBe("No one is on this team yet.");
    expect(button()).toBeNull();
  });

  it("has no Show all on a card that opens the team", async () => {
    await render(team(12));
    expect(button()).toBeNull();
  });

  it("lists everyone in place with Show all, and hides them again", async () => {
    await render(team(12), { teamName: "Prayer team" });
    expect(button()!.textContent).toBe("Show all");
    expect(button()!.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelectorAll("li")).toHaveLength(0);

    await act(async () => button()!.click());
    const rows = [...host.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toBe("SMSam0 MemberTeam lead");
    expect(rows[11]).toBe("SMSam11 Member");
    expect(button()!.textContent).toBe("Show less");

    await act(async () => button()!.click());
    expect(host.querySelectorAll("li")).toHaveLength(0);
  });
});
