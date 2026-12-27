import { describe, expect, it } from "vitest";
import { buildContactList, monthAndDay, printedDate, type ListedHousehold, type ListedPerson } from "./contactList";
import { listedHousehold, listedPerson, unclaimed } from "./fixtures";

const PHOTO = "https://two42.example/storage/v1/object/public/avatars/org/families/f1/a.jpg";

const build = (people: ListedPerson[], households: ListedHousehold[] = [], counts: [string, number][] = []) =>
  buildContactList({
    people,
    households,
    counts: new Map(counts),
    groups: ["Young Couples"],
    churchName: "Grace Fellowship",
    printedOn: "December 26, 2026",
  });

const henry = listedPerson("p1", "Henry", "Mockingham", { family_id: "f1", relationship: "primary", avatar_url: "henry.jpg" });
const harriet = listedPerson("p2", "Harriet", "Mockingham", { family_id: "f1", relationship: "spouse", avatar_url: "harriet.jpg" });
const mockinghams = (extra: Partial<ListedHousehold> = {}) =>
  listedHousehold("f1", "Mockingham", {
    photo_url: PHOTO,
    members: [
      { id: "p1", relationship: "primary" },
      { id: "p2", relationship: "spouse" },
    ],
    ...extra,
  });

describe("buildContactList", () => {
  it("carries the header's groups, church and date", () => {
    const list = build([]);
    expect(list).toEqual({ groups: ["Young Couples"], churchName: "Grace Fellowship", printedOn: "December 26, 2026", entries: [] });
  });

  it("lists a person in two chosen groups once", () => {
    const ada = listedPerson("p5", "Ada", "Barnes");
    expect(build([ada, ada]).entries).toHaveLength(1);
  });

  it("keeps a household together and sorts entries by household name or last name, ties by first name", () => {
    const list = build(
      [
        listedPerson("p7", "Zed", "Abbott"),
        harriet,
        listedPerson("p6", "Will", "Nash"),
        henry,
        listedPerson("p5", "Ada", "Nash"),
        listedPerson("p8", "Bea", "mockingham"),
      ],
      [mockinghams()],
    );
    expect(list.entries.map((e) => e.title)).toEqual(["Zed Abbott", "Bea mockingham", "Mockingham", "Ada Nash", "Will Nash"]);
    expect(list.entries[2].people.map((p) => p.name)).toEqual(["Henry Mockingham", "Harriet Mockingham"]);
  });

  it("orders a household's people as the directory's household entry does", () => {
    const child = listedPerson("p3", "Abe", "Mockingham", { family_id: "f1", relationship: "child" });
    const list = build([child, harriet, henry], [mockinghams({ members: [{ id: "p3", relationship: "child" }, ...mockinghams().members] })]);
    expect(list.entries[0].people.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("makes a person whose household the viewer can't read an entry of their own", () => {
    const list = build([henry]);
    expect(list.entries).toEqual([expect.objectContaining({ id: "p1", title: "Henry Mockingham", householdPhoto: null })]);
  });

  it("never lists a person the directory hides, by name or by photo", () => {
    // The directory's read leaves a hidden person out; a row marked hidden is dropped as well.
    const hidden = { ...listedPerson("p9", "Ruth", "Fixtureton", { avatar_url: "ruth.jpg" }), hidden: true as const };
    const text = JSON.stringify(build([henry, hidden]));
    expect(text).not.toContain("Ruth");
    expect(text).not.toContain("ruth.jpg");
  });

  it("shows the household photo when everyone in the household is on the list", () => {
    const [entry] = build([henry, harriet], [mockinghams()], [["f1", 2]]).entries;
    expect(entry.householdPhoto).toBe(PHOTO);
    // Each person's own photo stays known, for a household photo that does not load.
    expect(entry.people.map((p) => p.photo)).toEqual(["henry.jpg", "harriet.jpg"]);
  });

  it("prints a child with no account by name, after the members, and still shows the household photo", () => {
    const household = mockinghams({ family_members_list: [unclaimed("fm1", "Jack", "Mockingham")] });
    const [entry] = build([henry, harriet], [household], [["f1", 2]]).entries;
    expect(entry.people.map((p) => p.name)).toEqual(["Henry Mockingham", "Harriet Mockingham"]);
    expect(entry.alsoListed).toEqual(["Jack Mockingham"]);
    expect(entry.householdPhoto).toBe(PHOTO);
  });

  it("prints a person only listed in a household in no entry when no member of it is on the list", () => {
    const household = mockinghams({ family_members_list: [unclaimed("fm1", "Jack", "Mockingham")] });
    const list = build([listedPerson("p5", "Ada", "Barnes")], [household], [["f1", 2]]);
    expect(JSON.stringify(list)).not.toContain("Jack");
    expect(list.entries.map((e) => e.title)).toEqual(["Ada Barnes"]);
  });

  it("shows each person's own photo when someone in the household hides their details", () => {
    // The directory shows two people; the household has three.
    const [entry] = build([henry, harriet], [mockinghams()], [["f1", 3]]).entries;
    expect(entry.householdPhoto).toBeNull();
    expect(entry.people.map((p) => p.photo)).toEqual(["henry.jpg", "harriet.jpg"]);
  });

  it("shows each person's own photo when someone in the household is not in the chosen groups", () => {
    const [entry] = build([henry], [mockinghams()], [["f1", 2]]).entries;
    expect(entry.householdPhoto).toBeNull();
    expect(entry.people.map((p) => p.name)).toEqual(["Henry Mockingham"]);
  });

  it("withholds the household photo when a record is claimed by someone who is not on the list", () => {
    const household = mockinghams({
      family_members_list: [{ ...unclaimed("fm2", "Abe", "Mockingham"), claimed_profile_id: "p3" }],
    });
    const [entry] = build([henry, harriet], [household], [["f1", 2]]).entries;
    expect(entry.householdPhoto).toBeNull();
    expect(entry.alsoListed).toEqual([]);
  });

  it("withholds the household photo when the household has no count", () => {
    expect(build([henry, harriet], [mockinghams()]).entries[0].householdPhoto).toBeNull();
  });

  it("prints only the details the directory gave", () => {
    const ada = listedPerson("p5", "Ada", "Barnes", { email: "ada@example.com", birth_month: 3, birth_day: 9 });
    const [entry] = build([ada]).entries;
    expect(entry.people[0]).toMatchObject({ phone: null, email: "ada@example.com", birthday: "March 9" });
    expect(entry).toMatchObject({ homePhone: null, address: null, anniversary: null });
  });

  it("prints a household's home phone, address and anniversary as month and day", () => {
    const household = mockinghams({
      phone_home: "+12175550142",
      address_line1: "12 Elm St",
      city: "Springfield",
      state: "IL",
      postal_code: "62701",
      anniversary_month: 6,
      anniversary_day: 12,
    });
    const [entry] = build([{ ...henry, phone_mobile: "+12175550143" }, harriet], [household]).entries;
    expect(entry).toMatchObject({ homePhone: "(217) 555-0142", address: "12 Elm St, Springfield, IL 62701", anniversary: "June 12" });
    expect(entry.people[0].phone).toBe("(217) 555-0143");
  });

  it("leaves out a household phone that is one person's mobile", () => {
    const household = mockinghams({ phone_home: "+12175550143", phone_profile_id: "p2" });
    expect(build([henry], [household]).entries[0].homePhone).toBeNull();
  });

  it("falls back to the first listed person's address when the household has none", () => {
    const [entry] = build([{ ...henry, address_line1: "4 Oak Ave", city: "Peoria" }, harriet], [mockinghams()]).entries;
    expect(entry.address).toBe("4 Oak Ave, Peoria");
  });
});

describe("dates", () => {
  it("writes month and day, and nothing for a missing part", () => {
    expect(monthAndDay(12, 5)).toBe("December 5");
    expect(monthAndDay(null, 5)).toBeNull();
    expect(monthAndDay(13, 5)).toBeNull();
  });

  it("writes the printed date as month, day and year", () => {
    expect(printedDate({ year: 2026, month: 12, day: 26 })).toBe("December 26, 2026");
  });
});
