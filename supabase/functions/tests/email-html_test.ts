// Locks the escaping contract every email relies on, and the copy of the
// reminder emails, which only the edge functions send. Layout parity with the
// app's emails is pinned on the other side, in lib/email/layout.test.ts.

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { announcementParagraphs } from "../_shared/announcement-text.ts";
import {
  announcementEmail,
  supperCancelledEmail,
  supperMovedEmail,
  supperReminderEmail,
  supperTablesEmail,
  emailLayout,
  escapeHtml,
  eventReminderEmail,
  greeting,
  greetingName,
  openDatesEmail,
  servingReminderEmail,
  spotNoticeEmail,
} from "../_shared/email-html.ts";

const BASE = { orgName: "Grace <b>Fellowship</b>", accent: "#B85C38", name: "Ava <i>S</i>" };

const reminders = [
  servingReminderEmail({
    ...BASE,
    teamName: "Welcome & <u>Team</u>",
    dateLabel: "Monday, November 9, 2026",
    cancelUrl: "https://two42.example/serving/go?token=a&x=1",
  }),
  openDatesEmail({
    ...BASE,
    teamName: "Welcome & <u>Team</u>",
    dates: [{ dateLabel: "Monday, November 9, 2026", url: "https://two42.example/go?t=a&x=1" }],
    scheduleUrl: "https://two42.example/g/g1/serving/t1",
  }),
  eventReminderEmail({
    ...BASE,
    title: "Fall <u>potluck</u>",
    dateLabel: "Monday, November 9 at 7:00 PM",
    location: "Hall <u>B</u>",
    eventUrl: "https://two42.example/g/g1/calendar/e1",
  }),
  supperReminderEmail({
    ...BASE,
    rotationTitle: "Fall <u>2026</u>",
    dateLabel: "Monday, November 9 at 6:00 PM",
    hostNames: "Henry and <b>Chloe</b>",
    address: "12 <i>Fixture</i> Lane",
    coming: ["Isaac", "<u>Ruth</u>"],
    bringing: "<b>Dessert</b>",
    pageUrl: "https://two42.example/g/g1/supper-club",
  }),
  supperTablesEmail({
    ...BASE,
    rotationTitle: "Fall <u>2026</u>",
    suppers: [{ dateLabel: "Monday, November 9 at 6:00 PM", hostNames: "Henry and <b>Chloe</b>" }],
    pageUrl: "https://two42.example/g/g1/supper-club",
  }),
  supperMovedEmail({
    ...BASE,
    rotationTitle: "Fall <u>2026</u>",
    oldDateLabel: "Saturday, November 7 at 6:00 PM",
    newDateLabel: "Monday, November 9 at 6:00 PM",
    pageUrl: "https://two42.example/g/g1/supper-club",
  }),
  supperCancelledEmail({
    ...BASE,
    rotationTitle: "Fall <u>2026</u>",
    dateLabel: "Monday, November 9 at 6:00 PM",
    pageUrl: "https://two42.example/g/g1/supper-club",
  }),
  ...(["recipient", { firstName: "Sam <u>R</u>" }, { firstName: null }] as const).map((moved) =>
    spotNoticeEmail({
      ...BASE,
      moved,
      title: "Fall <u>potluck</u>",
      dateLabel: "Monday, November 9 at 7:00 PM",
      eventUrl: "https://two42.example/g/g1/calendar/e1",
    })
  ),
];

Deno.test("escapeHtml neutralizes markup-significant characters", () => {
  assertEquals(
    escapeHtml(`<a href="https://evil.example">Click & 'win'</a>`),
    "&lt;a href=&quot;https://evil.example&quot;&gt;Click &amp; &#39;win&#39;&lt;/a&gt;",
  );
});

Deno.test("escapeHtml escapes & first so entities are not double-mangled", () => {
  assertEquals(escapeHtml("&lt;"), "&amp;lt;");
});

Deno.test("escapeHtml passes plain text through unchanged", () => {
  assertEquals(escapeHtml("Fall Potluck 2026"), "Fall Potluck 2026");
});

Deno.test("reminder emails escape every supplied value", () => {
  for (const { html } of reminders) {
    assert(!/<(b|i|u)>/.test(html), html);
    assertStringIncludes(html, "Grace &lt;b&gt;Fellowship&lt;/b&gt;");
    assertStringIncludes(html, "Ava &lt;i&gt;S&lt;/i&gt;");
  }
});

Deno.test("reminder copy carries the real date and none of the retired wording", () => {
  for (const { subject, html } of reminders) {
    const copy = `${subject} ${html}`;
    assert(!/sunday|volunteer|click here|!|—/i.test(copy), copy);
    assertStringIncludes(html, "Monday, November 9");
  }
});

Deno.test("the serving reminder drops the article before the team name", () => {
  const { subject } = servingReminderEmail({
    ...BASE,
    teamName: "Hospitality",
    dateLabel: "Monday, November 9, 2026",
    cancelUrl: "https://two42.example/go",
  });
  assertEquals(subject, "Reminder: you're serving with Hospitality on Monday, November 9, 2026");
});

Deno.test("the serving emails carry the link that stops them only when given one", () => {
  const reminder = { ...BASE, teamName: "Hospitality", dateLabel: "Monday", cancelUrl: "https://x" };
  const open = { ...BASE, teamName: "Hospitality", dates: [], scheduleUrl: "https://x" };
  const unsubscribeUrl = "https://two42.example/serving/go?token=a&x=1";
  for (const html of [
    servingReminderEmail({ ...reminder, unsubscribeUrl }).html,
    openDatesEmail({ ...open, unsubscribeUrl }).html,
  ]) {
    assertStringIncludes(html, 'href="https://two42.example/serving/go?token=a&amp;x=1"');
    assertStringIncludes(html, ">Stop these emails</a>");
  }
  for (const html of [
    servingReminderEmail(reminder).html,
    servingReminderEmail({ ...reminder, unsubscribeUrl: null }).html,
    openDatesEmail(open).html,
  ]) {
    assert(!html.includes("Stop these emails"));
  }
});

Deno.test("the event reminder leaves out the place when the event has none", () => {
  const { html } = eventReminderEmail({
    ...BASE,
    title: "Fall potluck",
    dateLabel: "Monday, November 9 at 7:00 PM",
    location: null,
    eventUrl: "https://two42.example/g/g1/calendar/e1",
  });
  assert(!html.includes("Where:"));
});

Deno.test("the moved-in email names who moved in, and greets who receives it", () => {
  const send = (moved: "recipient" | { firstName: string | null }) => {
    const { subject, html } = spotNoticeEmail({
      orgName: "Hillside",
      accent: "#B85C38",
      name: "Dana",
      moved,
      title: "Potluck",
      dateLabel: "Monday, November 9 at 7:00 PM",
      eventUrl: "https://two42.example/g/g1/calendar/e1",
    });
    const text = html.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");
    assertStringIncludes(text, "Hi Dana,");
    assertStringIncludes(text, "Open event");
    assert(!`${subject}${text}`.includes("A place opened"));
    return { subject, text };
  };
  const own = send("recipient");
  assertEquals(own.subject, "You're off the waiting list: you're going to Potluck");
  assertStringIncludes(
    own.text,
    "There's now room at Potluck on Monday, November 9 at 7:00 PM, so you're going. If you can't come, change your answer.",
  );
  const sam = send({ firstName: "Sam" });
  assertEquals(sam.subject, "Sam is off the waiting list: they're going to Potluck");
  assertStringIncludes(
    sam.text,
    "There's now room at Potluck on Monday, November 9 at 7:00 PM, so Sam is going. If Sam can't come, change their answer.",
  );
  const unnamed = send({ firstName: null });
  assertEquals(unnamed.subject, "Someone in your household is off the waiting list: they're going to Potluck");
  assertStringIncludes(
    unnamed.text,
    "There's now room at Potluck on Monday, November 9 at 7:00 PM, so someone in your household is going. If they can't come, change their answer.",
  );
});

Deno.test("the layout signs off with the church's name alone", () => {
  const html = emailLayout("Grace Fellowship", "");
  assertStringIncludes(html, ">Grace Fellowship</p>");
  assert(!html.includes("Team"));
});

Deno.test("a greeting uses the preferred name, then the first name, and no name otherwise", () => {
  assertEquals(greetingName("Bea", "Beatrice"), "Bea");
  assertEquals(greetingName(null, "Beatrice"), "Beatrice");
  assertEquals(greetingName("  ", " Beatrice "), "Beatrice");
  assertEquals(greetingName(null, null), null);
  assertEquals(greetingName("", "   "), null);
});

Deno.test("a greeting with no name leaves no dangling comma or double space", () => {
  assertEquals(greeting("Ava <i>S</i>"), "Hi Ava &lt;i&gt;S&lt;/i&gt;,");
  assertEquals(greeting(null), "Hi,");
  for (const { html } of [
    servingReminderEmail({ ...BASE, name: null, teamName: "Hospitality", dateLabel: "Monday", cancelUrl: "https://x" }),
    openDatesEmail({ ...BASE, name: null, teamName: "Hospitality", dates: [], scheduleUrl: "https://x" }),
    eventReminderEmail({ ...BASE, name: null, title: "Potluck", dateLabel: "Monday", location: null, eventUrl: "https://x" }),
  ]) {
    assertStringIncludes(html, ">Hi, ");
    assert(!html.includes("Hi ,"));
    assert(!/Friend/.test(html));
    assert(!/Hi,\s{2}/.test(html));
  }
});

Deno.test("the supper reminder carries the time, host, address and who is coming", () => {
  const { subject, html } = supperReminderEmail({
    ...BASE,
    rotationTitle: "Fall 2026",
    dateLabel: "Saturday, January 9 at 6:00 PM",
    hostNames: "Henry and Chloe",
    address: "12 Fixture Lane",
    coming: ["Isaac", "Ruth"],
    bringing: "Dessert",
    pageUrl: "https://two42.example/g/g1/supper-club",
  });
  assertEquals(subject, "Reminder: Fall 2026 supper on Saturday, January 9 at 6:00 PM");
  for (
    const part of [
      "Henry and Chloe",
      "12 Fixture Lane",
      "Isaac, Ruth",
      "You&#39;re bringing:</strong> Dessert",
      "https://two42.example/g/g1/supper-club",
    ]
  ) {
    assertStringIncludes(html, part);
  }
});

Deno.test("the supper reminder says nothing about bringing when the party brings nothing", () => {
  const { html } = supperReminderEmail({
    ...BASE,
    rotationTitle: "Fall 2026",
    dateLabel: "Saturday, January 9 at 6:00 PM",
    hostNames: "Henry and Chloe",
    address: "12 Fixture Lane",
    coming: ["Isaac", "Ruth"],
    bringing: null,
    pageUrl: "https://two42.example/g/g1/supper-club",
  });
  assert(!html.includes("bringing"));
});

Deno.test("supper emails never call a table a group", () => {
  for (const { subject, html } of reminders.slice(3, 7)) {
    assert(!/group/i.test(`${subject} ${html.replaceAll("/g/g1/", "/")}`), subject);
  }
});

Deno.test("supper emails say supper, never dinner, and the reminder names the Supper club", () => {
  const [remind] = reminders.slice(3, 7);
  assertStringIncludes(remind.subject, "supper");
  assertStringIncludes(remind.html, "Supper club");
  for (const { subject, html } of reminders.slice(3, 7)) {
    assert(!/dinner/i.test(`${subject} ${html}`), subject);
  }
});

Deno.test("an announcement email escapes its title, group and body, and says how to stop it", () => {
  const email = announcementEmail({
    ...BASE,
    groupName: "Young <b>Couples</b>",
    title: "Picnic <u>Sunday</u>",
    paragraphs: [
      { kind: "heading", text: "Bring <food>" },
      { kind: "text", text: "Noon & after" },
      { kind: "bullet", text: "Chairs" },
    ],
    announcementsUrl: "https://two42.io/g/g1/announcements",
    settingsUrl: "https://two42.io/settings",
  });
  assertEquals(email.subject, "Young <b>Couples</b>: Picnic <u>Sunday</u>");
  assert(!email.html.includes("<u>"));
  assert(!email.html.includes("<b>Couples"));
  assertStringIncludes(email.html, "Picnic &lt;u&gt;Sunday&lt;/u&gt;");
  assertStringIncludes(email.html, "<strong>Bring &lt;food&gt;</strong>");
  assertStringIncludes(email.html, "Noon &amp; after");
  assertStringIncludes(email.html, "&bull; Chairs");
  assertStringIncludes(email.html, "View announcements");
  assertStringIncludes(email.html, "turn off Email me announcements");
});

Deno.test("an announcement body reads as paragraphs from editor blocks and from older HTML", () => {
  const blocks = JSON.stringify([
    { type: "heading", content: [{ type: "text", text: "Picnic" }] },
    { type: "paragraph", content: [{ type: "text", text: "At " }, { type: "link", content: [{ type: "text", text: "the park" }] }] },
    { type: "bulletListItem", content: [{ type: "text", text: "Chairs" }], children: [{ type: "paragraph", content: "Blankets" }] },
    { type: "paragraph", content: [] },
  ]);
  assertEquals(announcementParagraphs(blocks), [
    { kind: "heading", text: "Picnic" },
    { kind: "text", text: "At the park" },
    { kind: "bullet", text: "Chairs" },
    { kind: "text", text: "Blankets" },
  ]);
  assertEquals(announcementParagraphs("<p>One &amp; two</p><ul><li>Three</li></ul><script>x</script>"), [
    { kind: "text", text: "One & two" },
    { kind: "bullet", text: "Three" },
  ]);
  assertEquals(announcementParagraphs("<p>We&#8217;re meeting &mdash; or &#x2014; &bogus; &constructor; &amp;#39;</p>"), [
    { kind: "text", text: "We\u2019re meeting \u2014 or \u2014 &bogus; &constructor; &#39;" },
  ]);
  assertEquals(announcementParagraphs(null), []);
});
