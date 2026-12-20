import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AnnouncementResponsesView } from "@/lib/announcementResponses";

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const { AnnouncementResponses } = await import("./AnnouncementResponses");

const initial: AnnouncementResponsesView = {
  reactions: [
    { emoji: "👍", count: 2, mine: true, names: ["Ann Able", "You"] },
    { emoji: "🥳", count: 1, mine: false, names: ["Ben Baker"] },
  ],
  comments: [
    { id: "c1", writer: "Ann Able", body: "See you there", created_at: "2026-01-01T12:00:00Z", edited: false, mine: false },
    { id: "c2", writer: "Mia Me", body: "Me too", created_at: "2026-01-01T12:00:00Z", edited: true, mine: true },
  ],
};

const render = (canDeleteAny: boolean, view = initial) =>
  renderToStaticMarkup(
    createElement(AnnouncementResponses, {
      announcementId: "a1",
      announcementTitle: "Picnic",
      groupName: "Tuesday Group",
      viewerId: "me",
      viewerName: "Mia Me",
      canDeleteAny,
      timeZone: "America/New_York",
      initial: view,
    }),
  );

const count = (html: string, text: string) => html.split(text).length - 1;

describe("AnnouncementResponses", () => {
  it("shows the reaction row and each emoji in use, with counts and which are the viewer's", () => {
    const html = render(false);
    expect(html).toContain('aria-pressed="true" aria-label="👍 2, remove your reaction"');
    expect(html).toContain('aria-pressed="false" aria-label="🥳 1, add your reaction"');
    expect(html).toContain('aria-label="React with ❤️"');
    expect(html).toContain('aria-label="React with another emoji"');
    expect(html).toContain("3 reactions");
  });

  it("shows no total when nobody has reacted", () => {
    expect(render(false, { reactions: [], comments: [] })).not.toMatch(/\d reactions?/);
  });

  it("lets a member edit and delete only their own comment", () => {
    const html = render(false);
    expect(count(html, ">Edit<")).toBe(1);
    expect(count(html, ">Delete<")).toBe(1);
    expect(html).toContain("· Edited");
  });

  it("lets whoever manages announcements delete any comment, and edit only their own", () => {
    const html = render(true);
    expect(count(html, ">Edit<")).toBe(1);
    expect(count(html, ">Delete<")).toBe(2);
  });

  it("offers a More actions menu on someone else's comment only", () => {
    const html = render(false);
    expect(count(html, 'aria-label="More actions"')).toBe(1);
    expect(render(false, { ...initial, comments: [initial.comments[1]] })).not.toContain("More actions");
  });

  it("names the announcement for someone who can't see the page", () => {
    expect(render(false)).toContain('aria-label="Reactions and comments on Picnic"');
  });
});
