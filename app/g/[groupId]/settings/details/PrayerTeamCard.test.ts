// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));
const upsert = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({
      upsert: (row: unknown) => ({
        select: async () => {
          upsert(row);
          return { data: [{ group_id: "g1" }], error: null };
        },
      }),
    }),
  }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { PrayerTeamCard } = await import("./PrayerTeamCard");

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  upsert.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

async function renderAndTurnOn(memberNames: string[], hiddenCount: number) {
  await act(async () =>
    root.render(
      createElement(PrayerTeamCard, {
        groupId: "g1",
        teams: [{ id: "t1", name: "Care team", memberNames, hiddenCount }],
        currentId: null,
        teamsHref: "/g/g1/settings/teams",
      }),
    ),
  );
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "Turn on prayer team");
  if (!button) throw new Error("No Turn on prayer team button");
  await act(async () => void button.click());
}

describe("PrayerTeamCard", () => {
  it("confirms a team whose only members aren't listed in the directory, and saves nothing yet", async () => {
    await renderAndTurnOn([], 2);
    expect(document.body.textContent).toContain("These people will see requests shared with the prayer team.");
    expect(document.body.textContent).toContain("2 more people not listed in the directory");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("lists the names it can see and counts the rest", async () => {
    await renderAndTurnOn(["Zoe Carter"], 1);
    expect(document.body.textContent).toContain("Zoe Carter");
    expect(document.body.textContent).toContain("1 more person not listed in the directory");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("turns on an empty team straight away", async () => {
    await renderAndTurnOn([], 0);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ group_id: "g1", prayer_team_id: "t1" }));
    expect(document.body.textContent).not.toContain("These people will see requests");
  });
});
