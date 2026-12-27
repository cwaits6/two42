import { describe, expect, it } from "vitest";
import { buildContactList, type ListedHousehold, type ListedPerson } from "./contactList";
import { contactListHtml, escapeHtml } from "./contactListHtml";
import { contactListPages } from "./contactListPages";
import { listedHousehold, listedPerson, unclaimed } from "./fixtures";

const JPEG = "data:image/jpeg;base64,/9j/4AAQ";

function render(
  people: ListedPerson[],
  households: ListedHousehold[] = [],
  {
    withPhotos = true,
    photos = {} as Record<string, string>,
    counts = [] as [string, number][],
    groups = ["Young Couples", "Group B"],
    churchName = "Grace Fellowship",
  } = {},
) {
  const list = buildContactList({ people, households, counts: new Map(counts), groups, churchName, printedOn: "December 26, 2026" });
  return contactListHtml(list, contactListPages(list, { withPhotos, photos }), { withPhotos, photos });
}

const henry = listedPerson("p1", "Henry", "Mockingham", { family_id: "f1", relationship: "primary", avatar_url: "henry-link" });
const harriet = listedPerson("p2", "Harriet", "Mockingham", { family_id: "f1", relationship: "spouse", avatar_url: "harriet-link" });
const mockinghams = listedHousehold("f1", "Mockingham", {
  photo_url: "household-link",
  members: [
    { id: "p1", relationship: "primary" },
    { id: "p2", relationship: "spouse" },
  ],
  family_members_list: [unclaimed("fm1", "Jack", "Mockingham")],
});

describe("contactListHtml", () => {
  it("writes the chosen groups, the church, the printed date and the page numbers on every page", () => {
    const people = Array.from({ length: 120 }, (_, i) => listedPerson(`p${i}`, "Ada", `Barnes${i}`));
    const { body } = render(people);
    const pages = body.split('<div class="cl-page">').slice(1);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, i) => {
      expect(page).toContain("Grace Fellowship");
      expect(page).toContain("Young Couples, Group B");
      expect(page).toContain("Printed December 26, 2026");
      expect(page).toContain(`Page ${i + 1} of ${pages.length}`);
    });
  });

  it("writes no line for a phone number or address a person left out", () => {
    const ada = listedPerson("p5", "Ada", "Barnes", { email: "ada@example.com" });
    const { body } = render([ada]);
    expect(body).toContain("ada@example.com");
    expect(body).not.toContain("Home ");
    expect(body).not.toContain("cl-detail");
    expect(body).toContain('<span class="cl-phone"></span>');

    const full = render([{ ...ada, phone_mobile: "+12175550142", phone_home: "+12175550143", address_line1: "12 Elm St", city: "Springfield" }]).body;
    expect(full).toContain("(217) 555-0142");
    expect(full).toContain("Home (217) 555-0143");
    expect(full).toContain("12 Elm St, Springfield");
  });

  it("escapes every value a person or a church entered", () => {
    const eve = listedPerson("p6", `<img src=x onerror="alert(1)">`, `O'Neil & "Sons"`, {
      email: `"><script>alert(1)</script>@example.com`,
      address_line1: "<b>12</b> Elm",
      city: "Springfield",
    });
    const kid = listedPerson("p7", "<u>Kit</u>", "<em>Vale</em>", { family_id: "f9", relationship: "primary" });
    const vales = listedHousehold("f9", "<h1>Vale</h1> & Co", {
      members: [{ id: "p7", relationship: "primary" }],
      family_members_list: [unclaimed("fm9", "<img src=x onerror=alert(1)>", "<b>X</b>")],
    });
    const { document } = render([eve, kid], [vales], { groups: [`<i>Group</i> & "Co"`], churchName: `<s>Grace</s> & "Hope"` });
    expect(document).not.toMatch(/<script|<img src=x|<b>|<i>|<u>|<em>|<h1>|<s>/);
    expect(document).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; O&#39;Neil &amp; &quot;Sons&quot;");
    expect(document).toContain("&lt;i&gt;Group&lt;/i&gt; &amp; &quot;Co&quot;");
    expect(document).toContain("&lt;img src=x onerror=alert(1)&gt; &lt;b&gt;X&lt;/b&gt;");
    expect(document).toContain("&lt;h1&gt;Vale&lt;/h1&gt; &amp; Co");
    expect(document).toContain(`<p class="cl-church">&lt;s&gt;Grace&lt;/s&gt; &amp; &quot;Hope&quot;</p>`);
    // Initials come from the names a person typed.
    expect(document).toMatch(/<span class="cl-avatar">[^<]*&lt;[^<]*<\/span>/);
    expect(escapeHtml(`<&>"'`)).toBe("&lt;&amp;&gt;&quot;&#39;");
  });

  it("shows the household photo in place of each person's own", () => {
    const { body } = render([henry, harriet], [mockinghams], {
      counts: [["f1", 2]],
      photos: { "household-link": JPEG, "henry-link": JPEG },
    });
    expect(body.match(/<img /g)).toHaveLength(1);
    expect(body).toContain(`<img class="cl-household" alt="" src="${JPEG}">`);
    expect(body).toContain("Jack Mockingham");
  });

  it("falls back to each person's own photo, then initials, when a photo did not load", () => {
    const { body } = render([henry, harriet], [mockinghams], { counts: [["f1", 2]], photos: { "henry-link": JPEG } });
    expect(body).not.toContain("cl-household");
    expect(body).toContain(`<img class="cl-avatar" alt="" src="${JPEG}">`);
    expect(body).toContain('<span class="cl-avatar">HM</span>');
  });

  it("never takes a photo source that is not a JPEG the device embedded", () => {
    for (const source of ["https://example.com/a.jpg", "javascript:alert(1)", `${JPEG}" onerror="alert(1)`, "data:text/html;base64,AAAA"]) {
      const { body } = render([henry], [], { photos: { "henry-link": source } });
      expect(body).not.toContain("<img");
    }
  });

  it("prints no photo and no initials without photos", () => {
    const { body } = render([henry, harriet], [mockinghams], { withPhotos: false, counts: [["f1", 2]], photos: { "household-link": JPEG } });
    expect(body).not.toContain("<img");
    expect(body).not.toContain("cl-avatar");
    expect(body).toContain("Henry Mockingham");
  });

  it("is a whole letter-size document with no script", () => {
    const { document, css } = render([henry]);
    expect(document.startsWith("<!doctype html>")).toBe(true);
    expect(document).toContain("@page { size: letter; margin: 0; }");
    expect(document).toContain(css);
    expect(document).not.toContain("<script");
    expect(css).toContain("break-inside: avoid");
  });

  it("has no pages for an empty list", () => {
    expect(render([]).body).toBe("");
  });
});
