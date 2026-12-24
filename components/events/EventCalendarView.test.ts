import { renderToStaticMarkup } from "react-dom/server";
import type { EventContentArg } from "@fullcalendar/core";
import { describe, expect, it } from "vitest";
import type { Event } from "@/lib/types";
import { renderCompactEvent, renderEvent } from "./EventCalendarView.impl";

const arg = (event: Partial<Event>) =>
  ({
    timeText: "7p",
    event: { title: "Fall potluck", extendedProps: { event: { start_time: "2031-11-02T14:30:00Z", ...event } } },
  }) as unknown as EventContentArg;
const CANCELLED = {
  is_cancelled: false,
  event_cancelled_at: "2031-10-20T00:00:00Z",
  event_cancel_shown_until: "2031-11-17T00:00:00Z",
};

describe("an event in Month", () => {
  it("says Cancelled before the title of a cancelled event", () => {
    expect(renderToStaticMarkup(renderEvent(arg(CANCELLED)))).toMatch(/7p <\/span>.*Cancelled <\/span>Fall potluck/);
    expect(renderToStaticMarkup(renderEvent(arg({ is_cancelled: false })))).not.toContain("Cancelled");
  });

  it("shows an icon on a phone, says the word to a screen reader, and stops at three lines", () => {
    const html = renderToStaticMarkup(renderCompactEvent(arg(CANCELLED)));
    expect(html).toContain("line-clamp-3");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(html).toContain('<span class="sr-only">Cancelled </span>Fall potluck');
    expect(renderToStaticMarkup(renderCompactEvent(arg({ is_cancelled: false })))).not.toContain("<svg");
  });
});
