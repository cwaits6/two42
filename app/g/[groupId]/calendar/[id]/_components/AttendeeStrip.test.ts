// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AttendeeLists, AttendeePerson } from "@/lib/events/attendees";
import type { CountsRow, HeadCountTotals } from "@/lib/events/headCounts";
import { NO_HOST_DETAILS } from "@/lib/events/answerDetails";
import { AttendeeStrip } from "./AttendeeStrip";

const person = (first_name: string, family_id: string | null = null): AttendeePerson => ({
  id: first_name,
  first_name,
  last_name: "Stone",
  avatar_url: null,
  family_id,
});
const list = (...people: AttendeePerson[]) => ({ count: people.length, people });
// One more answered Going than can be named.
const lists: AttendeeLists = {
  going: { count: 4, people: [person("Ada", "f1"), person("Ben", "f1"), person("Cy")] },
  maybe: list(person("Di")),
  no: list(person("Eve", "f2"), person("Flo", "f2")),
  noReply: list(person("Gus")),
};

const HOME: CountsRow = { family_id: "f1", profile_id: null, others_adults: 1, others_kids: 2, childcare_kids: 1 };
const TOTALS: HeadCountTotals = { adults: 4, kids: 2, others: 3, childcare_kids: null };

function render(
  view: "host" | "names" | "counts",
  shown: AttendeeLists = lists,
  counted: Partial<Parameters<typeof AttendeeStrip>[0]> = {},
) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(createElement(AttendeeStrip, { lists: shown, view, ...counted }));
  return root;
}
const line = (root: HTMLElement) => root.querySelector("h2")?.nextElementSibling?.textContent;

describe("AttendeeStrip", () => {
  it("gives a host all four lists, with a household's people in one entry under Going", () => {
    const root = render("host");
    expect(line(root)).toBe("4 going · 1 maybe · 2 can't go · 1 no reply yet");
    expect([...root.querySelectorAll("section h3")].map((h) => h.textContent)).toEqual([
      "Going 4",
      "Maybe 1",
      "Can't go 2",
      "No reply yet 1",
    ]);
    const entries = [...root.querySelectorAll('[data-testid="household-entry"]')];
    expect(entries).toHaveLength(1);
    expect([...entries[0].querySelectorAll("li")]).toHaveLength(2);
    expect(entries[0].textContent).toContain("Ada Stone");
    expect(entries[0].textContent).toContain("Ben Stone");
  });

  it("lays a host's lists out as one column for each that has anyone", () => {
    const columns = (shown: AttendeeLists) =>
      render("host", shown).querySelector<HTMLElement>("[style*='--others']")!.style.getPropertyValue("--others");
    expect(columns(lists)).toBe("3");
    expect(columns({ ...lists, no: list() })).toBe("2");
    expect(render("names").querySelector("[style*='--others']")).toBeNull();
  });

  it("keeps a household together under Maybe too", () => {
    const root = render("host", { ...lists, maybe: list(person("Di", "f3"), person("Hal", "f3")) });
    const entries = [...root.querySelectorAll('[data-testid="household-entry"]')];
    expect(entries.map((e) => [...e.querySelectorAll("li")].map((li) => li.querySelector("span")?.textContent))).toEqual([
      ["Ada Stone", "Ben Stone"],
      ["Di Stone", "Hal Stone"],
    ]);
  });

  it("shows a person's photo to a host and to a member", () => {
    const pictured = { ...lists, going: list({ ...person("Ada"), avatar_url: "https://photos.example.test/ada" }) };
    for (const view of ["host", "names"] as const) {
      const photos = [...render(view, pictured).querySelectorAll("img")];
      expect(photos.map((img) => [img.getAttribute("src"), img.closest("li")?.textContent])).toEqual([
        ["https://photos.example.test/ada", "Ada Stone"],
      ]);
    }
  });

  it("leaves out a host's list with nobody on it, and opens no profile from a name", () => {
    const root = render("host", { ...lists, maybe: list(), no: list() });
    expect([...root.querySelectorAll("section h3")].map((h) => h.textContent)).toEqual(["Going 4", "No reply yet 1"]);
    expect(root.querySelector("a")).toBeNull();
  });

  it("gives a member Going, then Maybe, and neither of the host's other lists", () => {
    const root = render("names");
    expect(line(root)).toBe("4 going · 1 maybe");
    expect([...root.querySelectorAll("section h3")].map((h) => h.textContent)).toEqual(["Going 4", "Maybe 1"]);
    expect([...root.querySelectorAll("li > span:first-of-type")].map((s) => s.textContent)).toEqual([
      "Ada Stone",
      "Ben Stone",
      "Cy Stone",
      "Di Stone",
    ]);
    expect(root.textContent).not.toMatch(/Can't go|No reply yet|Eve|Gus/);
  });

  it("gives counts alone when the names are kept back, whatever it is passed", () => {
    const root = render("counts");
    expect(line(root)).toBe("4 going · 1 maybe");
    expect(root.querySelector("li")).toBeNull();
  });

  it("shows a member nothing when nobody is coming", () => {
    expect(render("counts", { ...lists, going: list(), maybe: list() }).innerHTML).toBe("");
  });

  it("puts a household's counts on one line under its Going people, and none under its Maybe", () => {
    const root = render("host", { ...lists, maybe: list(person("Di", "f1")) }, { householdCounts: [HOME] });
    const entries = [...root.querySelectorAll('[data-testid="household-entry"]')];
    expect(entries.map((e) => [e.querySelectorAll("li").length, e.querySelector("p")?.textContent])).toEqual([
      [2, "Others coming: 1 adult, 2 kids · Childcare: 1 kid"],
    ]);
  });

  it("adds the household's others by choice to the same line", () => {
    const root = render("host", lists, {
      householdCounts: [HOME],
      questions: [
        { id: "q", kind: "choice", prompt: "Meal", is_required: false, choices: [{ id: "chi", label: "Chicken" }] },
      ],
      details: { ...NO_HOST_DETAILS, others: [{ family_id: "f1", profile_id: null, choice_id: "chi", people: 1 }] },
    });
    expect(root.querySelector('[data-testid="household-entry"] > p')!.textContent).toBe(
      "Others coming: 1 adult, 2 kids · Childcare: 1 kid · Others coming: 1 Chicken",
    );
  });

  it("puts the counts under one person when the set is theirs, a hidden person included", () => {
    const own: CountsRow = { family_id: null, profile_id: "Cy", others_adults: 1, others_kids: 0, childcare_kids: 0 };
    const root = render("host", lists, { householdCounts: [own] });
    const lines = [...root.querySelectorAll('[data-testid="household-entry"] > p')];
    expect(lines.map((p) => [p.parentElement!.querySelector("li > span:first-of-type")!.textContent, p.textContent])).toEqual([
      ["Cy Stone", "Others coming: 1 adult"],
    ]);
  });

  it("gives everyone the totals, a member kept from the names included, and no household's counts", () => {
    for (const view of ["host", "names", "counts"] as const) {
      const root = render(view, lists, { totals: TOTALS });
      const count = root.querySelector('[data-testid="head-count"]')!;
      expect([...count.children].map((c) => c.textContent)).toEqual(["Head count", "4 adults · 2 kids", "Includes 3 others coming"]);
    }
    expect(render("names", lists, { householdCounts: [HOME], totals: TOTALS }).textContent).not.toContain("Others coming:");
  });

  it("leaves out others when there are none, and says how many kids need childcare when it is told", () => {
    const text = (totals: HeadCountTotals) => render("host", lists, { totals }).textContent;
    expect(text({ ...TOTALS, others: 0 })).not.toContain("Includes");
    expect(text(TOTALS)).not.toContain("childcare");
    expect(text({ ...TOTALS, childcare_kids: 1 })).toContain("1 kid needs childcare");
  });

  it("shows no Head count when the event doesn't ask, or nobody is going", () => {
    expect(render("host").textContent).not.toContain("Head count");
    expect(render("names", { ...lists, going: list() }, { totals: TOTALS }).textContent).not.toContain("Head count");
  });
});

describe("AttendeeStrip's waiting list", () => {
  const dana = person("Dana", "f1");
  const waiting = {
    size: 2,
    entries: [
      { key: "a", number: 1, people: [dana, person("Sam", "f1")], counts: { ...HOME, waiting_order: 5 } },
      { key: "b", number: 1, people: [{ ...person("Hid"), avatar_url: "https://photos.example.test/hid" }], counts: null },
    ],
  };
  const block = (root: HTMLElement) => root.querySelector('[data-testid="waiting-list"]');
  const lines = (root: HTMLElement) => [...block(root)!.querySelectorAll("p")].map((p) => p.textContent);

  it("gives a host each answer's line and what it brings, and a hidden person's own line with their photo", () => {
    const root = render("host", lists, { waiting });
    expect(block(root)!.querySelector("h3")!.textContent).toBe("Waiting list · 2");
    expect(lines(root)).toEqual(["1. Dana Stone, Sam Stone", "Others coming: 1 adult, 2 kids · Childcare: 1 kid", "1. Hid Stone"]);
    expect(block(root)!.querySelector("img")!.getAttribute("src")).toBe("https://photos.example.test/hid");
    expect(block(root)!.querySelector("a")).toBeNull();
  });

  it("gives a member the same names, without what an answer brings", () => {
    expect(lines(render("names", lists, { waiting }))).toEqual(["1. Dana Stone, Sam Stone", "1. Hid Stone"]);
  });

  it("gives a member who can't see names the size alone, also when nobody is going", () => {
    const root = render("counts", { ...lists, going: list(), maybe: list() }, { waiting: { size: 3, entries: [] } });
    expect(block(root)!.textContent).toBe("Waiting list · 3");
    expect(root.querySelector("li")).toBeNull();
  });

  it("keeps a waiting household's counts off its Going entry", () => {
    const root = render("host", lists, { householdCounts: [{ ...HOME, waiting_order: 5 }], waiting });
    expect(root.querySelector('[data-testid="household-entry"] > p')).toBeNull();
  });
});
