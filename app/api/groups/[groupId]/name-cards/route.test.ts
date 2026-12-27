import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NameCard } from "@/lib/directory/print/nameCards";

const GROUP = "11111111-1111-4111-8111-111111111111";
const GROUP_B = "22222222-2222-4222-8222-222222222222";
const NOT_MINE = "33333333-3333-4333-8333-333333333333";

const person = (id: string, first_name: string, last_name: string, extra = {}) => ({
  id, first_name, last_name, preferred_name: null, suffix: null, avatar_url: null, ...extra,
});
const user = { value: { id: "viewer" } as { id: string } | null };
const memberships = { value: [] as { id: string; name: string }[], fails: false };
const listed = { value: null as unknown, asked: [] as unknown[] };
const late = { value: [] as unknown[] | null, asked: [] as { ids: string[] }[] };
const hidden = { value: [] as unknown[] | null };
const recheck = { groups: [] as string[], fails: false };
const unsignable = new Set<string>();

vi.mock("@/lib/supabase/server", () => ({
  createClient: () =>
    Promise.resolve({
      from: (table: string) => {
        expect(table).toBe("group_members");
        const query = {
          select: () => query,
          eq: () => query,
          in: () =>
            Promise.resolve(
              recheck.fails
                ? { data: null, error: { code: "500" } }
                : { data: recheck.groups.map((group_id) => ({ group_id })), error: null },
            ),
        };
        return query;
      },
    }),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: () => Promise.resolve(user.value) }));
vi.mock("@/lib/groups/server", () => ({
  getGroupMemberships: () => (memberships.fails ? Promise.reject(new Error("down")) : Promise.resolve(memberships.value)),
}));
vi.mock("@/lib/directory/groupDirectoryRead", () => ({
  readGroupPeople: (args: unknown) => {
    listed.asked.push(args);
    return Promise.resolve(listed.value);
  },
  readListedPeople: (args: { ids: string[] }) => {
    late.asked.push(args);
    return Promise.resolve(late.value);
  },
}));
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: () => Promise.resolve(hidden.value) }));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrls: (urls: (string | null)[]) => Promise.resolve(urls.map((url) => (url && !unsignable.has(url) ? `signed:${url}` : null))),
}));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn(), logError: vi.fn() }));

const { GET } = await import("@/app/api/groups/[groupId]/name-cards/route");

const get = (query = `?groups=${GROUP}`, groupId = GROUP) =>
  GET(new Request(`https://two42.example/api/groups/${groupId}/name-cards${query}`), { params: Promise.resolve({ groupId }) });
const cardsOf = async (response: Response) => ((await response.json()) as { cards: NameCard[] }).cards;
/** The refusal, with no one's name in it. */
async function refused(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(await response.text()).not.toMatch(/Barnes|Hale/);
}

beforeEach(() => {
  user.value = { id: "viewer" };
  memberships.value = [{ id: GROUP, name: "Young Couples" }, { id: GROUP_B, name: "Bible Study" }];
  memberships.fails = false;
  listed.asked.length = 0;
  listed.value = {
    rosters: new Map([[GROUP, ["viewer", "p1", "h1", "pending"]], [GROUP_B, ["viewer", "h1"]]]),
    people: [person("viewer", "Ada", "Barnes", { avatar_url: "ada" }), person("p1", "Cy", "Dale")],
  };
  late.value = [];
  late.asked.length = 0;
  hidden.value = [
    { ...person("h1", "Iris", "Hale", { avatar_url: "iris" }), has_login: true, group_ids: [GROUP, GROUP_B] },
    { ...person("h2", "Else", "Where"), has_login: true, group_ids: [NOT_MINE] },
  ];
  recheck.groups = [GROUP];
  recheck.fails = false;
  unsignable.clear();
});

describe("GET /api/groups/[groupId]/name-cards", () => {
  it("refuses a signed-out request, a group the viewer isn't in, and no groups, before any read", async () => {
    await refused(await get(`?groups=${GROUP}`, "not-a-group"), 404);
    await refused(await get(`?groups=${GROUP}`, NOT_MINE), 404);
    await refused(await get(""), 400);
    await refused(await get(`?groups=${GROUP},${NOT_MINE}`), 409);
    user.value = null;
    await refused(await get(), 401);
    expect(listed.asked).toEqual([]);
  });

  it("makes a card for everyone on the roster but someone pending, hidden people and the viewer included", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await cardsOf(response)).toEqual([
      { name: "Ada Barnes", initials: "AB", photo: "signed:ada", groups: [] },
      { name: "Cy Dale", initials: "CD", photo: null, groups: [] },
      { name: "Iris Hale", initials: "IH", photo: "signed:iris", groups: [] },
    ]);
  });

  it("reads only the name and photo, of the chosen groups", async () => {
    recheck.groups = [GROUP, GROUP_B];
    const cards = await cardsOf(await get(`?groups=${GROUP_B},${GROUP},${GROUP}`));
    expect(listed.asked).toEqual([{ groupIds: [GROUP, GROUP_B], caller: "name-cards", columns: "name-and-photo" }]);
    expect(cards.find((c) => c.name === "Iris Hale")?.groups).toEqual(["Bible Study", "Young Couples"]);
    for (const card of cards) expect(Object.keys(card).sort()).toEqual(["groups", "initials", "name", "photo"]);
  });

  it("reads again whoever is in neither read, so someone who just stopped hiding is not left out", async () => {
    hidden.value = [];
    late.value = [person("h1", "Iris", "Hale")];
    expect((await cardsOf(await get())).map((c) => c.name)).toContain("Iris Hale");
    expect(late.asked[0].ids).toEqual(["h1", "pending"]);
  });

  it("makes no cards when any read fails", async () => {
    memberships.fails = true;
    await refused(await get(), 500);
    memberships.fails = false;

    const whole = listed.value;
    listed.value = null;
    await refused(await get(), 500);
    listed.value = whole;

    const hiding = hidden.value;
    hidden.value = null;
    await refused(await get(), 500);
    hidden.value = hiding;

    late.value = null;
    await refused(await get(), 500);
    late.value = [];

    recheck.fails = true;
    await refused(await get(), 500);
  });

  it("makes no cards when the viewer left a chosen group while it was read", async () => {
    recheck.groups = [];
    await refused(await get(), 409);
    recheck.groups = [GROUP];
    listed.value = { rosters: new Map([[GROUP, []]]), people: [] };
    await refused(await get(), 409);
  });

  it("makes no cards when the viewer is missing from one of two rosters, though in both groups again by the end", async () => {
    recheck.groups = [GROUP, GROUP_B];
    listed.value = { ...(listed.value as object), rosters: new Map([[GROUP, ["viewer", "p1"]], [GROUP_B, []]]) };
    await refused(await get(`?groups=${GROUP},${GROUP_B}`), 409);
  });

  it("links no photo that can't be signed", async () => {
    unsignable.add("ada");
    expect((await cardsOf(await get()))[0]).toMatchObject({ initials: "AB", photo: null });
  });

  it("makes a card for each of more than one hundred people", async () => {
    const people = Array.from({ length: 130 }, (_, i) => person(`m${i}`, "Ada", `Name${i}`));
    listed.value = { rosters: new Map([[GROUP, ["viewer", ...people.map((p) => p.id)]]]), people };
    late.value = [person("viewer", "Ada", "Barnes")];
    expect(await cardsOf(await get())).toHaveLength(131);
  });

  it("reads through the request client only, and keeps nothing", () => {
    for (const file of ["./route.ts", "../../../../../lib/directory/print/chosenGroups.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source).not.toContain("createServiceClient");
      expect(source).not.toMatch(/\.(insert|upsert|update|delete)\(/);
    }
  });
});
