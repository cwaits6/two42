import { aboutCandidates, ENTRY_REMOVED, groupAbout, NOT_A_MEMBER, saveAbout } from "./about";
import { ReadError } from "./backend";
import type { HiddenPerson } from "./hiddenPeople";
import { failed, has, ok, recordingClient, type Result, type Statement } from "./recordingClient";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Zoe",
  preferredName: null,
  lastName: "Dummyfield",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};

const SAVE_FAILED = "Couldn't save the About page. Try again.";

const person = (id: string, first: string, last: string) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  title: null,
  suffix: null,
  avatar_url: null,
});

describe("groupAbout", () => {
  const read = (byTable: Record<string, Result>) =>
    recordingClient((statement) => byTable[statement.table] ?? ok(null));

  it("names a hidden person on the Leadership list without their title, whoever is looking", async () => {
    const rows = [
      { profile_id: "h1", title: "Leader", bio: "Hosts.", profiles: null },
      { profile_id: "h2", title: null, bio: null, profiles: { ...person("h2", "Rita", "Quill"), title: "Dr." } },
      { profile_id: "p1", title: null, bio: null, profiles: { ...person("p1", "Ava", "Sampleton"), title: "Dr." } },
    ];
    const { client } = recordingClient((s) => (s.table === "class_teachers" ? ok(rows) : ok(null)), [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
      hiddenPerson("h2", "Rita", "Quill"),
    ]);
    const { leaders } = await groupAbout(client, viewer, "g1");
    expect(leaders[0]).toMatchObject({ title: "Leader", bio: "Hosts.", person: { first_name: "Ruth", avatar_url: "stored/h1.jpg" } });
    expect(leaders.map((l) => l.person?.title)).toEqual([null, null, "Dr."]);
  });

  it("reads the summary, the meeting line and the Leadership list in page order, each inside the member's church", async () => {
    const { client, statements } = read({
      about_page: ok({ body: "[]" }),
      groups: ok({ description: "Meets Thursday evenings." }),
      class_teachers: ok([{ profile_id: "p1", title: "Leader", bio: null, profiles: person("p1", "Ava", "Sampleton") }]),
    });
    await expect(groupAbout(client, viewer, "g1")).resolves.toEqual({
      summary: "[]",
      meeting: "Meets Thursday evenings.",
      leaders: [{ profile_id: "p1", title: "Leader", bio: "", person: person("p1", "Ava", "Sampleton") }],
    });
    expect(statements).toHaveLength(3);
    for (const statement of statements) expect(has(statement, "eq", "org_id", "o1")).toBe(true);
    const leaders = statements.find((s) => s.table === "class_teachers")!;
    expect(leaders.columns).toBe(
      "profile_id, title, bio, profiles(id, first_name, last_name, preferred_name, title, suffix, avatar_url)",
    );
    expect(leaders.filters.slice(-2)).toEqual([["order", "sort_order"], ["order", "created_at"]]);
  });

  it("reads a group with nothing saved as an unwritten page", async () => {
    const { client } = read({ class_teachers: ok([]) });
    await expect(groupAbout(client, viewer, "g1")).resolves.toEqual({ summary: null, meeting: null, leaders: [] });
  });

  it("fails without the summary or the list, and shows the page without the meeting line", async () => {
    await expect(groupAbout(read({ about_page: failed() }).client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    await expect(groupAbout(read({ class_teachers: failed() }).client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    await expect(groupAbout(read({ groups: failed() }).client, viewer, "g1")).resolves.toMatchObject({ meeting: null, unreadParts: ["meeting"] });
  });
});

describe("aboutCandidates", () => {
  it("lists the group's approved members by last name, without their role", async () => {
    const { client, statements } = recordingClient(() =>
      ok([
        { profiles: { ...person("p2", "Noah", "Sampleton"), role: "member" } },
        { profiles: { ...person("p3", "Mia", "Fakeworth"), role: "admin" } },
        { profiles: { ...person("p1", "Ava", "Sampleton"), role: "content_editor" } },
      ]),
    );
    const people = await aboutCandidates(client, viewer, "g1");
    expect(people.map((p) => p.id)).toEqual(["p3", "p1", "p2"]);
    expect(people[0]).toEqual(person("p3", "Mia", "Fakeworth"));
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "eq", "group_id", "g1")).toBe(true);
    expect(has(statements[0], "in", "profiles.role", ["member", "admin", "content_editor"])).toBe(true);
  });

  it("offers the group's hidden people too, and not those of another group", async () => {
    const { client } = recordingClient(() => ok([{ profiles: { ...person("p1", "Ava", "Sampleton"), role: "member" } }]), [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
      hiddenPerson("h2", "Rita", "Quill", { group_ids: ["g2"] }),
    ]);
    expect((await aboutCandidates(client, viewer, "g1")).map((p) => p.id)).toEqual(["h1", "p1"]);
  });

  it("fails when the members can't be read", async () => {
    await expect(aboutCandidates(recordingClient(() => failed()).client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("saveAbout", () => {
  /** A group whose Leadership list holds `listed`, with `members` its approved members; `over` answers first. */
  function group(
    listed: string[],
    members: string[],
    over: (statement: Statement) => Result | undefined = () => undefined,
    hidden: HiddenPerson[] = [],
  ) {
    return recordingClient((statement) => {
      const special = over(statement);
      if (special) return special;
      if (statement.table === "class_teachers" && statement.op === "select") {
        return ok(listed.map((profile_id) => ({ profile_id })));
      }
      if (statement.table === "group_members") {
        const asked = (statement.filters.find((f) => f[0] === "in" && f[1] === "profile_id")?.[2] ?? []) as string[];
        return ok(asked.filter((id) => members.includes(id)).map((profile_id) => ({ profile_id })));
      }
      if (statement.op === "delete") {
        const asked = (statement.filters.find((f) => f[0] === "in" && f[1] === "profile_id")?.[2] ?? []) as string[];
        return ok(asked.filter((id) => listed.includes(id)).map((profile_id) => ({ profile_id })));
      }
      if (statement.table === "about_page") return ok([{ group_id: "g1" }]);
      if (statement.op === "update") return ok([{ id: "row" }]);
      return ok(null);
    }, hidden);
  }
  const writes = (statements: Statement[]) => statements.filter((s) => s.op !== "select");
  const scoped = (statement: Statement) => has(statement, "eq", "org_id", "o1") && has(statement, "eq", "group_id", "g1");

  it("writes only the summary when only the summary changed", async () => {
    const { client, statements } = group(["p1"], ["p1"]);
    await expect(saveAbout(client, viewer, "g1", { summary: "[]" })).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ table: "about_page", op: "upsert", columns: "group_id" });
    expect(statements[0].values).toMatchObject({ org_id: "o1", group_id: "g1", body: "[]", updated_by: "u1" });
  });

  it("removes, then updates, then inserts last, each inside the member's church and group", async () => {
    const { client, statements } = group(["p1", "p2", "p3"], ["p1", "p2", "p3", "p4"]);
    const saved = await saveAbout(client, viewer, "g1", {
      leaders: {
        removed: ["p3"],
        edited: [{ profile_id: "p1", title: "Host" }],
        added: [{ profile_id: "p4", title: "Coordinator", bio: "" }],
        order: ["p2", "p4", "p1"],
      },
    });
    expect(saved).toEqual({ ok: true });
    const done = writes(statements);
    expect(done.map((s) => s.op)).toEqual(["delete", "update", "update", "update", "insert"]);
    expect(has(done[0], "in", "profile_id", ["p3"])).toBe(true);
    expect(done.slice(1, 4).map((s) => [s.values, s.filters.find((f) => f[1] === "profile_id")?.[2]])).toEqual([
      [{ title: "Host" }, "p1"],
      [{ sort_order: 0 }, "p2"],
      [{ sort_order: 2 }, "p1"],
    ]);
    for (const statement of done.slice(0, 4)) expect(scoped(statement)).toBe(true);
    for (const update of done.slice(1, 4)) expect(update.columns).toBe("id");
    expect(done[4].values).toEqual([
      { org_id: "o1", group_id: "g1", profile_id: "p4", title: "Coordinator", bio: "", sort_order: 1 },
    ]);
  });

  it("refuses an edit of someone another leader removed, before writing anything", async () => {
    const { client, statements } = group(["p1"], ["p1", "p2"]);
    const saved = await saveAbout(client, viewer, "g1", {
      summary: "[]",
      leaders: { removed: [], edited: [{ profile_id: "p2", bio: "New" }], added: [] },
    });
    expect(saved).toEqual({ ok: false, message: ENTRY_REMOVED });
    expect(writes(statements)).toEqual([]);
  });

  it("refuses to list someone who is not an approved member of the group, before writing anything", async () => {
    const { client, statements } = group(["p1"], ["p1"]);
    const saved = await saveAbout(client, viewer, "g1", {
      summary: "[]",
      leaders: { removed: ["p1"], edited: [], added: [{ profile_id: "p9", title: "", bio: "" }], order: ["p9"] },
    });
    expect(saved).toEqual({ ok: false, message: NOT_A_MEMBER });
    expect(writes(statements)).toEqual([]);
    const check = statements.find((s) => s.table === "group_members")!;
    expect(scoped(check)).toBe(true);
    expect(has(check, "in", "profiles.role", ["member", "admin", "content_editor"])).toBe(true);
  });

  it("lists a hidden member of the group, and refuses one of another group", async () => {
    const add = (groupIds: string[]) =>
      saveAbout(group([], [], undefined, [hiddenPerson("h1", "Ruth", "Fixtureton", { group_ids: groupIds })]).client, viewer, "g1", {
        leaders: { removed: [], edited: [], added: [{ profile_id: "h1", title: "Host", bio: "" }], order: ["h1"] },
      });
    await expect(add(["g1"])).resolves.toEqual({ ok: true });
    await expect(add(["g2"])).resolves.toEqual({ ok: false, message: NOT_A_MEMBER });
  });

  it("keeps the saved fields of someone already listed whom this addition left blank, and inserts no second row", async () => {
    // Listed already, by another leader or by a Save whose answer was lost; no longer needs to be a member.
    const { client, statements } = group(["p1", "p4"], ["p1"]);
    const saved = await saveAbout(client, viewer, "g1", {
      leaders: { removed: [], edited: [], added: [{ profile_id: "p4", title: "Host", bio: "" }], order: ["p1", "p4"] },
    });
    expect(saved).toEqual({ ok: true });
    const done = writes(statements);
    expect(done.map((s) => s.op)).toEqual(["update", "update", "update"]);
    expect(done[0].values).toEqual({ title: "Host" });
    expect(statements.some((s) => s.table === "group_members")).toBe(false);
  });

  it("skips the order of an entry another leader has since removed", async () => {
    const { client, statements } = group(["p1"], ["p1"]);
    await saveAbout(client, viewer, "g1", { leaders: { removed: [], edited: [], added: [], order: ["p2", "p1"] } });
    expect(writes(statements).map((s) => s.values)).toEqual([{ sort_order: 1 }]);
  });

  /** A Leadership list that reads as `first` at the start of the save and as `then` afterwards. */
  const changingList = (first: string[], then: string[]) => {
    let reads = 0;
    return (s: Statement) =>
      s.table === "class_teachers" && s.op === "select"
        ? ok((++reads === 1 ? first : then).map((profile_id) => ({ profile_id })))
        : undefined;
  };

  it("skips the order of an entry another leader removed during the save", async () => {
    const list = changingList(["p1", "p2"], ["p1"]);
    const { client, statements } = group(["p1", "p2"], ["p1", "p2"], (s) =>
      list(s) ?? (s.op === "update" && has(s, "eq", "profile_id", "p2") ? ok([]) : undefined),
    );
    const saved = await saveAbout(client, viewer, "g1", {
      leaders: { removed: [], edited: [], added: [], order: ["p2", "p1"] },
    });
    expect(saved).toEqual({ ok: true });
    expect(writes(statements)).toHaveLength(2);
  });

  it("fails when an order update matches no row and the entry is still listed", async () => {
    const { client } = group(["p1", "p2"], ["p1", "p2"], (s) =>
      s.op === "update" && has(s, "eq", "profile_id", "p2") ? ok([]) : undefined,
    );
    const saved = await saveAbout(client, viewer, "g1", {
      leaders: { removed: [], edited: [], added: [], order: ["p2", "p1"] },
    });
    expect(saved).toEqual({ ok: false, message: SAVE_FAILED });
  });

  it("accepts a removal that finds the entry already gone", async () => {
    const list = changingList(["p1", "p2"], ["p1"]);
    const { client } = group(["p1", "p2"], ["p1", "p2"], (s) => list(s) ?? (s.op === "delete" ? ok([]) : undefined));
    const saved = await saveAbout(client, viewer, "g1", { leaders: { removed: ["p2"], edited: [], added: [] } });
    expect(saved).toEqual({ ok: true });
  });

  it("fails when a removal matches no row and the entry is still listed", async () => {
    const { client, statements } = group(["p1", "p2"], ["p1", "p2", "p3"], (s) => (s.op === "delete" ? ok([]) : undefined));
    const saved = await saveAbout(client, viewer, "g1", {
      leaders: { removed: ["p2"], edited: [], added: [{ profile_id: "p3", title: "", bio: "" }], order: ["p1", "p3"] },
    });
    expect(saved).toEqual({ ok: false, message: SAVE_FAILED });
    expect(statements.some((s) => s.op === "insert")).toBe(false);
  });

  it("fails when an edit matches no row, even for an entry removed during the save", async () => {
    const list = changingList(["p1"], []);
    const { client } = group(["p1"], ["p1"], (s) => list(s) ?? (s.op === "update" ? ok([]) : undefined));
    const saved = await saveAbout(client, viewer, "g1", {
      leaders: { removed: [], edited: [{ profile_id: "p1", title: "Host" }], added: [], order: ["p1"] },
    });
    expect(saved).toEqual({ ok: false, message: SAVE_FAILED });
  });

  it.each<[string, (statement: Statement) => Result | undefined]>([
    ["an update that matches no row", (s) => (s.op === "update" ? ok([]) : undefined)],
    ["an update that errors", (s) => (s.op === "update" ? failed() : undefined)],
    ["a summary write that matches no row", (s) => (s.table === "about_page" ? ok([]) : undefined)],
    ["a summary write that errors", (s) => (s.table === "about_page" ? failed("42501") : undefined)],
    ["a removal that errors", (s) => (s.op === "delete" ? failed() : undefined)],
    ["an insert that errors", (s) => (s.op === "insert" ? failed("23503") : undefined)],
    ["a Leadership read that errors", (s) => (s.table === "class_teachers" && s.op === "select" ? failed() : undefined)],
    ["a membership check that errors", (s) => (s.table === "group_members" ? failed() : undefined)],
  ])("reports %s as a failed save", async (_what, over) => {
    const { client } = group(["p1", "p2"], ["p1", "p2", "p3"], over);
    const saved = await saveAbout(client, viewer, "g1", {
      summary: "[]",
      leaders: {
        removed: ["p2"],
        edited: [{ profile_id: "p1", title: "Host" }],
        added: [{ profile_id: "p3", title: "", bio: "" }],
        order: ["p1", "p3"],
      },
    });
    expect(saved).toEqual({ ok: false, message: SAVE_FAILED });
  });

  it("does not insert after an update was refused", async () => {
    const { client, statements } = group(["p1"], ["p1", "p3"], (s) => (s.op === "update" ? ok([]) : undefined));
    await saveAbout(client, viewer, "g1", {
      leaders: { removed: [], edited: [{ profile_id: "p1", title: "Host" }], added: [{ profile_id: "p3", title: "", bio: "" }], order: ["p1", "p3"] },
    });
    expect(statements.some((s) => s.op === "insert")).toBe(false);
  });

  it("tells a request that never got an answer from one that was refused", async () => {
    const { client } = group([], [], () => {
      throw new TypeError("Network request failed");
    });
    await expect(saveAbout(client, viewer, "g1", { summary: "[]" })).resolves.toEqual({
      ok: false,
      message: "Couldn't save the About page. Check your connection and try again.",
    });
  });
});
