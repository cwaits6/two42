// Every email, app and edge function alike, rendered with placeholder data and
// never sent: the `resend` package is mocked. The snapshots are the reviewable
// render of each email.

import { answerLink } from "@/supabase/functions/_shared/event-reply-link";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { BRANDING_DEFAULTS } from "@/lib/branding";
import {
  formatServiceDateWithYear,
  serviceDatesBetween,
  teamServiceDates,
  todayIn,
  upcomingServiceDates,
  type TeamDatesSettings,
} from "@/lib/serving/dates";
import * as edgeDates from "@/supabase/functions/_shared/serving-dates";
import {
  EMAIL_COLORS,
  emailLayout,
  eventAnswerEmail,
  eventAnswerSummaryEmail,
  eventHostMessageEmail,
  eventHouseholdEmail,
  eventReminderEmail,
  eventRequestEmail,
  openDatesEmail,
  servingReminderEmail,
} from "@/supabase/functions/_shared/email-html";

const send = vi.fn().mockResolvedValue({ data: { id: "test" }, error: null });
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send } };
  }),
}));

const resend = await import("@/lib/email/resend");
const serving = await import("@/lib/email/serving");

const ORG = "Grace Fellowship";
const ACCENT = "#B85C38";
const BRANDING = {
  orgName: ORG,
  replyTo: null,
  accent: ACCENT,
  fromAddress: "noreply@two42.example",
  baseUrl: "https://two42.example",
};
const SETUP = "https://two42.example/setup-account?token=placeholder";
const GO = "https://two42.example/serving/go?token=placeholder";
const SCHEDULE = "https://two42.example/g/group-id/serving/team-id";

type Rendered = { subject: string; html: string };

async function appEmail(sendIt: () => Promise<unknown>): Promise<Rendered> {
  send.mockClear();
  await sendIt();
  const { subject, html } = send.mock.calls[0][0];
  return { subject, html };
}

/** One render of every email there is, with `date` as the service date. */
const HOUSEHOLD = {
  line: "Sam hasn't answered yet.",
  linkLabel: "Answer for Sam",
  url: "https://two42.example/g/group-id/calendar/event-id?for=a0000000-0000-4000-8000-000000000001",
};

async function renderAll(date: string): Promise<Record<string, Rendered>> {
  const nextWeek = new Date(Date.parse(`${date}T00:00:00Z`) + 7 * 86400000)
    .toISOString()
    .slice(0, 10);
  const dateLabel = formatServiceDateWithYear(date);
  const person = { to: "ava@hillside.church", name: "Ava", teamName: "Hospitality", branding: BRANDING };
  return {
    "invite-approved": await appEmail(() =>
      resend.sendInviteEmail("ava@hillside.church", "Ava Sampleton", SETUP, BRANDING)),
    "invite-member": await appEmail(() =>
      resend.sendMemberInviteEmail("ava@hillside.church", SETUP, BRANDING)),
    "invite-household": await appEmail(() =>
      resend.sendFamilyInviteEmail("ava@hillside.church", "Walter Nullington", "Ava Sampleton", SETUP, BRANDING)),
    "invite-group": await appEmail(() =>
      resend.sendGroupInviteEmail("ava@hillside.church", "Ava Sampleton", "Tuesday Table", SETUP, BRANDING)),
    "member-link-confirm": await appEmail(() =>
      resend.sendMemberLinkConfirmEmail(
        "ava@hillside.church",
        { requesterName: "Walter Nullington", memberName: "Ava Sampleton", groupName: "Tuesday Table", confirmLink: SETUP },
        BRANDING,
      )),
    feedback: await appEmail(() =>
      resend.sendFeedbackEmail(
        ["admin@hillside.church"],
        "Ava Sampleton",
        "ava@example.org",
        "idea",
        "Could the calendar show\nthe location too?",
        BRANDING,
      )),
    "message-report": await appEmail(() =>
      resend.sendMessageReportEmail(["admin@hillside.church"], "https://two42.example/admin/reports", BRANDING, "report-1")),
    "serving-confirmation": await appEmail(() =>
      serving.sendServingConfirmationEmail({
        ...person,
        serviceDate: date,
        attendeesLabel: "Ava Sampleton",
        cancelUrl: GO,
        icsContent: "BEGIN:VCALENDAR",
      })),
    "serving-assigned": await appEmail(() =>
      serving.sendServingAssignedEmail({
        ...person,
        serviceDate: date,
        assignedByName: "Walter Nullington",
        cancelUrl: GO,
        icsContent: "BEGIN:VCALENDAR",
      })),
    "serving-assigned-no-name": await appEmail(() =>
      serving.sendServingAssignedEmail({
        ...person,
        name: null,
        serviceDate: date,
        assignedByName: null,
        cancelUrl: GO,
        icsContent: "BEGIN:VCALENDAR",
      })),
    "serving-assigned-no-cancel": await appEmail(() =>
      serving.sendServingAssignedEmail({
        ...person,
        serviceDate: date,
        assignedByName: "Walter Nullington",
        cancelUrl: null,
        icsContent: "BEGIN:VCALENDAR",
      })),
    "serving-cancel-notice": await appEmail(() =>
      serving.sendServingCancelNoticeEmail({
        ...person,
        leaderName: "Walter",
        memberLabel: "Ava Sampleton",
        serviceDate: date,
        servingUrl: SCHEDULE,
      })),
    "serving-broadcast": await appEmail(() =>
      serving.sendServingBroadcastEmail({
        ...person,
        fromName: "Walter Nullington",
        message: "We need one more this month.",
        openDates: [
          { date, url: `${GO}-1` },
          { date: nextWeek, url: `${GO}-2` },
        ],
        scheduleUrl: SCHEDULE,
      })),
    "reminder-serving": servingReminderEmail({
      orgName: ORG,
      accent: ACCENT,
      name: "Ava",
      teamName: "Hospitality",
      dateLabel,
      cancelUrl: GO,
    }),
    "reminder-open-dates": openDatesEmail({
      orgName: ORG,
      accent: ACCENT,
      name: "Ava",
      teamName: "Hospitality",
      dates: [
        { dateLabel, url: `${GO}-1` },
        { dateLabel: formatServiceDateWithYear(nextWeek), url: `${GO}-2` },
      ],
      scheduleUrl: SCHEDULE,
    }),
    "serving-broadcast-no-name": await appEmail(() =>
      serving.sendServingBroadcastEmail({
        ...person,
        name: null,
        fromName: "Walter Nullington",
        openDates: [{ date, url: GO }],
        scheduleUrl: SCHEDULE,
      })),
    "serving-confirmation-no-name": await appEmail(() =>
      serving.sendServingConfirmationEmail({
        ...person,
        name: null,
        serviceDate: date,
        attendeesLabel: "Ava Sampleton",
        cancelUrl: GO,
        icsContent: "BEGIN:VCALENDAR",
      })),
    "serving-cancel-notice-no-name": await appEmail(() =>
      serving.sendServingCancelNoticeEmail({
        ...person,
        leaderName: null,
        memberLabel: "Ava Sampleton",
        serviceDate: date,
        servingUrl: SCHEDULE,
      })),
    "reminder-serving-no-name": servingReminderEmail({
      orgName: ORG,
      accent: ACCENT,
      name: null,
      teamName: "Hospitality",
      dateLabel,
      cancelUrl: GO,
    }),
    "reminder-event-no-name": eventReminderEmail({
      orgName: ORG,
      accent: ACCENT,
      name: null,
      title: "Fall potluck",
      dateLabel: "Tuesday, November 10 at 7:00 PM",
      location: null,
      eventUrl: "https://two42.example/g/group-id/calendar/event-id",
      household: null,
      settingsUrl: "https://two42.example/settings",
    }),
    "reminder-event": eventReminderEmail({
      orgName: ORG,
      accent: ACCENT,
      name: "Ava",
      title: "Fall potluck",
      dateLabel: "Tuesday, November 10 at 7:00 PM",
      location: "Fellowship hall",
      eventUrl: "https://two42.example/g/group-id/calendar/event-id",
      household: null,
      settingsUrl: "https://two42.example/settings",
    }),
    "event-request": eventRequestEmail({
      orgName: ORG,
      accent: ACCENT,
      name: "Ava",
      title: "Fall potluck",
      dateLabel: "Tuesday, November 10 at 7:00 PM",
      location: "Fellowship hall",
      replyByLabel: "Friday, November 6 at 12:00 PM",
      answers: (["Going", "Maybe", "Can't go"] as const).map((label, i) => ({
        label,
        url: answerLink("https://two42.example/g/group-id/calendar/event-id", (["yes", "maybe", "no"] as const)[i]),
      })),
      household: HOUSEHOLD,
      settingsUrl: "https://two42.example/settings",
    }),
    "event-household": eventHouseholdEmail({
      orgName: ORG,
      accent: ACCENT,
      name: "Ava",
      title: "Fall potluck",
      dateLabel: "Tuesday, November 10 at 7:00 PM",
      location: null,
      replyByLabel: null,
      headline: "Is Sam going?",
      clause: "Sam hasn't answered",
      household: HOUSEHOLD,
      settingsUrl: "https://two42.example/settings",
    }),
    "event-host-message": eventHostMessageEmail({
      orgName: ORG,
      accent: ACCENT,
      name: "Ava",
      title: "Fall potluck",
      dateLabel: "Tuesday, November 10",
      host: "Walter Nullington",
      forLine: "This is for you and Sam.",
      message: "We're short on chairs.\nIf you have a folding chair, please bring it.",
      eventUrl: "https://two42.example/g/group-id/calendar/event-id?message=message-id",
      settingsUrl: "https://two42.example/settings",
    }),
    "event-answer": eventAnswerEmail({
      orgName: ORG,
      accent: ACCENT,
      subject: "New answers to Fall potluck",
      line: "Ava Sampleton and 2 others are going on Tuesday, November 10 at 7:00 PM.",
      eventUrl: "https://two42.example/g/group-id/calendar/event-id",
    }),
    "event-answer-summary": eventAnswerSummaryEmail({
      orgName: ORG,
      accent: ACCENT,
      subject: "New answers to your events",
      events: [
        {
          eventUrl: "https://two42.example/g/group-id/calendar/event-id",
          dates: [
            {
              heading: "Fall potluck, Tuesday, November 10 at 7:00 PM",
              rows: ["Ava Sampleton: Going", "Ben Sampleton: Can't go (was Going)"],
              totals: "12 going · 2 maybe · 1 can't go · 6 no reply yet",
              headCounts: "14 adults · 5 kids",
            },
          ],
        },
        {
          eventUrl: "https://two42.example/g/group-id/calendar/series-id?occurrence=2026-11-12T00%3A00%3A00.000Z",
          dates: [
            {
              heading: "Bible study, every date",
              rows: ["Ava Sampleton: Going"],
              totals: "On Wednesday, November 11 at 7:00 PM: 8 going · 13 no reply yet",
              headCounts: null,
            },
            {
              heading: "Bible study, Wednesday, November 18 at 7:00 PM",
              rows: ["Ben Sampleton: Waiting list"],
              totals: "8 going · 12 no reply yet",
              headCounts: null,
            },
          ],
        },
      ],
    }),
  };
}

const SERVICE_DATE = "2026-11-08";
const emails = await renderAll(SERVICE_DATE);
// A date that is not on the schedule's weekday: any weekday name in the copy
// then has to have come from the date, not from the template.
const MONDAY = "2026-11-09";
const mondayEmails = await renderAll(MONDAY);

function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

describe("every email renders", () => {
  it.each(Object.keys(emails))("%s matches its snapshot", async (name) => {
    const { subject, html } = emails[name];
    await expect(`<!-- Subject: ${subject} -->\n${html}\n`).toMatchFileSnapshot(
      `__snapshots__/${name}.html`,
    );
  });
});

describe("app and edge-function emails share one layout", () => {
  const [before, after] = emailLayout(ORG, "@@BODY@@").split("@@BODY@@");

  it.each(Object.keys(emails))("%s sits in the shared frame", (name) => {
    expect(emails[name].html.startsWith(before)).toBe(true);
    expect(emails[name].html.endsWith(after)).toBe(true);
  });

  it("renders the open-dates list the same from either side", () => {
    const dropIntro = (html: string) =>
      html.replace(/<p [^>]*>Hi Ava, .*?<\/p>/, "").replace(/<p [^>]*>We need one more.*?<\/p>/, "");
    expect(dropIntro(emails["serving-broadcast"].html).replace(/\n+/g, "\n")).toBe(
      dropIntro(emails["reminder-open-dates"].html).replace(/\n+/g, "\n"),
    );
  });

  it.each([
    "lib/email/resend.ts",
    "lib/email/serving.ts",
    "supabase/functions/send-event-reminders/index.ts",
    "supabase/functions/send-serving-reminders/index.ts",
  ])("%s builds no markup of its own", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(/style=|font-family|<table|<h1|<p[ >]|<div|<a /);
  });
});

describe("copy", () => {
  it.each(Object.keys(mondayEmails))("%s avoids the retired wording", (name) => {
    const { subject, html } = mondayEmails[name];
    expect(`${subject} ${visibleText(html)}`).not.toMatch(
      /sunday|volunteer|click|!|&mdash;|\bthe (hospitality|grace fellowship team)\b/i,
    );
  });

  it.each(["serving-confirmation", "serving-assigned", "serving-cancel-notice", "serving-broadcast", "reminder-serving", "reminder-open-dates"])(
    "%s shows the actual service date",
    (name) => {
      expect(mondayEmails[name].html).toContain("Monday, November 9, 2026");
    },
  );

  it.each(Object.keys(emails))("%s signs off with the church's name alone", (name) => {
    expect(emails[name].html).toMatch(/>Grace Fellowship<\/p>\s*<\/td>/);
    expect(emails[name].html).not.toMatch(/Team</);
  });
});

describe("the palette", () => {
  const declarations = [
    ...readFileSync("app/globals.css", "utf8").matchAll(/\s(--[\w-]+):\s*(#[0-9A-Fa-f]{6});/g),
  ];

  it.each([
    ["page", "--background"],
    ["card", "--card"],
    ["panel", "--brand-warm"],
    ["rule", "--brand-bg-muted"],
    ["ink", "--foreground"],
    ["muted", "--muted-foreground"],
    ["link", "--brand-primary-text"],
    ["onAccent", "--primary-foreground"],
  ] as const)("EMAIL_COLORS.%s is the app's %s", (name, token) => {
    const declared = declarations.find((declaration) => declaration[1] === token);
    expect(declared?.[2]).toBe(EMAIL_COLORS[name]);
  });
});

describe("contrast on the email's own grounds", () => {
  const { card, panel, ink, muted, link, onAccent } = EMAIL_COLORS;

  it.each([
    ["body text on the card", ink, card],
    ["small print on the card", muted, card],
    ["link on the card", link, card],
    ["body text on a panel", ink, panel],
    ["button text on the default accent", onAccent, BRANDING_DEFAULTS.accent],
  ])("%s holds 4.5:1", (_label, a, b) => {
    expect(contrastRatio(a, b)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("escaping", () => {
  it("keeps markup in a supplied value out of the html", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    const branded = { ...BRANDING, orgName: hostile };
    const renders = [
      await appEmail(() => resend.sendInviteEmail("a@b.org", hostile, SETUP, branded)),
      await appEmail(() => resend.sendFamilyInviteEmail("a@b.org", hostile, hostile, SETUP, branded)),
      await appEmail(() => resend.sendGroupInviteEmail("a@b.org", hostile, hostile, SETUP, branded)),
      await appEmail(() =>
        resend.sendMemberLinkConfirmEmail(
          "a@b.org",
          { requesterName: hostile, memberName: hostile, groupName: hostile, confirmLink: SETUP },
          branded,
        )),
      await appEmail(() => resend.sendFeedbackEmail(["a@b.org"], hostile, hostile, "idea", hostile, branded)),
      await appEmail(() =>
        serving.sendServingBroadcastEmail({
          to: "a@b.org",
          name: hostile,
          teamName: hostile,
          fromName: hostile,
          message: hostile,
          openDates: [{ date: SERVICE_DATE, url: GO }],
          scheduleUrl: SCHEDULE,
          branding: branded,
        })),
    ];
    for (const { html } of renders) expect(html).not.toContain("<img");
  });

  it("escapes a link's ampersands in the href", async () => {
    const { html } = await appEmail(() =>
      resend.sendInviteEmail("a@b.org", "Ava", "https://two42.example/s?a=1&b=2", BRANDING));
    expect(html).toContain('href="https://two42.example/s?a=1&amp;b=2"');
    expect(html).not.toContain('href="https://two42.example/s?a=1&b=2"');
  });
});

describe("the edge functions' dates match the app's", () => {
  const INSTANTS = ["2026-11-09T02:00:00Z", "2026-03-08T10:30:00Z", "2026-12-31T23:59:00Z"];
  const ZONES = ["America/Los_Angeles", "America/New_York", "UTC", "Asia/Tokyo"];

  it.each(ZONES)("in %s", (zone) => {
    for (const instant of INSTANTS) {
      const today = todayIn(zone, new Date(instant));
      expect(edgeDates.todayIn(zone, new Date(instant))).toBe(today);
      expect(edgeDates.upcomingServiceDates(6, today)).toEqual(upcomingServiceDates(6, today));
      expect(edgeDates.formatServiceDateWithYear(today)).toBe(formatServiceDateWithYear(today));
    }
  });

  it("agree on a team's dates: rolling, and a set block before, during, after and at its end", () => {
    const rolling: TeamDatesSettings = { schedule: "rolling", window_weeks: 8, date_from: null, date_to: null };
    const block: TeamDatesSettings = { schedule: "set", window_weeks: 8, date_from: "2026-10-11", date_to: "2027-05-02" };
    const days = ["2026-09-30", "2026-10-11", "2026-12-25", "2027-05-02", "2027-05-03", "2027-08-01"];
    for (const today of days) {
      expect(edgeDates.teamServiceDates(rolling, today)).toEqual(teamServiceDates(rolling, today));
      expect(edgeDates.teamServiceDates(block, today)).toEqual(teamServiceDates(block, today));
    }
    expect(teamServiceDates(block, "2026-09-30")).toHaveLength(30);
    expect(teamServiceDates(block, "2027-05-03")).toEqual([]);
    expect(edgeDates.serviceDatesBetween("2026-10-11", "2027-05-02")).toEqual(serviceDatesBetween("2026-10-11", "2027-05-02"));
  });
});
