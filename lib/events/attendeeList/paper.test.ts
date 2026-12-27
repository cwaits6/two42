import { describe, expect, it } from "vitest";
import type { CountsRow } from "@/lib/events/headCounts";
import { householdSignUp, hostRead, item, itemList, listed, person } from "./fixtures";
import { paperHtml, paperList, paperPages, type PaperEntry, type PaperList } from "./paper";

const entry = (people: string[], rest: Partial<PaperEntry> = {}): PaperEntry => ({ number: null, household: null, people, lines: [], ...rest });
const alone = (n: number, prefix = "Person") => Array.from({ length: n }, (_, i) => entry([`${prefix} ${i}`]));
const paper = (lists: PaperList["lists"], rest: Partial<PaperList> = {}): PaperList => ({
  title: "Fall Picnic", isCancelled: false, date: "Sunday, October 4", time: "12:00 PM", group: "Young Couples", printed: "Printed October 4, 2026", lists, ...rest,
});
const namesOn = (page: ReturnType<typeof paperPages>[number]) => page.flatMap((block) => block.entry?.people ?? []);

describe("paperList", () => {
  const robert = person("r", "Robert", "Smith", "f1");
  const margaret = person("m", "Margaret", "Smith", "f1");
  const bo = person("b", "Bo", "Adams");
  const counts: CountsRow[] = [
    { family_id: "f1", profile_id: null, others_adults: 1, others_kids: 2, childcare_kids: 1, waiting_order: null },
    { family_id: null, profile_id: "b", others_adults: 0, others_kids: 1, childcare_kids: 0, waiting_order: 7 },
  ];
  const read = hostRead({
    group: [robert, margaret, bo], answers: { r: "yes", unknown: "yes", other: "no", b: 7 }, counts,
    asks: { questions: [{ id: "q", kind: "choice", prompt: "Secret question", is_required: false, choices: [{ id: "c", label: "Secret choice" }] }], foodNeeds: true },
    details: {
      notes: [{ profile_id: "r", note: "Secret note" }], shortAnswers: [], choices: [{ profile_id: "r", question_id: "q", choice_id: "c" }],
      foodNeeds: [{ profile_id: "r", food_needs: "Secret food" }], totals: [], others: [{ family_id: "f1", profile_id: null, choice_id: "c", people: 3 }],
    },
    items: itemList([item("i", "Secret item")], [householdSignUp("i", { id: "f1", name: "Smith Family" })]),
  });
  const { listing, labels } = listed(read, { f1: "Smith Family" });
  const list = paperList(read, listing, labels, "October 4, 2026");

  it("has each list with the page's own count, a household's name above even one person, and its counts under it", () => {
    expect(list.lists).toEqual([
      { heading: "Going · 2", entries: [entry(["Robert Smith"], { household: "Smith Family", lines: ["Others coming: 1 adult, 2 kids", "Childcare: 1 kid"] })] },
      { heading: "Can't go · 1", entries: [] },
      { heading: "No reply yet · 1", entries: [entry(["Margaret Smith"], { household: "Smith Family" })] },
      { heading: "Waiting list · 1", entries: [entry(["Bo Adams"], { number: 1, lines: ["Others coming: 1 kid"] })] },
    ]);
  });

  it("says when in the church's zone, with the end when there is one", () => {
    expect(list).toMatchObject({ title: "Fall Picnic", group: "Young Couples", printed: "Printed October 4, 2026" });
    expect(list.time).toBe("12:00 PM – 2:00 PM");
    expect(paperList({ ...read, end: null }, listing, labels, "").time).toBe("12:00 PM");
  });

  it("sends the browser no note, food need, answer, sign-up or id", () => {
    const sent = JSON.stringify(list);
    expect(sent).not.toContain("Secret");
    expect(sent).not.toContain("f1");
  });
});

describe("paperPages", () => {
  it("runs the lists on one after another on a page", () => {
    const pages = paperPages(paper([{ heading: "Going · 2", entries: alone(2) }, { heading: "Maybe · 1", entries: [] }, { heading: "Can't go · 1", entries: alone(1) }]));
    expect(pages).toHaveLength(1);
    expect(pages[0].map((b) => b.heading)).toEqual(["Going · 2", null, "Maybe · 1", "Can't go · 1"]);
  });

  it("prints everyone of a list of 1,200, in order and once", () => {
    const pages = paperPages(paper([{ heading: "Going · 1200", entries: alone(1200) }]));
    expect(pages.flatMap(namesOn)).toEqual(alone(1200).flatMap((e) => e.people));
    expect(pages.length).toBeGreaterThan(20);
  });

  it("never leaves a heading at the bottom of a page without someone under it", () => {
    for (let before = 0; before < 60; before += 1) {
      const pages = paperPages(paper([{ heading: "Going", entries: alone(before) }, { heading: "Maybe", entries: [entry(["A", "B", "C"], { household: "Home" })] }]));
      const block = pages.flat().find((b) => b.heading === "Maybe");
      expect(block?.entry?.people).toEqual(["A", "B", "C"]);
    }
  });

  it("splits only a household too tall for a page, between people, with its name on each part", () => {
    const people = Array.from({ length: 100 }, (_, i) => `Child ${i}`);
    const pages = paperPages(paper([{ heading: "Going · 101", entries: [entry(["First"]), entry(people, { household: "Big Family", lines: ["Childcare: 1 kid"] })] }]));
    const parts = pages.flat().flatMap((b) => (b.entry?.household ? [b.entry] : []));
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.flatMap((p) => p.people)).toEqual(people);
    expect(parts.map((p) => p.lines.length)).toEqual([...parts.slice(1).map(() => 0), 1]);
    const whole = paperPages(paper([{ heading: "Going · 71", entries: [...alone(20), entry(people.slice(0, 30), { household: "Big Family" })] }]));
    expect(whole.map((page) => page.filter((b) => b.entry?.household).length)).toEqual([0, 1]);
  });
});

describe("paperHtml", () => {
  it("has the header on the first page only, a box for each person, no page number, and Letter pages", () => {
    const { body, css } = paperHtml(paper([{ heading: "Going · 90", entries: alone(90) }]));
    const pages = body.split('<div class="al-page">').slice(1);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map((page) => page.includes("Printed October 4, 2026"))).toEqual(pages.map((_, i) => i === 0));
    expect(body.match(/class="al-box"/g)).toHaveLength(90);
    expect(body).not.toMatch(/Page \d/);
    expect(css).toContain("width: 612pt; height: 791pt");
    expect(body).not.toContain("Cancelled");
  });

  it("says Cancelled with the title, numbers the waiting list, and escapes what people typed", () => {
    const { body } = paperHtml(paper([{ heading: "Waiting list · 1", entries: [entry(["<img src=x>"], { number: 1, household: "A & B" })] }], { isCancelled: true, title: "<b>Picnic" }));
    expect(body).toContain('&lt;b&gt;Picnic <span class="al-cancelled">Cancelled</span></h1>');
    expect(body).toContain('<span class="al-number">1.</span><p class="al-household">A &amp; B</p>');
    expect(body).toContain("&lt;img src=x&gt;");
    expect(body).not.toContain("<img");
  });
});
