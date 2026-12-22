import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CountsRow, HeadCountTotals } from "@/lib/events/headCounts";
import { AttendeeStrip, type Attendee } from "./AttendeeStrip";

const person = (id: string, family_id: string | null, status: Attendee["status"] = "yes"): Attendee => ({
  id,
  first_name: id,
  last_name: null,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  family_id,
  status,
});
const HOUSE = [person("Henry", "f1"), person("Sol", null), person("Chloe", "f1"), person("Zoe", "f1", "maybe")];
const HOME: CountsRow = { family_id: "f1", profile_id: null, others_adults: 1, others_kids: 2, childcare_kids: 1 };
const TOTALS: HeadCountTotals = { adults: 4, kids: 2, others: 3, childcare_kids: null };

const render = (householdCounts: CountsRow[] | null, totals: HeadCountTotals | null, attendees = HOUSE) =>
  renderToStaticMarkup(createElement(AttendeeStrip, { attendees, householdCounts, totals }));
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("AttendeeStrip", () => {
  it("puts a household's Going people in one entry for a host, their counts on one line, and Maybe on its own", () => {
    const html = render([HOME], TOTALS);
    expect(html.match(/data-testid="household-entry"/g)).toHaveLength(1);
    expect(text(html)).toContain("|H|Henry|C|Chloe|Others coming: 1 adult, 2 kids · Childcare: 1 kid|S|Sol|Z|Zoe|Maybe|");
  });

  it("lists people one by one for a member, with no household's counts", () => {
    const html = render(null, TOTALS);
    expect(html).not.toContain("household-entry");
    expect(html).not.toContain("Others coming:");
  });

  it("shows the totals under the list, and how many are others", () => {
    expect(text(render(null, TOTALS))).toContain("|Head count|4 adults · 2 kids|Includes 3 others coming|");
    expect(render(null, { ...TOTALS, others: 0 })).not.toContain("Includes");
    expect(render(null, TOTALS)).not.toContain("childcare");
    expect(render(null, { ...TOTALS, childcare_kids: 1 })).toContain("1 kid needs childcare");
  });

  it("shows no Head count when the event doesn't ask, or nobody is going", () => {
    expect(render([HOME], null)).not.toContain("Head count");
    expect(render(null, TOTALS, [person("Zoe", null, "maybe")])).not.toContain("Head count");
  });
});
