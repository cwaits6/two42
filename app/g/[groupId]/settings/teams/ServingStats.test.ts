// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hiddenPerson } from "@/lib/people/testPeople";
import { orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const supabase = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => supabase.current }));

const { ServingStats } = await import("./ServingStats");

let root: Root;

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

describe("ServingStats", () => {
  it("counts every turn served past one page, read in a unique order", async () => {
    const fake = pagedTestClient({
      tables: {
        serving_team_settings: [{ team_id: "team", teams: { name: "Greeters" } }],
        serving_signups: rowsOf(1001, (i) => ({
          id: `s${i}`,
          service_date: "2026-01-04",
          team_id: "team",
          serving_signup_attendees: [
            { profile_id: "sam", profiles: { id: "sam", first_name: "Sam", last_name: "Lee", preferred_name: null } },
          ],
        })),
      },
    });
    supabase.current = fake.client;
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root.render(createElement(ServingStats, { groupId: "group", today: "2026-06-01" }));
    });

    expect(host.textContent).toContain("1001 turns served by 1 member");
    expect(orderOf(fake.readsOf("serving_signups")[0])).toEqual(["service_date", "id"]);
  });

  it("names and counts a hidden person who served", async () => {
    supabase.current = pagedTestClient({
      tables: {
        serving_team_settings: [{ team_id: "team", teams: { name: "Greeters" } }],
        serving_signups: [
          {
            id: "s1",
            service_date: "2026-01-04",
            team_id: "team",
            serving_signup_attendees: [{ profile_id: "hana", profiles: null }],
          },
        ],
        hidden_group_people: [hiddenPerson("hana")],
      },
    }).client;
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => {
      root.render(createElement(ServingStats, { groupId: "group", today: "2026-06-01" }));
    });
    expect(host.textContent).toContain("1 turn served by 1 member");
    expect(host.textContent).toContain("Hana Hidden");
  });
});
