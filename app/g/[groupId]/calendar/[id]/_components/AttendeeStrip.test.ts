// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AttendeeLists, AttendeePerson } from "@/lib/events/attendees";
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

function render(view: "host" | "names" | "counts", shown: AttendeeLists = lists) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(createElement(AttendeeStrip, { lists: shown, view }));
  return root;
}
const line = (root: HTMLElement) => root.querySelector("h2")?.nextElementSibling?.textContent;

describe("AttendeeStrip", () => {
  it("gives a host all four lists, with a household's people in one entry under Going", () => {
    const root = render("host");
    expect(line(root)).toBe("4 going · 1 maybe · 2 can't go · 1 no reply yet");
    expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([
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

  it("leaves out a host's list with nobody on it, and opens no profile from a name", () => {
    const root = render("host", { ...lists, maybe: list(), no: list() });
    expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Going 4", "No reply yet 1"]);
    expect(root.querySelector("a")).toBeNull();
  });

  it("gives a member Going, then Maybe, and neither of the host's other lists", () => {
    const root = render("names");
    expect(line(root)).toBe("4 going · 1 maybe");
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
});
