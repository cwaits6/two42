import { describe, expect, it } from "vitest";
import { appStoreLink, messagesHref, unreadConversations } from "./links";

describe("unreadConversations", () => {
  it("counts conversations, not messages", () => {
    expect(
      unreadConversations([
        { last_seq: 40, last_read_seq: 2, muted: false },
        { last_seq: 3, last_read_seq: 2, muted: false },
      ]),
    ).toBe(2);
  });

  it("leaves out a conversation the person has read to the end", () => {
    expect(unreadConversations([{ last_seq: 5, last_read_seq: 5, muted: false }])).toBe(0);
  });

  it("leaves out a muted conversation", () => {
    expect(unreadConversations([{ last_seq: 5, last_read_seq: 0, muted: true }])).toBe(0);
  });

  it("leaves out a conversation nothing was sent in", () => {
    expect(unreadConversations([{ last_seq: 0, last_read_seq: 0, muted: false }])).toBe(0);
  });

  it("is zero with no conversations", () => {
    expect(unreadConversations([])).toBe(0);
  });
});

describe("messagesHref", () => {
  it("is the Messages page with nothing to open", () => {
    expect(messagesHref()).toBe("/messages");
  });

  it.each([
    [{ with: "p-1" }, "/messages?with=p-1"],
    [{ group: "g-1" }, "/messages?group=g-1"],
    [{ team: "t-1" }, "/messages?team=t-1"],
    [{ event: "e-1" }, "/messages?event=e-1"],
  ])("names what the app should open: %o", (target, href) => {
    expect(messagesHref(target)).toBe(href);
  });

  it("encodes the id", () => {
    expect(messagesHref({ with: "a&b=c" })).toBe("/messages?with=a%26b%3Dc");
  });
});

describe("appStoreLink", () => {
  it("has no link when the listing isn't set", () => {
    expect(appStoreLink(undefined)).toBeNull();
    expect(appStoreLink("  ")).toBeNull();
  });

  it("keeps a listing on apps.apple.com", () => {
    expect(appStoreLink(" https://apps.apple.com/us/app/two42/id1 ")).toBe("https://apps.apple.com/us/app/two42/id1");
  });

  it.each([
    "http://apps.apple.com/us/app/two42/id1",
    "https://apps.apple.com.example.test/app",
    "https://example.test/apps.apple.com",
    "https://play.google.com/store/apps/details?id=app.two42.mobile",
    "javascript:alert(1)",
    "not a link",
  ])("drops %s", (value) => {
    expect(appStoreLink(value)).toBeNull();
  });
});
