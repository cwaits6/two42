import { failed, pagingClient, ok } from "./recordingClient";
import { fetchHiddenPeople, fillPeople, fillPerson, hiddenById, hiddenDirectoryRow, inGroup } from "./hiddenPeople";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";

const ruth = hiddenPerson("h1", "Ruth", "Fixtureton");
const rita = hiddenPerson("h2", "Rita", "Quill", { group_ids: ["g2"] });

describe("reading the hidden people", () => {
  it("reads past the row limit", async () => {
    const many = Array.from({ length: 1201 }, (_, i) => hiddenPerson(`h${i}`, "Ruth", "Fixtureton"));
    const { data, error } = await fetchHiddenPeople(pagingClient(() => ok([]), many).client);
    expect(error).toBeNull();
    expect(data).toHaveLength(1201);
  });

  it("hands back a failure for the caller to log", async () => {
    const { data, error } = await fetchHiddenPeople(pagingClient(() => ok([]), failed()).client);
    expect(data).toBeNull();
    expect(error).toBeTruthy();
  });
});

describe("filling in names", () => {
  const hidden = hiddenById([ruth, rita]);
  const listed = { id: "p1", first_name: "Ava", last_name: "Sampleton", preferred_name: null, suffix: null };

  it("keeps a row the viewer could read, and fills in one they couldn't", () => {
    expect(fillPerson<{ id: string }>(listed, "h1", hidden)).toBe(listed);
    expect(fillPerson<{ id: string }>(null, "h1", hidden)).toMatchObject({ id: "h1", first_name: "Ruth", title: null, family_id: null });
    expect(fillPerson<{ id: string }>(null, "gone", hidden)).toBeNull();
    expect(fillPerson<{ id: string }>(null, null, hidden)).toBeNull();
  });

  it("adds each hidden person asked for once", () => {
    const rows = fillPeople<{ id: string; first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null }>(
      [listed],
      ["p1", "h1", "h1", "gone"],
      hidden,
    );
    expect(rows.map((r) => r.id)).toEqual(["p1", "h1"]);
  });

  it("picks the ones in a group", () => {
    expect(inGroup([ruth, rita], "g1")).toEqual([ruth]);
    expect(inGroup(null, "g1")).toEqual([]);
  });
});

it("gives a hidden directory row nothing but the name, the photo and whether they have an account", () => {
  // A row with more than the function returns stands for a careless caller.
  const row = hiddenDirectoryRow({ ...ruth, ...{ email: "ruth@example.test", bio: "Hi", phone_mobile: "1" } });
  const filled = Object.entries(row).filter(([, value]) => value !== null);
  expect(Object.fromEntries(filled)).toEqual({
    id: "h1",
    first_name: "Ruth",
    last_name: "Fixtureton",
    avatar_url: "stored/h1.jpg",
    has_login: true,
    hidden: true,
    relationship: "primary",
    groups: [],
  });
});
