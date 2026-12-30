import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { formatLastUpdated, inlineParts } from "./document";
import { BASECAMP_POLICIES_URL, CC_BY_URL } from "./LegalPage";
import { PRIVACY, PROCESSORS } from "./privacy";
import { SECURITY_EMAIL, TERMS } from "./terms";

const pages = [
  { name: "privacy", html: renderToStaticMarkup(createElement(PrivacyPage)), doc: PRIVACY, companion: "/terms" },
  { name: "terms", html: renderToStaticMarkup(createElement(TermsPage)), doc: TERMS, companion: "/privacy" },
];

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const privacyText = text(pages[0].html);

describe.each(pages)("the $name page", ({ html, doc, companion }) => {
  it("is a finished document, not a placeholder", () => {
    expect(html).not.toMatch(/being written/i);
  });

  it("shows its Last updated date", () => {
    expect(html).toContain(`Last updated ${formatLastUpdated(doc.lastUpdated)}`);
  });

  it("links to the other document and credits the source it was adapted from", () => {
    expect(html).toContain(`href="${companion}"`);
    expect(text(html)).toContain("Adapted from the Basecamp open-source policies / CC BY 4.0");
    expect(html).toContain(`href="${BASECAMP_POLICIES_URL}"`);
    expect(html).toContain(`href="${CC_BY_URL}"`);
  });

  // Page patterns such as /g/[groupId] are bracketed too, but never hold a space.
  it("leaves no bracketed placeholder on the public page", () => {
    expect(text(html)).not.toMatch(/\[[^\]]*\s[^\]]*\]/);
  });
});

describe("the privacy policy", () => {
  it.each(["Supabase", "Vercel", "Resend", "Grafana", "Google Maps", "YouTube"])("names %s", (name) => {
    expect(privacyText).toContain(name);
  });

  it("says what the website and the phone app send to Google Maps, and what it leaves out", () => {
    const line = PROCESSORS.find((processor) => processor.name === "Google Maps")!.does;
    expect(line).toContain("On the website and in the phone app, what you type in an event's Location and the location of an event you open go through two42's server to Google");
    expect(line).toContain("without your name, your account, the event, the group or the church");
    expect(privacyText).toContain(line);
  });

  it("names every processor in its processors list", () => {
    for (const processor of PROCESSORS) expect(privacyText).toContain(`${processor.name}:`);
  });

  it("says what a notification about answers carries, and how long what hosts were told is kept", () => {
    expect(privacyText).toContain("a notification about an answer carries the person's name, their answer, and the event's title and date");
    expect(privacyText).toContain("What the hosts of an event were told about answers to it, 35 days after the date answered.");
    expect(privacyText).toContain("35 days after the event's last date");
  });

  it.each([
    "Messages a host sends about an event, and who each one was sent to.",
    "A message a host sends about an event is seen by the people it is sent to and by that event's hosts. The people who get it by email can see the host's email address.",
    "the start of a message a host sends about an event, with the host's name, the event's title and the first name of anyone in your household it is for",
    "Keeps messages the person sent about events, without their name.",
    "Emails already sent, or waiting for the daily email limit, keep the sender's name and address.",
    "Removes the record of which messages about events were sent to the person.",
    "Events, answers and messages from hosts are not end-to-end encrypted, because two42 shows them on the web and sends them by email. We don't read them as part of running two42.",
    "You can hide your email address from everyone but yourself and church admins, except when you send a message as an event's host. The people who get it by email can see your address.",
    "the messages you sent about events as a host and the ones hosts sent you, for the groups you are in now",
  ])("covers messages from hosts: %s", (sentence) => {
    expect(privacyText).toContain(sentence);
  });

  it.each([
    "a team's name and the date you serve or the dates still open, with the start of a leader's note, or a supper's rotation, date and host's name",
    "A note a leader or team lead sends with a team's open dates.",
    "A note sent with a team's open dates is seen by the people on that team, its leads, the group's leaders and members they let manage teams.",
    "Keeps notes the person sent with a team's open dates, without their name.",
    "You can turn off Supper club notices in Settings.",
    "What is added to a team's page: its About, links and PDFs. Everyone in the group can read them. They stay until someone who can edit the page deletes them or the team is deleted.",
    "Keeps what the person added to a team's page: its About, links and PDFs.",
  ])("covers serving and Supper club notices: %s", (sentence) => {
    expect(privacyText).toContain(sentence);
  });

  it.each([
    "Requests to join the church, a group or a team, invitations, and feedback you send.",
    "A request to join a team is seen by you and the people who can approve it: the group's leaders and, depending on the team, its leads and members they let manage teams.",
    "a team's name with the name of someone who asked to join it, or the answer to your request",
  ])("covers requests to join a team: %s", (sentence) => {
    expect(privacyText).toContain(sentence);
  });

  it("no longer says the Supper club switch is for emails alone", () => {
    expect(privacyText).not.toContain("You can turn off Supper club emails in Settings.");
  });

  it("says what a notice about a changed event carries, who reads a host's note, and that the note stays", () => {
    for (const line of [
      "a change to an event, with the event's title, time and place, a host's note, and the first name of anyone in your household it is for",
      "Notes a host writes when they change, cancel or restore an event.",
      "A note a host writes when they change, cancel or restore an event is seen on the event's page by the people who were told about it.",
      "Keeps notes the person sent when they changed, cancelled or restored an event, without their name.",
    ]) expect(privacyText).toContain(line);
  });

  it("gives the privacy contact address", () => {
    expect(pages[0].html).toContain('href="mailto:privacy@two42.io"');
  });
});

describe("inlineParts", () => {
  it("splits a link out of the text around it", () => {
    expect(inlineParts("See [the terms](/terms) first.")).toEqual([
      { text: "See " },
      { text: "the terms", href: "/terms" },
      { text: " first." },
    ]);
  });
});

describe("formatLastUpdated", () => {
  it("reads the date as written, without a time zone shift", () => {
    expect(formatLastUpdated("2026-01-01")).toBe("January 1, 2026");
  });

  it("refuses a date in any other form", () => {
    expect(() => formatLastUpdated("Nov 13 2026")).toThrow();
  });

  it("refuses a day the month does not have", () => {
    expect(() => formatLastUpdated("2026-02-31")).toThrow();
    expect(() => formatLastUpdated("2026-11-00")).toThrow();
    expect(formatLastUpdated("2028-02-29")).toBe("February 29, 2028");
  });
});

describe("the security contact in the Terms", () => {
  it("is the address security.txt publishes", () => {
    const securityTxt = readFileSync("public/.well-known/security.txt", "utf8");
    expect(securityTxt).toContain(`Contact: mailto:${SECURITY_EMAIL}`);
  });
});

describe("Acceptable use in the Terms", () => {
  it("says abusive content is not tolerated and church admins remove it", () => {
    const section = TERMS.sections.find((s) => s.heading === "Acceptable use");
    expect(section?.blocks).toContain(
      "There is no tolerance for objectionable or abusive content. Church admins remove it, and can remove the people who post it.",
    );
  });
});
