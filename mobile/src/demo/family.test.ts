import { createDemoFamily, type DemoFamilyPerson, type DemoFamilySeed } from "./family";

const person = (id: string, over: Partial<DemoFamilyPerson> = {}): DemoFamilyPerson => ({
  id,
  first_name: id[0].toUpperCase() + id.slice(1),
  last_name: "Faker",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  gender: null,
  family_id: null,
  hidden: false,
  pending: false,
  has_login: true,
  ...over,
});

function demo(people: DemoFamilyPerson[], seed: DemoFamilySeed = { links: [], requests: [] }) {
  let me = people[0].id;
  let admin = false;
  const blocks: string[] = [];
  const family = createDemoFamily(
    {
      me: () => me,
      isAdmin: () => admin,
      people: () => people,
      sees: (id) => !people.find((p) => p.id === id)?.hidden,
      blocks: (by, whom) => blocks.includes(`${by}:${whom}`),
    },
    seed,
  );
  return {
    ...family,
    as: (id: string, isAdmin = false) => {
      me = id;
      admin = isAdmin;
    },
    block: (by: string, whom: string) => blocks.push(`${by}:${whom}`),
  };
}

const three = () => [person("ann"), person("ruth", { gender: "female" }), person("ben", { gender: "male" })];

describe("demo family links", () => {
  it("shows a request to the person asked, and links the two once they accept", async () => {
    const d = demo(three());
    expect(await d.backend.askFamily("ruth", "parent")).toEqual({ ok: true });
    expect(await d.backend.myFamily()).toEqual([expect.objectContaining({ kind: "sent", person_id: "ruth", person_is: "parent" })]);
    expect(await d.backend.visibleFamilyLinks()).toEqual([]);
    d.as("ruth");
    const [got] = await d.backend.myFamily();
    expect(got).toMatchObject({ kind: "got", person_id: "ann", person_is: "child" });
    expect(await d.backend.acceptFamily(got.id)).toEqual({ ok: true });
    expect(await d.backend.visibleFamilyLinks()).toEqual([expect.objectContaining({ parent_id: "ruth", child_id: "ann" })]);
    expect(await d.backend.acceptFamily(got.id)).toEqual({ ok: false, gone: true });
  });

  it("never tells the asker they were declined, and never shows a second request", async () => {
    const d = demo(three());
    await d.backend.askFamily("ruth", "parent");
    d.as("ruth");
    await d.backend.declineFamily((await d.backend.myFamily())[0].id);
    d.as("ann");
    const [sent] = await d.backend.myFamily();
    expect(sent.kind).toBe("sent");
    await d.backend.cancelFamily(sent.id);
    expect(await d.backend.askFamily("ruth", "parent")).toEqual({ ok: true });
    d.as("ruth");
    expect(await d.backend.myFamily()).toEqual([]);
  });

  it("links at once when each names the other the same way round", async () => {
    const d = demo(three());
    await d.backend.askFamily("ruth", "parent");
    d.as("ruth");
    await d.backend.askFamily("ann", "child");
    expect(await d.backend.myFamily()).toEqual([expect.objectContaining({ kind: "link", person_id: "ann", person_is: "child" })]);
  });

  it("refuses with the reasons the search shows", async () => {
    const d = demo([person("ann", { family_id: "h1" }), person("ruth", { family_id: "h1" }), person("ben"), person("cara")]);
    d.block("ann", "cara");
    await d.backend.askFamily("ben", "child");
    expect(await d.backend.askFamily("ruth", "parent")).toEqual({ ok: false, code: "FL003" });
    expect(await d.backend.askFamily("ben", "child")).toEqual({ ok: false, code: "FL004" });
    expect(await d.backend.askFamily("cara", "child")).toEqual({ ok: false, code: "FL005" });
    expect(await d.backend.askFamily("ann", "child")).toEqual({ ok: false, code: "FL001" });
    const found = await d.backend.searchFamily("faker");
    expect(Object.fromEntries(found.map((p) => [p.id, p.refusal]))).toEqual({ ruth: "household", ben: "asked", cara: "blocked" });
  });

  it("holds a request to someone who blocked the asker, without saying so", async () => {
    const d = demo(three());
    d.block("ruth", "ann");
    expect(await d.backend.askFamily("ruth", "parent")).toEqual({ ok: true });
    expect((await d.backend.myFamily())[0].kind).toBe("sent");
    d.as("ruth");
    expect(await d.backend.myFamily()).toEqual([]);
  });

  it("leaves a hidden person's link off entries, and on both people's own lists", async () => {
    const d = demo([person("ann"), person("ruth", { hidden: true }), person("ben")], {
      links: [{ id: "l1", parent: "ruth", child: "ann" }],
      requests: [],
    });
    expect(await d.backend.visibleFamilyLinks()).toEqual([]);
    expect(await d.backend.myFamily()).toEqual([expect.objectContaining({ person_hidden: true, viewer_hidden: false })]);
    d.as("ben", true);
    expect(await d.backend.visibleFamilyLinks()).toHaveLength(1);
  });

  it("waits for a church admin when the person asked has no account", async () => {
    const d = demo([person("ann"), person("rowan", { has_login: false }), person("local")]);
    await d.backend.askFamily("rowan", "parent");
    expect(d.waiting()).toEqual([expect.objectContaining({ asked_is: "parent", asker: expect.objectContaining({ first_name: "Ann" }) })]);
    d.as("local", true);
    expect(await d.backend.acceptFamily(d.waiting()[0].id)).toEqual({ ok: true });
    expect(d.waiting()).toEqual([]);
    expect(await d.backend.memberFamily("rowan")).toEqual([expect.objectContaining({ kind: "link", person_id: "ann", person_is: "child" })]);
  });

  it("links two members without an account at once, and adds for nobody who has one", async () => {
    const d = demo([person("local"), person("rowan", { has_login: false }), person("sage", { has_login: false }), person("ann")]);
    d.as("local", true);
    expect(await d.backend.addMemberFamily("rowan", "sage", "child")).toEqual({ ok: true });
    expect(await d.backend.memberFamily("rowan")).toEqual([expect.objectContaining({ kind: "link", person_id: "sage" })]);
    expect(await d.backend.addMemberFamily("ann", "rowan", "child")).toEqual({ ok: false, code: "FL001" });
    d.as("ann");
    expect(await d.backend.memberFamily("rowan")).toEqual([]);
  });

  it("suggests people with the member's last name who can still be asked", async () => {
    const d = demo([person("ann"), person("ruth"), person("ben"), person("cara", { last_name: "Other" }), person("dan", { hidden: true })]);
    await d.backend.askFamily("ruth", "parent");
    expect((await d.backend.suggestFamily()).map((p) => p.id)).toEqual(["ben"]);
  });
});
