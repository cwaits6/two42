// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EventMessages } from "@/lib/events/hostMessagesRead";
import { HostMessages } from "./HostMessages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const SENDER = { first_name: "Leah", last_name: "Park", preferred_name: null, suffix: null };
const AT = "2026-06-11T19:05:00Z";
// A time shows its year only when it is not the current one.
beforeAll(() => {
  vi.setSystemTime(new Date("2026-07-01T12:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

function render(messages: EventMessages) {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(createElement(HostMessages, { messages, timeZone: "America/New_York" }));
  return { heading: el.querySelector("h2")?.textContent, lines: Array.from(el.querySelectorAll("li p")).map((p) => p.textContent), text: el.textContent };
}

describe("HostMessages", () => {
  it("shows a host who it went to, how many, who sent it and when", () => {
    const rows = [{ id: "m1", body: "One\ntwo", choice: "everyone" as const, people: 9, sent_at: AT, ...SENDER }];
    expect(render({ view: "sent", rows, failed: false })).toMatchObject({
      heading: "Sent messages",
      lines: ["To Everyone · 9 people · Leah Park · Jun 11, 3:05 PM", "One\ntwo"],
    });
  });

  it("shows a reader who sent it, when, and who it is for", () => {
    const rows = [{ id: "m1", body: "Hi", sent_at: AT, ...SENDER, is_own: false, about_names: ["Sam"] }];
    expect(render({ view: "received", rows, failed: false })).toMatchObject({
      heading: "Messages from hosts",
      lines: ["Leah Park · Jun 11, 3:05 PM", "This is for Sam.", "Hi"],
    });
  });

  it("shows nothing without a message, and says when they couldn't be loaded", () => {
    expect(render({ view: "sent", rows: [], failed: false }).text).toBe("");
    expect(render({ view: "received", rows: [], failed: true }).text).toContain("messages from hosts");
  });
});
