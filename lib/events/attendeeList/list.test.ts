import { describe, expect, it } from "vitest";
import { saidEntries } from "@/lib/events/answerDetails";
import type { CountsRow } from "@/lib/events/headCounts";
import type { EventQuestion } from "@/lib/events/questions";
import { parseCsv } from "@/lib/members/csv";
import { householdSignUp, hostRead, item, itemList, listed, ownSignUp, person, type GroupRead } from "./fixtures";
import { attendeeCsv, attendeeFileName, attendeeRows } from "./list";
import { paperList } from "./paper";

const NO_DETAILS = { notes: [], shortAnswers: [], choices: [], foodNeeds: [], totals: [], others: [] };
const ASKS_COUNTS = { ask_head_counts: true, allow_others: true, others_limit: 9, ask_childcare: true };
const set = (of: Partial<CountsRow>): CountsRow => ({
  family_id: null, profile_id: null, others_adults: 0, others_kids: 0, childcare_kids: 0, waiting_order: null, ...of,
});
const short: EventQuestion = { id: "q1", kind: "short_answer", prompt: "Where from?", is_required: false, choices: [] };
const choice: EventQuestion = {
  id: "q2", kind: "choice", prompt: "Which meal?", is_required: false,
  choices: [{ id: "c1", label: "Chicken" }, { id: "c2", label: "Vegetarian" }],
};

const rowsOf = (read: GroupRead, households?: Record<string, string>, relationships?: Record<string, string>) => {
  const { listing, labels } = listed(read, households, relationships);
  return attendeeRows(read, listing, labels);
};
/** The value of `column` for each name. */
const column = (rows: string[][], heading: string) => {
  const at = rows[0].indexOf(heading);
  expect(at).toBeGreaterThanOrEqual(0);
  return Object.fromEntries(rows.slice(1).map((row) => [row[0] || row[1], row[at]]));
};

const robert = person("robert", "Robert", "Smith", "f1");
const margaret = person("margaret", "Margaret", "Smith", "f1");
const ann = person("ann", "Ann", "Smith", "f2");
const bo = person("bo", "Bo", "Adams");
const zed = person("zed", "Zed", "Zimmer");

describe("attendeeRows", () => {
  it("has four columns when the event asks for nothing and has no items", () => {
    const rows = rowsOf(hostRead({ group: [bo], answers: { bo: "yes" } }));
    expect(rows).toEqual([["Name", "Household", "Answer", "Note to the hosts"], ["Bo Adams", "", "Going", ""]]);
  });

  it("lists the answers in the page's order, a household together where its first person comes in every one", () => {
    const people = [person("a", "A", "Alpha", "h"), person("b", "B", "Beta"), person("c", "C", "Carr", "h")];
    const each = (prefix: string) => people.map((p) => ({ ...p, id: prefix + p.id, first_name: prefix + p.first_name }));
    const group = ["y", "m", "n", "r", "w"].flatMap(each);
    const answers = Object.fromEntries([
      ...each("y").map((p) => [p.id, "yes" as const]),
      ...each("m").map((p) => [p.id, "maybe" as const]),
      ...each("n").map((p) => [p.id, "no" as const]),
      ["wb", 1], ["wa", 4], ["wc", 4],
    ]);
    const rows = rowsOf(hostRead({ group, answers }), { h: "The Household" });
    expect(rows.slice(1).map((r) => [r[0].split(" ")[0], r[2]])).toEqual([
      ["yA", "Going"], ["yC", "Going"], ["yB", "Going"],
      ["mA", "Maybe"], ["mC", "Maybe"], ["mB", "Maybe"],
      ["nA", "Can't go"], ["nC", "Can't go"], ["nB", "Can't go"],
      ["rA", "No reply yet"], ["rC", "No reply yet"], ["rB", "No reply yet"],
      ["wB", "Waiting list"], ["wA", "Waiting list"], ["wC", "Waiting list"],
    ]);
  });

  it("puts a household's numbers on one row, so the totals are right", () => {
    const read = hostRead({
      group: [robert, margaret, bo, zed],
      answers: { robert: "yes", margaret: "yes", bo: "yes", zed: 2 },
      settings: ASKS_COUNTS,
      counts: [
        set({ family_id: "f1", others_adults: 1, others_kids: 2, childcare_kids: 2 }),
        set({ profile_id: "bo", others_adults: 3 }),
        set({ profile_id: "zed", others_kids: 1, waiting_order: 2 }),
        set({ profile_id: "nobody-to-name", others_adults: 5 }),
      ],
    });
    const rows = rowsOf(read, { f1: "Smith Family" });
    expect(column(rows, "Other adults coming")).toEqual({ "Bo Adams": "3", "Margaret Smith": "1", "Robert Smith": "", "Zed Zimmer": "" });
    expect(column(rows, "Other kids coming")).toEqual({ "Bo Adams": "", "Margaret Smith": "2", "Robert Smith": "", "Zed Zimmer": "1" });
    expect(column(rows, "Kids needing childcare")).toMatchObject({ "Margaret Smith": "2", "Robert Smith": "" });
  });

  it("gives a Going household its Going numbers when the same household waits with others", () => {
    const read = hostRead({
      group: [robert, margaret], answers: { robert: "yes", margaret: 3 }, settings: ASKS_COUNTS,
      counts: [set({ family_id: "f1", others_kids: 4, waiting_order: 3 }), set({ family_id: "f1", others_kids: 1 })],
    });
    expect(column(rowsOf(read, { f1: "Smith Family" }), "Other kids coming")).toEqual({ "Robert Smith": "1", "Margaret Smith": "4" });
  });

  it("has a column only for the counts the event asks", () => {
    const headings = (settings: Partial<typeof ASKS_COUNTS>) =>
      rowsOf(hostRead({ group: [bo], settings: { ...ASKS_COUNTS, ...settings } }))[0];
    expect(headings({ allow_others: false })).toEqual(["Name", "Household", "Answer", "Kids needing childcare", "Note to the hosts"]);
    expect(headings({ ask_childcare: false })).toEqual(["Name", "Household", "Answer", "Other adults coming", "Other kids coming", "Note to the hosts"]);
    expect(headings({ ask_head_counts: false })).toHaveLength(4);
  });

  it("gives food needs only to someone Going", () => {
    const read = hostRead({
      group: [bo, zed], answers: { bo: "yes", zed: "maybe" }, asks: { questions: [], foodNeeds: true },
      details: { ...NO_DETAILS, foodNeeds: [{ profile_id: "bo", food_needs: "No nuts" }, { profile_id: "zed", food_needs: "Vegan" }] },
    });
    expect(column(rowsOf(read), "Food needs")).toEqual({ "Bo Adams": "No nuts", "Zed Zimmer": "" });
  });

  it("says No answer to a choice for each Going person, and once per household to a short answer nobody gave", () => {
    const read = hostRead({
      group: [robert, margaret, ann, bo, zed],
      answers: { robert: "yes", margaret: "yes", ann: "yes", bo: "maybe", zed: "no" },
      asks: { questions: [short, choice], foodNeeds: false },
      details: {
        ...NO_DETAILS,
        shortAnswers: [{ profile_id: "ann", question_id: "q1", answer: "Ohio" }],
        choices: [{ profile_id: "margaret", question_id: "q2", choice_id: "c2" }],
      },
    });
    const rows = rowsOf(read);
    expect(column(rows, "Where from?")).toEqual({
      "Margaret Smith": "No answer", "Robert Smith": "", "Ann Smith": "Ohio", "Bo Adams": "", "Zed Zimmer": "",
    });
    expect(column(rows, "Which meal?")).toEqual({
      "Robert Smith": "No answer", "Margaret Smith": "Vegetarian", "Ann Smith": "No answer", "Bo Adams": "", "Zed Zimmer": "",
    });
  });

  it("doesn't say No answer when someone of the household wrote one under another answer", () => {
    const read = hostRead({
      group: [robert, margaret], answers: { robert: "yes" }, asks: { questions: [short], foodNeeds: false },
      details: { ...NO_DETAILS, shortAnswers: [{ profile_id: "margaret", question_id: "q1", answer: "Ohio" }] },
    });
    expect(column(rowsOf(read), "Where from?")).toEqual({ "Robert Smith": "", "Margaret Smith": "Ohio" });
  });

  it("says of each person what the page's Notes and answers says", () => {
    const people = Array.from({ length: 12 }, (_, i) => person(`p${i}`, `P${i}`, "X", i % 3 ? `f${i % 4}` : null));
    const statuses = ["yes", "maybe", "no", "yes", 5] as const;
    const details = {
      ...NO_DETAILS,
      notes: ["p1", "p5", "p11", "gone"].map((profile_id) => ({ profile_id, note: `note ${profile_id}` })),
      shortAnswers: ["p2", "p10"].map((profile_id) => ({ profile_id, question_id: "q1", answer: `answer ${profile_id}` })),
      choices: ["p0", "p4", "p9", "p10", "p11"].map((profile_id) => ({ profile_id, question_id: "q2", choice_id: "c1" })),
    };
    const read = hostRead({
      group: people.filter((_, i) => i !== 11), outside: [people[11]],
      answers: Object.fromEntries(people.slice(0, 9).map((p, i) => [p.id, statuses[i % 5]])),
      asks: { questions: [short, choice], foodNeeds: false }, details,
    });
    const { lists, waiting, everyone } = read;
    const answered = [...waiting.entries.flatMap((e) => e.people), ...lists.maybe.people, ...lists.no.people];
    const onPage = saidEntries([short, choice], details, lists.going.people, answered, everyone).flatMap((e) => [
      ...e.notes, ...e.answers.flatMap((a) => a.lines.map((line) => `${a.prompt} ${line}`)),
    ]);
    const rows = rowsOf(read);
    const inFile = rows.slice(1).flatMap(([name, , , note, from, meal]) => [
      ...(note ? [`${name}: ${note}`] : []), ...(from ? [`Where from? ${name}: ${from}`] : []), ...(meal ? [`Which meal? ${name}: ${meal}`] : []),
    ]);
    expect(onPage.length).toBeGreaterThan(8);
    expect(inFile.sort()).toEqual(onPage.sort());
  });

  it("adds the choices of the others coming to the row with the numbers", () => {
    const read = hostRead({
      group: [robert, margaret], answers: { robert: "yes", margaret: "yes" }, settings: ASKS_COUNTS,
      counts: [set({ family_id: "f1", others_adults: 3 })],
      asks: { questions: [choice], foodNeeds: false },
      details: {
        ...NO_DETAILS,
        choices: [{ profile_id: "robert", question_id: "q2", choice_id: "c1" }],
        others: [
          { family_id: "f1", profile_id: null, choice_id: "c2", people: 2 },
          { family_id: "f1", profile_id: null, choice_id: "c1", people: 1 },
        ],
      },
    });
    expect(column(rowsOf(read), "Which meal?")).toEqual({
      "Margaret Smith": "No answer; Others coming: 1 Chicken, 2 Vegetarian", "Robert Smith": "Chicken",
    });
  });

  it("shows a household's sign-up once, in the order of the items, beside a person's own", () => {
    const read = hostRead({
      group: [robert, margaret, bo], answers: { robert: "yes", margaret: "yes" },
      items: itemList(
        [item("i1", "Setup crew"), item("i2", "Main dish"), item("i3", "Drinks")],
        [ownSignUp("i3", margaret), householdSignUp("i2", { id: "f1", name: "Smith Family" }, "Lasagna"), ownSignUp("i1", margaret), ownSignUp("i1", bo)],
      ),
    });
    expect(column(rowsOf(read, { f1: "Smith Family" }), "What's needed")).toEqual({
      "Margaret Smith": "Setup crew; Main dish: Lasagna; Drinks", "Robert Smith": "", "Bo Adams": "Setup crew",
    });
  });
});

describe("people on none of the lists", () => {
  const left = person("left", "Lee", "Left", "f9");
  const said = person("said", "Sam", "Said");
  const pending = person("pending", "Pam", "Pending");
  const items = itemList(
    [item("i1", "Main dish"), item("i2", "Setup crew")],
    [
      ownSignUp("i1", left, "Soup"),
      ownSignUp("i2", pending),
      ownSignUp("i1", person("unnamed", "", "")),
      householdSignUp("i2", { id: "f7", name: "Gone Family" }),
    ],
  );
  const read = hostRead({
    group: [bo], outside: [left, said], answers: { bo: "yes" }, items, asks: { questions: [short], foodNeeds: false },
    details: {
      ...NO_DETAILS,
      notes: [{ profile_id: "pending", note: "A note the page can't show" }],
      shortAnswers: [{ profile_id: "said", question_id: "q1", answer: "Ohio" }],
    },
  });

  it("come last with an empty Answer, a household with only a sign-up after them, and nobody the page can't name", () => {
    expect(rowsOf(read, { f9: "Left Family" })).toEqual([
      ["Name", "Household", "Answer", "Note to the hosts", "Where from?", "What's needed"],
      ["Bo Adams", "", "Going", "", "No answer", ""],
      ["Lee Left", "Left Family", "", "", "", "Main dish: Soup"],
      ["Pam Pending", "", "", "", "", "Setup crew"],
      ["Sam Said", "", "", "", "Ohio", ""],
      ["", "Gone Family", "", "", "", "Setup crew"],
    ]);
  });

  it("are not on paper", () => {
    const { listing, labels } = listed(read, { f9: "Left Family" });
    expect(paperList(read, listing, labels, "October 4, 2026").lists).toEqual([
      { heading: "Going · 1", entries: [{ number: null, household: null, people: ["Bo Adams"], lines: [] }] },
    ]);
  });
});

describe("a person who hides their details", () => {
  // Every read hands them over with no household.
  const hidden = { ...margaret, family_id: null };

  it("has no household on their own row, and the household's numbers and sign-up are on someone else's", () => {
    const read = hostRead({
      group: [hidden, robert], answers: { margaret: "yes", robert: "yes" }, settings: ASKS_COUNTS,
      counts: [set({ family_id: "f1", others_adults: 1 })],
      items: itemList([item("i1", "Main dish")], [householdSignUp("i1", { id: "f1", name: "Smith Family" })]),
    });
    const rows = rowsOf(read, { f1: "Smith Family" });
    expect(rows[1]).toEqual(["Margaret Smith", "", "Going", "", "", "", "", ""]);
    expect(rows[2]).toEqual(["Robert Smith", "Smith Family", "Going", "1", "", "", "", "Main dish"]);
  });

  it("holds the numbers when everyone in the household is hidden, still with no household", () => {
    const read = hostRead({
      group: [hidden], answers: { margaret: "yes" }, settings: ASKS_COUNTS, counts: [set({ profile_id: "margaret", others_kids: 2 })],
      items: itemList([item("i1", "Main dish")], [householdSignUp("i1", { id: "f1", name: "Smith Family" })]),
    });
    expect(rowsOf(read)).toEqual([
      expect.any(Array),
      ["Margaret Smith", "", "Going", "", "2", "", "", ""],
      ["", "Smith Family", "", "", "", "", "", "Main dish"],
    ]);
  });
});

describe("two households with the same name", () => {
  const names = { f1: "Smith Family", f2: " smith family " };
  const labelsOf = (read: GroupRead, households: Record<string, string> = names, relationships = {}) => {
    const { listing, labels } = listed(read, households, relationships);
    // The paper names each household as the file does.
    const onPaper = paperList(read, listing, labels, "").lists.flatMap((l) => l.entries.flatMap((e) => e.household ?? []));
    const inFile = attendeeRows(read, listing, labels).slice(1).filter((r) => r[2]).map((r) => r[1]).filter(Boolean);
    expect(new Set(onPaper)).toEqual(new Set(inFile));
    return Object.fromEntries(labels);
  };
  const everyone = { robert: "yes", margaret: "yes", ann: "no" } as const;

  it("are followed by the first names of their adults, in the directory's order", () => {
    const child = person("kid", "Kit", "Smith", "f1");
    const anne = { ...person("anne", "Anne", "Smith", "f1"), preferred_name: "Annie" };
    const read = hostRead({ group: [anne, child, margaret, robert, ann], answers: everyone });
    expect(labelsOf(read, names, { margaret: "spouse", anne: "sibling", kid: "child" })).toEqual({
      f1: "Smith Family (Robert, Margaret and Annie)",
      f2: " smith family  (Ann)",
    });
  });

  it("have no first names when only one is on the list", () => {
    expect(labelsOf(hostRead({ group: [robert, margaret], answers: everyone }))).toEqual({ f1: "Smith Family" });
  });

  it("never add the name of someone hidden, or of someone outside the group", () => {
    const left = person("left", "Lee", "Smith", "f1");
    const read = hostRead({ group: [robert, { ...margaret, family_id: null }, ann], outside: [left], answers: { ...everyone, left: "yes" } });
    expect(read.lists.going.people).toContainEqual(left);
    expect(labelsOf(read)).toEqual({ f1: "Smith Family (Robert)", f2: " smith family  (Ann)" });
    const { listing } = listed(read, names);
    expect(listing.households.size).toBe(2);
  });

  it("count a household that only signed up, named by who signed it up for the first item, or by nobody", () => {
    const signedUp = (first: string | null) =>
      hostRead({
        group: [robert], answers: { robert: "yes" },
        items: itemList(
          [item("i1", "Main dish"), item("i2", "Drinks")],
          [householdSignUp("i2", { id: "f3", name: "SMITH FAMILY", signer: "Second" }), householdSignUp("i1", { id: "f3", name: "SMITH FAMILY", signer: first })],
        ),
      });
    expect(labelsOf(signedUp("First"))).toEqual({ f1: "Smith Family (Robert)", f3: "SMITH FAMILY (First)" });
    expect(labelsOf(signedUp(null))).toEqual({ f1: "Smith Family (Robert)", f3: "SMITH FAMILY" });
  });
});

describe("the file", () => {
  it("keeps typed text from running, in cells and headings, and keeps accents, commas, quotes and line breaks", () => {
    const zoë = person("z", "Zoë", 'O"Neil, Jr');
    const read = hostRead({
      group: [zoë], answers: { z: "yes" }, asks: { questions: [{ ...short, prompt: "=1+1" }], foodNeeds: false },
      details: { ...NO_DETAILS, notes: [{ profile_id: "z", note: '=HYPERLINK("x")' }], shortAnswers: [{ profile_id: "z", question_id: "q1", answer: "one\ntwo" }] },
      items: itemList([item("i1", "@SUM(A1)")], [ownSignUp("i1", zoë)]),
    });
    const csv = attendeeCsv(rowsOf(read));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(parseCsv(csv).rows).toEqual([
      ["Name", "Household", "Answer", "Note to the hosts", "'=1+1", "What's needed"],
      ['Zoë O"Neil, Jr', "", "Going", `'=HYPERLINK("x")`, "one\ntwo", "'@SUM(A1)"],
    ]);
  });

  it("holds no id", () => {
    const read = hostRead({
      group: [{ ...robert, id: "id-person", family_id: "id-household" }], answers: { "id-person": "yes" },
      items: itemList([item("id-item", "Main dish")], [householdSignUp("id-item", { id: "id-household", name: "Smith Family" })]),
    });
    expect(attendeeCsv(rowsOf(read, { "id-household": "Smith Family" }))).not.toContain("id-");
  });

  it("is named for the event and its day in the church's zone", () => {
    const read = hostRead({ start: "2026-10-05T01:00:00Z" });
    expect(attendeeFileName(read)).toBe("attendee-list-fall-picnic-2026-10-04.csv");
    expect(attendeeFileName({ ...read, title: "夕食 🎉" })).toBe("attendee-list-2026-10-04.csv");
    expect(attendeeFileName({ ...read, title: '"\r\nX: 1' })).toBe("attendee-list-x-1-2026-10-04.csv");
  });
});
