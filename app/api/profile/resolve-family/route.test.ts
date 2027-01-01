import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: { id: "me" } as { id: string } | null }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.user } }) }, rpc }),
}));

const { POST } = await import("./route");

const post = (body: unknown) => POST(new Request("http://test/", { method: "POST", body: JSON.stringify(body) }));
const row = (household: string, person: string, over = {}) => ({
  household_id: household,
  family_name: `${household} house`,
  person_id: person,
  first_name: person,
  last_name: "Rowe",
  preferred_name: null,
  suffix: null,
  relationship: "primary",
  can_link: true,
  in_family: false,
  ...over,
});

beforeEach(() => {
  session.user = { id: "me" };
  rpc.mockReset();
  rpc.mockResolvedValue({ data: [], error: null });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("POST /api/profile/resolve-family", () => {
  it("gathers each household's people, in the order the search gives them", async () => {
    rpc.mockResolvedValue({
      data: [
        row("Hill", "Ann"),
        row("Hill", "Bob", { relationship: "spouse", can_link: false, in_family: true }),
        row("Lake", "Cy", { relationship: "child" }),
      ],
      error: null,
    });
    const body = await (await post({ last_name: "Rowe" })).json();
    expect(rpc).toHaveBeenCalledWith("setup_households", { _last_name: "Rowe" });
    expect(body).toEqual({
      matches: [
        {
          id: "Hill",
          family_name: "Hill house",
          members: [
            { name: "Ann Rowe", relationship: "primary", id: "Ann", can_link: true, in_family: false },
            { name: "Bob Rowe", relationship: "spouse", id: "Bob", can_link: false, in_family: true },
          ],
        },
        {
          id: "Lake",
          family_name: "Lake house",
          members: [{ name: "Cy Rowe", relationship: "child", id: "Cy", can_link: true, in_family: false }],
        },
      ],
    });
  });

  it("still lists someone with no name, whom the question can't ask about", async () => {
    rpc.mockResolvedValue({ data: [row("Hill", "x", { first_name: null, last_name: null })], error: null });
    const { matches } = await (await post({ last_name: "Rowe" })).json();
    expect(matches[0].members[0]).toMatchObject({ name: "Unknown", relationship: "primary", can_link: false });
  });

  it("searches for nothing without a last name, and refuses anyone signed out", async () => {
    for (const last_name of [undefined, "  ", 4]) {
      expect(await (await post({ last_name })).json()).toEqual({ matches: [] });
    }
    session.user = null;
    expect((await post({ last_name: "Rowe" })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers a failed search as a failure, not as nobody found", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000" } });
    expect((await post({ last_name: "Rowe" })).status).toBe(500);
  });
});
