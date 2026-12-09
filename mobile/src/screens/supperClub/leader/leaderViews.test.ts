import type { GroupMembership, Viewer } from "@/data/types";
import { DEMO_GROUPS } from "@/demo/seedPeople";
import { DEMO_SUPPER, seedDemoSupper } from "@/demo/supperClub";
import { createDemoSupperLeader } from "@/demo/supperLeader";
import { NEW_ROTATION } from "@/shared/rotationValues";

import { formSetup, rotationColumns, rotationErrors } from "./rotationForm";
import { removePartyCopy, rotationPage } from "./rotationPage";
import { parseMoveChoice } from "@/shared/supperShuffle";

import { moveChoices, tablesSetup, waitingList } from "./tablesView";

const viewer = { userId: "a0000000-0000-0000-0000-000000000116", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const groupA = { groupId: DEMO_GROUPS[0].id, isLeader: true, permissions: [] } as unknown as GroupMembership;
const groupB = { groupId: DEMO_GROUPS[1].id, isLeader: true, permissions: [] } as unknown as GroupMembership;

const leader = () => createDemoSupperLeader(seedDemoSupper());

async function published() {
  const read = await leader().supperRotation(viewer, groupA, DEMO_SUPPER.rotationA);
  return rotationPage({ ...read, rotation: read.rotation!, data: read.data! }, viewer.timeZone, new Date());
}

describe("the demo's dates", () => {
  it("keeps a re-proposed date's id and drops answers naming a date no longer listed", async () => {
    const store = seedDemoSupper();
    const backend = createDemoSupperLeader(store);
    const [kept, dropped] = store.dates.filter((d) => d.rotation_id === DEMO_SUPPER.rotationB);
    store.unavailable.push({ party_id: "p1", rotation_date_id: dropped.id }, { party_id: "p1", rotation_date_id: kept.id });
    // The seed's dates follow the clock, so a fixed replacement would one day match one of them.
    const replacement = new Date(Math.max(Date.parse(kept.starts_at), Date.parse(dropped.starts_at)) + 86_400_000).toISOString();
    await backend.supperDatesPropose(DEMO_SUPPER.rotationB, [kept.starts_at, replacement]);
    const dates = store.dates.filter((d) => d.rotation_id === DEMO_SUPPER.rotationB);
    expect(dates.map((d) => d.id)).toContain(kept.id);
    expect(dates.map((d) => d.id)).not.toContain(dropped.id);
    expect(dates).toHaveLength(2);
    expect(store.unavailable.map((u) => u.rotation_date_id)).toEqual([kept.id]);
  });
});

describe("the rotation page", () => {
  it("offers a published rotation's tools in the web's words", async () => {
    const page = await published();
    expect(page.subtitle).toBe("Tables published · Same table, hosts take turns");
    expect(page.actions).toEqual({ openSignUps: false, tables: "View tables", edit: true, end: true, startNext: false, delete: false });
    expect(page.moveDescription).toBe(
      "Each table's supper on this date moves too, unless its host already moved it. The people at those tables get an email.",
    );
    expect(page.deleteDescription).toBe(
      "Each table's supper on this date is deleted too. The people at those tables get an email saying it's off.",
    );
    // Proposing dates again would replace the published suppers' dates.
    expect(page.proposed).toEqual([]);
    expect(page.about.map((a) => a.label)).toEqual(["Runs", "How often", "Table size", "Sign-ups close"]);
  });

  it("names who is waiting for a table and where there is room", async () => {
    const page = await published();
    expect(page.attention?.waiting).toBe("Ethan Placeholder");
    expect(page.attention?.room).toMatch(/^(Room at Table 1 \(\d seats?\)\.|No table has a free seat\.)$/);
  });

  it("counts the sign-ups and lets a leader remove a party", async () => {
    const page = await published();
    expect(page.signUps.counts).toEqual([
      { label: "Parties", value: 4 },
      { label: "Hosts", value: 3 },
      { label: "People", value: 7 },
      { label: "Seats", value: 22 },
    ]);
    const waiting = page.signUps.rows.find((r) => r.names === "Ethan Placeholder");
    expect(waiting).toMatchObject({ detail: "1 person · Waiting for a table", removable: true });
    expect(removePartyCopy("Ethan Placeholder", true).description).toBe(
      "Ethan Placeholder: their seats at suppers still to come are freed. Suppers that have happened keep them.",
    );
  });

  it("offers sign-ups' tools while they are open", async () => {
    const read = await leader().supperRotation(viewer, groupB, DEMO_SUPPER.rotationB);
    const page = rotationPage({ ...read, rotation: read.rotation!, data: read.data! }, viewer.timeZone, new Date());
    expect(page.actions.tables).toBe("Make tables");
    expect(page.moveDescription).toBe("Choose the new date and time.");
    expect(page.deleteDescription).toBe("It comes off the rotation's dates.");
    expect(page.proposed.length).toBeGreaterThan(0);
    expect(page.signUps.rows).toEqual([]);
  });
});

describe("the tables", () => {
  it("starts from the published tables and puts the waiting party on the waiting list", async () => {
    const backend = leader();
    const read = await backend.supperTables(viewer, groupA, DEMO_SUPPER.rotationA);
    const setup = tablesSetup({ ...read, rotation: read.rotation!, data: read.data! }, viewer.timeZone, new Date());
    expect(setup.published).toBe(true);
    expect(setup.initialDraft?.tables).toHaveLength(1);
    const waiting = waitingList(
      setup.initialDraft,
      setup.published,
      setup.format,
      setup.dates.map((d) => d.value),
      new Set(setup.futureDateIds),
      setup.parties,
    );
    expect(waiting.map((w) => setup.names[w.party.id])).toEqual(["Ethan Placeholder"]);
    expect(setup.publishedSuppers[0].line).toMatch(/^Table 1 · .+ · 2 hours$/);
    expect(setup.publishedSuppers[0].changeable).toBe(false);
    expect(setup.publishedSuppers[1].changeable).toBe(true);
  });

  it("offers each move and swap in the web's words", () => {
    const tables = [
      { key: "a", tableId: null, rotationDateId: null, partyIds: ["p1"], hosts: [] },
      { key: "b", tableId: null, rotationDateId: null, partyIds: ["p2", "p3"], hosts: [] },
    ];
    expect(moveChoices(tables, tables[0], { p2: "Ava", p3: "Noah" })).toEqual([
      { value: "move:b", label: "Move to Table 2" },
      { value: "swap:b:p2", label: "Swap with Ava (Table 2)" },
      { value: "swap:b:p3", label: "Swap with Noah (Table 2)" },
    ]);
  });

  it("keeps the colon in a new-tables key when reading a move or swap back", () => {
    const tables = [
      { key: "d1:1", tableId: null, rotationDateId: "d1", partyIds: ["p1"], hosts: [] },
      { key: "d1:2", tableId: null, rotationDateId: "d1", partyIds: ["p2"], hosts: [] },
    ];
    const [move, swap] = moveChoices(tables, tables[0], { p2: "Ava" }).map((o) => parseMoveChoice(o.value));
    expect(move).toEqual({ kind: "move", key: "d1:2", other: "" });
    expect(swap).toEqual({ kind: "swap", key: "d1:2", other: "p2" });
  });

  it("publishes the saved draft, seating the waiting party, and refuses one that is not the draft saved", async () => {
    const backend = leader();
    const read = await backend.supperTables(viewer, groupA, DEMO_SUPPER.rotationA);
    const setup = tablesSetup({ ...read, rotation: read.rotation!, data: read.data! }, viewer.timeZone, new Date());
    const ethan = setup.parties.find((p) => setup.names[p.id] === "Ethan Placeholder")!;
    const draft = setup.initialDraft!;
    const seated = { ...draft, tables: draft.tables.map((t) => ({ ...t, partyIds: [...t.partyIds, ethan.id] })) };
    await backend.supperDraftSave(viewer, DEMO_SUPPER.rotationA, groupA.groupId, seated);
    await expect(backend.supperPublish(DEMO_SUPPER.rotationA, draft)).resolves.toEqual({
      ok: false,
      message: "The tables changed since you confirmed them. Check them and publish again.",
      reload: true,
    });
    await expect(backend.supperPublish(DEMO_SUPPER.rotationA, seated)).resolves.toEqual({
      ok: true,
      notice: { kind: "success", text: "Tables published." },
    });
    const after = await backend.supperRotation(viewer, groupA, DEMO_SUPPER.rotationA);
    expect(after.data?.parties.find((p) => p.id === ethan.id)?.status).toBe("signed_up");
  });
});

describe("the tables editor's key", () => {
  it("changes when a date or party does, so a held draft is fitted again", async () => {
    const read = await leader().supperTables(viewer, groupA, DEMO_SUPPER.rotationA);
    const data = read.data!;
    const keyFor = (over: Partial<typeof data>) =>
      tablesSetup({ ...read, rotation: read.rotation!, data: { ...data, ...over } }, viewer.timeZone, new Date()).key;
    expect(keyFor({ parties: [...data.parties].reverse() })).toBe(keyFor({}));
    expect(keyFor({ dates: [...data.dates, { ...data.dates[0], id: "added" }] })).not.toBe(keyFor({}));
    expect(keyFor({ parties: data.parties.slice(1) })).not.toBe(keyFor({}));
  });

  it("changes when someone else publishes another host on the same tables", async () => {
    const read = await leader().supperTables(viewer, groupA, DEMO_SUPPER.rotationA);
    const data = read.data!;
    const keyFor = (suppers: typeof data.suppers) =>
      tablesSetup({ ...read, draft: null, rotation: read.rotation!, data: { ...data, suppers } }, viewer.timeZone, new Date()).key;
    const rehosted = data.suppers.map((d, i) => (i === 0 ? { ...d, host_party_id: null } : d));
    expect(keyFor(rehosted)).not.toBe(keyFor(data.suppers));
  });
});

describe("the rotation form", () => {
  it("checks a new rotation in the web's words", () => {
    expect(rotationErrors({ ...NEW_ROTATION, sizeMin: "9" }, false)).toEqual({
      title: "Enter a title.",
      closesOn: "Choose when sign-ups close.",
      startsOn: "Choose a start date.",
      sizeMax: "Enter 2 to 20, no fewer than the smallest.",
    });
  });

  it("checks only the title and close date once tables are published", () => {
    expect(rotationErrors({ ...NEW_ROTATION, title: "Spring", closesOn: "2027-01-01" }, true)).toEqual({});
  });

  it("writes the web's columns", () => {
    const values = { ...NEW_ROTATION, title: " Spring 2027 ", startsOn: "2027-03-01", closesOn: "2027-02-20" };
    expect(rotationColumns(values)).toMatchObject({
      title: "Spring 2027",
      ends_on: "2027-06-30",
      length_months: 4,
      repeat_weeks: 4,
      repeat_week_of_month: null,
      allow_back_to_back_hosting: false,
    });
  });

  it("starts the next rotation from an ended one, and keeps a published one's dates", async () => {
    const ended = { ...(await leader().supperRotation(viewer, groupA, DEMO_SUPPER.rotationA)).rotation!, status: "ended" as const };
    const next = formSetup({ rotation: ended, takenTitles: [] }, { fromId: ended.id })!;
    expect(next.previous?.id).toBe(ended.id);
    expect(next.subtitle).toBe(`Starts from ${ended.title}: the same format and settings. Its parties are asked to sign up again.`);
    expect(formSetup({ rotation: ended, takenTitles: [] }, { rotationId: ended.id })).toBeNull();
    const edit = formSetup({ rotation: { ...ended, status: "published" }, takenTitles: [] }, { rotationId: ended.id })!;
    expect(edit.locked).toBe(true);
    expect(formSetup({ rotation: null, takenTitles: [] }, {})?.subtitle).toBe(
      "Set the dates, format and table size. The title and supper dates are filled in from them.",
    );
  });
});
