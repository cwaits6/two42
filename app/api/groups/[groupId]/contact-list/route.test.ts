import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ContactList } from "@/lib/directory/print/contactList";
import { listedHousehold, listedPerson, unclaimed } from "@/lib/directory/print/fixtures";

const GROUP = "11111111-1111-4111-8111-111111111111";
const GROUP_B = "22222222-2222-4222-8222-222222222222";
const NOT_MINE = "33333333-3333-4333-8333-333333333333";
const stored = (name: string) => `http://127.0.0.1:54321/storage/v1/object/public/avatars/org/${name}.jpg`;

const user = { value: { id: "viewer" } as { id: string } | null };
const memberships = { value: [] as { id: string; name: string }[], fails: false };
const directory = { value: null as unknown };
const readArgs: { groupIds: string[]; caller: string }[] = [];
const counts = { rows: [] as { family_id: string; people: number }[], fails: false, asked: [] as string[] };
const unsignable = new Set<string>();
// What the reads that close the request find: the viewer's memberships and each person's household.
const recheck = { groups: [] as string[], households: [] as { id: string; family_id: string }[], fails: "" };
const zone = { value: "America/Chicago" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: () =>
    Promise.resolve({
      from: (table: string) => {
        const answer = () =>
          Promise.resolve(
            recheck.fails === table
              ? { data: null, error: { code: "500" } }
              : { data: table === "group_members" ? recheck.groups.map((group_id) => ({ group_id })) : recheck.households, error: null },
          );
        const query = { select: () => query, eq: () => query, in: answer };
        return query;
      },
      rpc: (name: string, args: { _family_ids: string[] }) => {
        expect(name).toBe("household_people_counts");
        counts.asked.push(...args._family_ids);
        return Promise.resolve(counts.fails ? { data: null, error: { code: "500" } } : { data: counts.rows, error: null });
      },
    }),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: () => Promise.resolve(user.value) }));
vi.mock("@/lib/groups/server", () => ({
  getGroupMemberships: () => (memberships.fails ? Promise.reject(new Error("down")) : Promise.resolve(memberships.value)),
}));
vi.mock("@/lib/directory/groupDirectoryRead", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/directory/groupDirectoryRead")>()),
  readGroupDirectory: (args: (typeof readArgs)[number]) => {
    readArgs.push(args);
    return Promise.resolve(directory.value);
  },
}));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrls: (urls: (string | null)[]) => Promise.resolve(urls.map((url) => (url && !unsignable.has(url) ? `signed:${url}` : null))),
}));
vi.mock("@/lib/branding", () => ({ getRequestBranding: () => Promise.resolve({ display_name: "Grace Fellowship" }) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: () => Promise.resolve(zone.value) }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn(), logError: vi.fn() }));

const { GET } = await import("@/app/api/groups/[groupId]/contact-list/route");

const get = (query = `?groups=${GROUP}`, groupId = GROUP) =>
  GET(new Request(`https://two42.example/api/groups/${groupId}/contact-list${query}`), { params: Promise.resolve({ groupId }) });
const listOf = async (response: Response) => ((await response.json()) as { list: ContactList }).list;

beforeEach(() => {
  user.value = { id: "viewer" };
  memberships.value = [
    { id: GROUP, name: "Young Couples" },
    { id: GROUP_B, name: "Group B" },
  ];
  memberships.fails = false;
  readArgs.length = 0;
  counts.rows = [{ family_id: "f1", people: 2 }];
  counts.fails = false;
  counts.asked = [];
  unsignable.clear();
  recheck.groups = [GROUP];
  recheck.households = [
    { id: "p1", family_id: "f1" },
    { id: "p2", family_id: "f1" },
  ];
  recheck.fails = "";
  zone.value = "America/Chicago";
  directory.value = {
    // "hidden" hides their details: on the roster, and absent from the directory's read.
    rosters: new Map([[GROUP, ["viewer", "p1", "p2", "hidden"]]]),
    people: [
      listedPerson("p1", "Henry", "Mockingham", { family_id: "f1", relationship: "primary", avatar_url: stored("henry") }),
      listedPerson("p2", "Harriet", "Mockingham", { family_id: "f1", relationship: "spouse" }),
      listedPerson("viewer", "Ada", "Barnes", { avatar_url: stored("ada") }),
    ],
    households: [
      listedHousehold("f1", "Mockingham", {
        photo_url: stored("mockingham"),
        members: [
          { id: "p1", relationship: "primary" },
          { id: "p2", relationship: "spouse" },
        ],
        family_members_list: [unclaimed("fm1", "Jack", "Mockingham")],
      }),
    ],
  };
  vi.useFakeTimers({ now: new Date("2026-12-27T03:30:00Z"), toFake: ["Date"] });
});

describe("GET /api/groups/[groupId]/contact-list", () => {
  it("refuses a signed-out request", async () => {
    user.value = null;
    expect((await get()).status).toBe(401);
  });

  it("answers not found for a malformed group or one the viewer isn't in", async () => {
    expect((await get(`?groups=${GROUP}`, "not-a-group")).status).toBe(404);
    expect((await get(`?groups=${GROUP}`, NOT_MINE)).status).toBe(404);
    expect(readArgs).toEqual([]);
  });

  it("asks for at least one group", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("?groups=")).status).toBe(400);
  });

  it("makes no list when a chosen group is one the viewer is not in, whatever else is chosen", async () => {
    const response = await get(`?groups=${GROUP},${NOT_MINE}`);
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("Mockingham");
    expect(readArgs).toEqual([]);
  });

  it("makes no list when the viewer left a chosen group while it was read", async () => {
    // Added back by the closing read, so only the roster shows it.
    recheck.groups = [GROUP, GROUP_B];
    directory.value = {
      ...(directory.value as object),
      rosters: new Map([
        [GROUP, ["viewer", "p1"]],
        [GROUP_B, []],
      ]),
    };
    const response = await get(`?groups=${GROUP},${GROUP_B}`);
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("Mockingham");
  });

  it("makes no list when any read fails", async () => {
    const whole = directory.value;
    directory.value = null;
    let response = await get();
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Couldn't make the contact list");

    directory.value = whole;
    counts.fails = true;
    response = await get();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("Mockingham");

    memberships.fails = true;
    expect((await get()).status).toBe(500);
  });

  it("makes no list when the viewer was removed after their row in a roster was read", async () => {
    recheck.groups = [];
    const response = await get();
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("Mockingham");
  });

  it("makes no list when a closing read fails", async () => {
    for (const table of ["group_members", "profiles_directory"]) {
      recheck.fails = table;
      expect((await get()).status).toBe(500);
    }
  });

  it("withholds the household photo when a listed person left the household mid-request", async () => {
    // The count still matches: it was taken after they left, with someone unseen still there.
    recheck.households = [{ id: "p1", family_id: "f1" }];
    const [, mockinghams] = (await listOf(await get())).entries;
    expect(mockinghams.householdPhoto).toBeNull();
  });

  it("reads the chosen groups through the shared directory read", async () => {
    await get(`?groups=${GROUP_B},${GROUP},${GROUP}`);
    expect(readArgs).toHaveLength(1);
    expect(readArgs[0].groupIds).toEqual([GROUP, GROUP_B]);
    expect(readArgs[0].caller).toBe("contact-list");
  });

  it("answers with the list: households together, the header, and signed photo links", async () => {
    recheck.groups = [GROUP, GROUP_B];
    const response = await get(`?groups=${GROUP},${GROUP_B}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const list = await listOf(response);
    expect(list.groups).toEqual(["Young Couples", "Group B"]);
    expect(list.churchName).toBe("Grace Fellowship");
    expect(list.entries.map((e) => e.title)).toEqual(["Ada Barnes", "Mockingham"]);
    const [ada, mockinghams] = list.entries;
    expect(ada.people[0].photo).toBe(`signed:${stored("ada")}`);
    expect(mockinghams.householdPhoto).toBe(`signed:${stored("mockingham")}`);
    expect(mockinghams.people.map((p) => p.photo)).toEqual([`signed:${stored("henry")}`, null]);
    expect(mockinghams.alsoListed).toEqual(["Jack Mockingham"]);
    expect(counts.asked).toEqual(["f1"]);
  });

  it("writes the printed date in the church's time zone", async () => {
    // 03:30 UTC on the 27th is still the 26th in Chicago.
    expect((await listOf(await get())).printedOn).toBe("December 26, 2026");
    zone.value = "Asia/Tokyo";
    expect((await listOf(await get())).printedOn).toBe("December 27, 2026");
  });

  it("never names a person the directory hides, or links their photo", async () => {
    const body = await (await get()).text();
    expect(body).not.toContain("hidden");
  });

  it("withholds the household photo when the household has someone who is not on the list", async () => {
    counts.rows = [{ family_id: "f1", people: 3 }];
    const [, mockinghams] = (await listOf(await get())).entries;
    expect(mockinghams.householdPhoto).toBeNull();
    expect(mockinghams.people[0].photo).toBe(`signed:${stored("henry")}`);
  });

  it("prints a photo that can't be signed as no photo", async () => {
    unsignable.add(stored("mockingham"));
    const [, mockinghams] = (await listOf(await get())).entries;
    expect(mockinghams.householdPhoto).toBeNull();
  });

  it("answers an empty list when the directory shows no one in the groups", async () => {
    directory.value = { rosters: new Map([[GROUP, ["viewer", "hidden"]]]), people: [], households: [] };
    const response = await get();
    expect(response.status).toBe(200);
    expect((await listOf(response)).entries).toEqual([]);
  });

  it("links no photo and asks for no count without photos", async () => {
    const body = await (await get(`?groups=${GROUP}&photos=0`)).text();
    expect(body).not.toContain("signed:");
    expect(body).not.toContain("storage/v1");
    expect(counts.asked).toEqual([]);
  });

  it("reads through the request client only, and keeps nothing", () => {
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(source).not.toContain("createServiceClient");
    expect(source).not.toMatch(/\.(insert|upsert|update|delete)\(/);
  });
});
