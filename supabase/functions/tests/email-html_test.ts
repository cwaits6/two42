// Locks the escaping contract every email relies on, and the copy of the
// reminder emails, which only the edge functions send. Layout parity with the
// app's emails is pinned on the other side, in lib/email/layout.test.ts.

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { isSafeLink, readContent, shownBlocks } from "../_shared/announcement-format.ts";
import {
  announcementEmail,
  supperCancelledEmail,
  supperMovedEmail,
  supperReminderEmail,
  supperTablesEmail,
  emailLayout,
  escapeHtml,
  eventAnswerEmail,
  eventAnswerSummaryEmail,
  eventHouseholdEmail,
  eventNoticeEmail,
  eventReminderEmail,
  eventInvitationEmail,
  eventItemEmail,
  eventRequestEmail,
  greeting,
  greetingName,
  openDatesEmail,
  rotationOffEmail,
  servingReminderEmail,
  spotNoticeEmail,
  teamRequestApprovedEmail,
} from "../_shared/email-html.ts";
import { rotationOffPush } from "../_shared/supper-push.ts";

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
    household: { line: "Sam <u>R</u> hasn't answered yet.", linkLabel: "Answer for Sam <u>R</u>", url: "https://x?a&for=s" },
    settingsUrl: "https://two42.example/settings",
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
  eventRequestEmail({
    ...BASE,
    title: "Fall <u>potluck</u>",
    dateLabel: "Monday, November 9 at 7:00 PM",
    location: "Hall <u>B</u>",
    replyByLabel: "Friday, November 6 at 9:00 PM",
    answers: [{ label: "Going", url: "https://two42.example/g/g1/calendar/e1?reply=yes" }],
    household: null,
    settingsUrl: "https://two42.example/settings",
  }),
  eventHouseholdEmail({
    ...BASE,
    title: "Fall <u>potluck</u>",
    dateLabel: "Monday, November 9 at 7:00 PM",
    location: "Hall <u>B</u>",
    replyByLabel: null,
    headline: "Is Sam <u>R</u> going?",
    clause: "Sam <u>R</u> hasn't answered",
    household: { line: "", linkLabel: "Answer for Sam <u>R</u>", url: "https://two42.example/g/g1/calendar/e1?for=s" },
    settingsUrl: "https://two42.example/settings",
  }),
  eventInvitationEmail({
    ...BASE,
    groupName: "Young <u>families</u>",
    title: "Fall <u>potluck</u>",
    dateLabel: "Monday, November 9 at 7:00 PM",
    location: "Hall <u>B</u>",
    replyByLabel: "Friday, November 6 at 9:00 PM",
    repeatsLabel: "Monthly",
    repeats: true,
    answers: [{ label: "Going", url: "https://two42.example/g/g1/calendar/e1?reply=yes" }],
    eventUrl: "https://two42.example/g/g1/calendar/e1",
    household: { line: "Sam <u>R</u> is invited too.", linkLabel: "Answer for Sam <u>R</u>", url: "https://x?a&for=s" },
    settingsUrl: "https://two42.example/settings",
  }),
];

/** The words a reader sees. */
const plain = (html: string) => html.replace(/<br \/>/g, "\n").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");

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
    household: null,
    settingsUrl: "https://two42.example/settings",
  });
  assert(!html.includes("Where:"));
});

const EVENT = {
  orgName: "Hillside",
  accent: "#B85C38",
  name: "Dana" as string | null,
  title: "Potluck",
  dateLabel: "Monday, November 9 at 7:00 PM",
  location: "Fellowship hall",
  settingsUrl: "https://two42.example/settings",
};
const NOTE = { line: "Sam hasn't answered yet.", linkLabel: "Answer for Sam", url: "https://two42.example/e?for=sam" };

Deno.test("the request to answer asks, lists the reply-by date, and has the three answers", () => {
  const page = "https://two42.example/g/g1/calendar/e1?occurrence=x";
  const { subject, html } = eventRequestEmail({
    ...EVENT,
    replyByLabel: "Friday, November 6 at 9:00 PM",
    answers: [["Going", "yes"], ["Maybe", "maybe"], ["Can't go", "no"]].map(([label, reply]) => ({ label, url: `${page}&reply=${reply}` })),
    household: NOTE,
  });
  const text = plain(html);
  assertEquals(subject, "Are you going? Potluck on Monday, November 9 at 7:00 PM");
  assertStringIncludes(text, "Hi Dana, you haven't answered for Potluck yet.");
  assertStringIncludes(text, "When: Monday, November 9 at 7:00 PM\nWhere: Fellowship hall\nReply by: Friday, November 6 at 9:00 PM");
  for (const [label, reply] of [["Going", "yes"], ["Maybe", "maybe"], ["Can&#39;t go", "no"]]) {
    assert(new RegExp(`href="[^"]*&amp;reply=${reply}"[^>]*>${label}</a>`).test(html), label);
  }
  assertStringIncludes(text, "Sam hasn't answered yet.\nAnswer for Sam");
  assertStringIncludes(text, "To stop these emails, turn off Email for Requests to answer in Settings.");
  assertStringIncludes(html, 'href="https://two42.example/settings"');
});

Deno.test("with no name on record the request greets without one, and leaves out what it does not know", () => {
  const { html } = eventRequestEmail({ ...EVENT, name: null, location: null, replyByLabel: null, answers: [], household: null });
  assertStringIncludes(plain(html), "Hi, you haven't answered for Potluck yet.");
  assert(!/Where:|Reply by:|Answer for/.test(html));
});

Deno.test("a message about the household alone has one button, which answers for them", () => {
  const { subject, html } = eventHouseholdEmail({
    ...EVENT,
    replyByLabel: null,
    headline: "Is Sam going?",
    clause: "Sam hasn't answered",
    household: NOTE,
  });
  assertEquals(subject, "Is Sam going? Potluck on Monday, November 9 at 7:00 PM");
  assertStringIncludes(plain(html), "Hi Dana, Sam hasn't answered for Potluck yet.");
  assert(/href="https:\/\/two42.example\/e\?for=sam"[^>]*>Answer for Sam<\/a>/.test(html));
  assert(!/>(Going|Maybe)</.test(html));
  assertStringIncludes(plain(html), "turn off Email for Requests to answer in Settings.");
});

Deno.test("the event reminder can name the household, and says which switch stops it", () => {
  const { html } = eventReminderEmail({ ...EVENT, eventUrl: "https://two42.example/e", household: NOTE });
  assertStringIncludes(plain(html), "Sam hasn't answered yet.\nAnswer for Sam");
  assertStringIncludes(plain(html), "To stop these emails, turn off Email for Reminders in Settings.");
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
    eventReminderEmail({ ...BASE, name: null, title: "Potluck", dateLabel: "Monday", location: null, eventUrl: "https://x", household: null, settingsUrl: "https://x" }),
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

Deno.test("a deleted rotation's email names the rotation, and says what is off for the person", () => {
  const send = (notice: "signed_up" | "supper" | "waiting", name: string | null = "Ava") =>
    rotationOffEmail({ ...BASE, name, rotationTitle: "Fall 2026", notice, pageUrl: "https://two42.example/g/g1/supper-club" });
  const bodies = {
    signed_up: "Hi Ava, Fall 2026 won't go ahead. Your sign-up has been deleted, and there is nothing you need to do.",
    supper: "Hi Ava, Fall 2026 won't go ahead, so your suppers still to come are off.",
    waiting: "Hi Ava, Fall 2026 won't go ahead, so you're no longer waiting for a table. There is nothing you need to do.",
  };
  for (const notice of ["signed_up", "supper", "waiting"] as const) {
    const { subject, html } = send(notice);
    assertEquals(subject, "Fall 2026 is off");
    assertStringIncludes(plain(html), bodies[notice]);
    assertStringIncludes(html, `>${rotationOffPush("Fall 2026", notice).title}</`);
    assertStringIncludes(html, 'href="https://two42.example/g/g1/supper-club"');
    assertStringIncludes(html, ">View Supper club</a>");
  }
  assertStringIncludes(plain(send("supper", null).html), "Hi, Fall 2026 won't go ahead");
  const { html } = rotationOffEmail({ ...BASE, rotationTitle: "Fall <u>2026</u>", notice: "waiting", pageUrl: "https://x" });
  assert(!/<(b|i|u)>/.test(html), html);
  assertStringIncludes(html, "Fall &lt;u&gt;2026&lt;/u&gt;");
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

const ANNOUNCEMENT = {
  ...BASE,
  groupName: "Young Couples",
  title: "Picnic",
  announcementsUrl: "https://two42.io/g/g1/announcements",
  settingsUrl: "https://two42.io/settings",
  isSafeLink,
};
const announced = (content: string, opts: Partial<typeof ANNOUNCEMENT> = {}) =>
  announcementEmail({ ...ANNOUNCEMENT, ...opts, blocks: shownBlocks(readContent(content)) });
/** The body's own markup, without the styles, which a mail app needs and a reader of this test doesn't. */
const announcedBody = (content: string) => {
  const { html } = announced(content);
  const from = html.indexOf("there&#39;s a new announcement");
  return html.slice(html.indexOf("<td", from), html.indexOf("</td>", from))
    .replace(/^<td[^>]*>/, "").replace(/ style="[^"]*"/g, "").replace(/\n/g, "");
};
const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
const OWN_LINKS = hrefs(announced("[]").html);

// As the website's editor stores it, with the settings it puts on every block.
const website = { backgroundColor: "default", textColor: "default", textAlignment: "left" };
const EVERY_FORMAT = [
  { id: "1", type: "heading", props: { ...website, level: 2, isToggleable: false }, content: [t("Big")], children: [] },
  { id: "2", type: "heading", props: { ...website, level: 3, isToggleable: false }, content: [t("Small")], children: [] },
  {
    id: "3",
    type: "paragraph",
    props: website,
    content: [
      t("Plain "), t("bold", { bold: true }), t(" "), t("italic", { italic: true }), t(" "), t("both", { bold: true, italic: true }), t(" "),
      { type: "link", href: "https://example.test/a?b=1&c=2", content: [t("a "), t("link", { bold: true })] },
    ],
    children: [],
  },
  { id: "4", type: "bulletListItem", props: website, content: [t("One")], children: [
    { id: "5", type: "numberedListItem", props: { ...website, start: 4 }, content: [t("Four")], children: [] },
    { id: "6", type: "numberedListItem", props: website, content: [t("Five")], children: [] },
    { id: "7", type: "paragraph", props: website, content: [t("Under")], children: [] },
  ] },
  { id: "8", type: "bulletListItem", props: website, content: [t("Two")], children: [] },
  { id: "9", type: "quote", props: website, content: [t("Said")], children: [] },
  { id: "10", type: "paragraph", props: website, content: [], children: [] },
];
// As the phone app stores it: no id on a new block, and only the settings it uses.
const fromTheApp = JSON.stringify(EVERY_FORMAT.slice(0, -1), (key, value) => {
  if (key === "id") return undefined;
  if (key !== "props") return value;
  const { level, start } = value as { level?: number; start?: number };
  return level || start ? { level, start } : undefined;
});
const EVERY_FORMAT_HTML = '<h2>Big</h2><h3>Small</h3><p>Plain <strong>bold</strong> <em>italic</em> <strong><em>both</em></strong> ' +
  '<a href="https://example.test/a?b=1&amp;c=2">a <strong>link</strong></a></p>' +
  '<ul><li>One<ol start="4"><li>Four</li><li>Five</li></ol><p>Under</p></li><li>Two</li></ul><blockquote>Said</blockquote>';

Deno.test("an announcement email shows every format, written on the website or in the app", () => {
  assertEquals(announcedBody(JSON.stringify(EVERY_FORMAT)), EVERY_FORMAT_HTML);
  assertEquals(announcedBody(fromTheApp), EVERY_FORMAT_HTML);
  const { html } = announced(fromTheApp);
  const sizes = [...html.matchAll(/<h([23]) style="[^"]*font-size:(\d+)px/g)].map((m) => Number(m[2]));
  assert(sizes.length === 2 && sizes[0] >= sizes[1] + 4);
});

Deno.test("an announcement stored as HTML shows the same formatting, never its own markup", () => {
  const older = '<h1 class="x" onclick="go()">Big</h1><h4>Small</h4><p style="color:red">Plain <b>bold</b> <i>italic</i> <b><i>both</i></b> ' +
    '<a href="https://example.test/a?b=1&amp;c=2" target="_blank">a <b>link</b></a></p>' +
    '<ul><li>One<ol start="4"><li>Four</li><li>Five</li></ol><p>Under</p></li><li>Two</li></ul><blockquote><p>Said</p></blockquote>' +
    "<script>alert(1)</script><img src=x onerror=alert(1)>";
  assertEquals(announcedBody(older), EVERY_FORMAT_HTML);
  assert(!/onclick|onerror|alert|<script|<img|class=/.test(announced(older).html));
});

Deno.test("numbered lists straight after each other in HTML keep their own numbers in the email", () => {
  const lists = (html: string) => [...announcedBody(html).matchAll(/<ol.*?<\/ol>/g)].map(([list]) => list);
  assertEquals(lists('<ol><li>a</li></ol><ol start="5"><li>b</li></ol>'), ["<ol><li>a</li></ol>", '<ol start="5"><li>b</li></ol>']);
  assertEquals(lists("<ol><li>a</li><li>b</li></ol><p></p><ol><li>c</li></ol>"), ["<ol><li>a</li><li>b</li></ol>", "<ol><li>c</li></ol>"]);
});

Deno.test("an announcement with nothing in it has no content box", () => {
  for (const content of ["", "[]", JSON.stringify([{ type: "paragraph", content: [], children: [] }])]) {
    assert(!announced(content).html.includes("background-color:#F3E7D9"));
  }
  assertStringIncludes(announced("Hello").html, "background-color:#F3E7D9");
});

const SAFE = ["http://example.test", "https://example.test/a", "HTTPS://Example.test", "mailto:a@example.test", "MailTo:a@example.test", "tel:+15550100", "TEL:5550100"];
const UNSAFE = [
  "javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "java\nscript:alert(1)", " https://example.test", " javascript:alert(1)",
  "\u0001javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "ftp://example.test", "file:///etc/hosts", "//example.test",
  "/settings", "#top", "example.com", "www.example.com", "mail to:a@example.test", "xhttps://example.test", "",
];

Deno.test("only a safe address is linked; any other link keeps its words and their style", () => {
  const block = (href: string) => JSON.stringify([{ type: "paragraph", content: [{ type: "link", href, content: [t("the words", { bold: true })] }] }]);
  const html = (href: string) => `<p>${`<a href="${escapeHtml(href)}">the words</a>`}</p>`;
  for (const href of SAFE) {
    for (const content of [block(href), html(href)]) {
      assertEquals(hrefs(announced(content).html), [escapeHtml(href), ...OWN_LINKS], href);
    }
  }
  for (const href of UNSAFE) {
    for (const content of [block(href), html(href)]) {
      const email = announced(content).html;
      assertEquals(hrefs(email), OWN_LINKS, href);
      assertStringIncludes(email, "the words");
    }
    assertStringIncludes(announced(block(href)).html, "<strong>the words</strong>");
  }
  // Written as character references, as a page would try to hide one.
  for (const hidden of ["java&#115;cript:alert(1)", "&#x6A;avascript:alert(1)", "&#9;javascript:alert(1)", "java&Tab;script:x"]) {
    assertEquals(hrefs(announced(`<a href="${hidden}">x</a>`).html), OWN_LINKS, hidden);
  }
});

Deno.test("code in a name, title, text or address shows as typed and changes nothing else in the email", () => {
  const code = `"><img src=x onerror=alert(1)></a></td></table><script>alert('1')</script>&amp;<!--`;
  const body = (text: string) =>
    JSON.stringify([
      { type: "heading", props: { level: 2 }, content: [t(text)] },
      { type: "paragraph", content: [t(text, { bold: true }), { type: "link", href: `https://example.test/${text}`, content: [t(text)] }] },
      { type: "numberedListItem", props: { start: text }, content: [t(text)], children: [{ type: text, content: text }] },
      { type: "quote", content: [t(text, { italic: true })] },
    ]);
  const email = (text: string) =>
    announced(body(text), { orgName: text, name: text, groupName: text, title: `${text}\r\nBcc: x@example.test` });
  const hostile = email(code);
  // A tag runs from "<" to the next ">", and no value may hold either.
  const shape = (html: string) => [...html.matchAll(/<[^>]*>/g)].map((m) => m[0].replace(/href="https:\/\/example\.test\/[^"]*"/, "href"));
  assertEquals(shape(hostile.html), shape(email("harmless").html));
  // The script tag is this test's own text, and nothing here is shown on a page.
  // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  assertEquals(hrefs(hostile.html), [escapeHtml(`https://example.test/${code}`), ...OWN_LINKS]);
  // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  assertEquals(hostile.html.split(escapeHtml(code)).length, email("harmless").html.split("harmless").length);
  // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  assertEquals(hostile.subject, `${code}: ${code} Bcc: x@example.test`);
  assertStringIncludes(plain(hostile.html), "To stop these emails, turn off Email for Announcements in Settings.");
});

Deno.test("HTML stored as an older post can't close the email's own markup", () => {
  const shape = announced("<p>a</p>").html.replace("a</p>", "</p>");
  for (const content of ["</td></table></div>", '<p title="', "<", "<!--", "<svg onload=alert(1)>", "<a href='", "</li></ul>"]) {
    const { html } = announced(`<p>a</p>${content}`);
    const count = (tag: string, of: string) => of.split(tag).length;
    for (const tag of ["<table", "</table>", "<td", "</td>", "</ul>", "<svg", "<!--"]) assertEquals(count(tag, html), count(tag, shape), content);
  }
});

Deno.test("the email for an answer has the push's line, one button and where to change it", () => {
  const { subject, html } = eventAnswerEmail({
    orgName: "Hillside",
    accent: "#B85C38",
    subject: "New answer to Fall <u>potluck</u>",
    line: "Ava <b>Stone</b> is going on Sunday.",
    eventUrl: "https://two42.example/g/g1/calendar/e1?a=1&b=2",
  });
  assertEquals(subject, "New answer to Fall <u>potluck</u>");
  assert(!/<(b|u)>/.test(html));
  assertStringIncludes(html, "Ava &lt;b&gt;Stone&lt;/b&gt; is going on Sunday.");
  assertStringIncludes(html, 'href="https://two42.example/g/g1/calendar/e1?a=1&amp;b=2"');
  assertStringIncludes(plain(html), "Open event");
  assertStringIncludes(plain(html), "You get this because you host this event. Change it on the event's page.");
});

Deno.test("the summary email has a heading, rows and totals for each date, and a button for each event", () => {
  const event = (n: number) => ({
    eventUrl: `https://two42.example/e${n}`,
    dates: [
      { heading: `Event ${n}, every date`, rows: ["Ava <b>Stone</b>: Going"], totals: "On Sunday: 2 going", headCounts: "3 adults" },
      { heading: `Event ${n}, Sunday`, rows: ["Ben: Maybe", "Cal: Going"], totals: null, headCounts: null },
    ],
  });
  const base = { orgName: "Hillside", accent: "#B85C38" };
  const two = eventAnswerSummaryEmail({ ...base, subject: "New answers to your events", events: [event(1), event(2)] }).html;
  assert(!/<b>/.test(two));
  assertStringIncludes(plain(two), "Event 1, every date");
  assertStringIncludes(plain(two), "Ben: Maybe\nCal: Going");
  assertStringIncludes(plain(two), "On Sunday: 2 going\n3 adults");
  assertEquals([...two.matchAll(/href="https:\/\/two42.example\/e(\d)"/g)].map((m) => m[1]), ["1", "2"]);
  assertStringIncludes(plain(two), "You get this because you host these events. Change it on each event's page.");
  const one = eventAnswerSummaryEmail({ ...base, subject: "New answers to Event 1", events: [event(1)] }).html;
  assertStringIncludes(plain(one), "You get this because you host this event. Change it on the event's page.");
});

const NOTICE = {
  ...BASE,
  subject: "Changed: Fall <u>potluck</u>\r\nBcc: x@example.test on Monday, November 9",
  heading: "This <u>date</u> has changed",
  forLine: "This is for <u>Sam</u>.",
  title: "Fall <u>potluck</u>",
  lead: "Your next date:",
  facts: [
    { label: "When", value: "Monday, November 9 at 7 PM", was: "Monday, November 9 at 6 PM" },
    { label: "Where", value: "Hall <u>B</u>", was: null },
  ],
  note: { from: "Note from <u>Lee</u>:", text: "Bring <u>chairs</u>\nand a coat\r\nThanks" },
  waiting: ["You're still on the waiting list.", "<u>Sam</u> is still on the waiting list."],
  closing: "If someone can't come, change their answer.",
  eventUrl: "https://two42.example/g/g1/calendar/e1?a=1&b=2",
  settingsUrl: "https://two42.example/settings",
};

Deno.test("an event notice escapes every value and keeps its header on one line", () => {
  const { subject, html } = eventNoticeEmail(NOTICE);
  assertEquals(subject, "Changed: Fall <u>potluck</u> Bcc: x@example.test on Monday, November 9");
  assert(!html.includes("<u>"), "free text is never markup");
  assertStringIncludes(html, "Bring &lt;u&gt;chairs&lt;/u&gt;<br />and a coat<br />Thanks");
  assertStringIncludes(html, "Monday, November 9 at 7 PM<br />was Monday, November 9 at 6 PM");
  assertStringIncludes(html, "calendar/e1?a=1&amp;b=2");
});

Deno.test("an event notice names the event above the facts, then the note, who waits and what to do", () => {
  const { html } = eventNoticeEmail(NOTICE);
  const order = ["has changed</h1>", "Hi Ava", "This is for", "Fall &lt;u&gt;potluck", "Your next date:", "When:", "Where:", "Note from", "You&#39;re still on", "is still on the waiting list", "change their answer", "View event", "To stop these emails, turn off Email for Changes and cancellations in"];
  const found = order.map((text) => html.indexOf(text));
  assert(found.every((at, i) => at > (i ? found[i - 1] : -1)), JSON.stringify(found));
});

Deno.test("an event notice leaves out what it has nothing for", () => {
  const { html } = eventNoticeEmail({ ...NOTICE, forLine: null, lead: null, facts: [], note: null, waiting: [], closing: null, eventUrl: null });
  for (const text of ["This is for", "Your next date", "When:", "Note from", "waiting list", "answer", "View event"]) assert(!html.includes(text), text);
});

const INVITATION = {
  orgName: "Grace Fellowship",
  accent: "#B85C38",
  name: "Ava",
  groupName: "Young families",
  title: "Spring picnic",
  dateLabel: "Saturday, May 10 at 12:00 PM",
  location: "Hall B",
  replyByLabel: "Thursday, May 8 at 9:00 PM",
  repeatsLabel: null,
  repeats: false,
  answers: [
    { label: "Going", url: "https://two42.example/g/g1/calendar/e1?reply=yes" },
    { label: "Maybe", url: "https://two42.example/g/g1/calendar/e1?reply=maybe" },
    { label: "Can't go", url: "https://two42.example/g/g1/calendar/e1?reply=no" },
  ],
  eventUrl: "https://two42.example/g/g1/calendar/e1",
  household: null,
  settingsUrl: "https://two42.example/settings",
};

Deno.test("the invitation with answer buttons asks, lists the facts and has the three buttons", () => {
  const { subject, html } = eventInvitationEmail(INVITATION);
  assertEquals(subject, "New event: Spring picnic on Saturday, May 10 at 12:00 PM");
  const text = plain(html);
  assert(text.includes("New event in Young families"), text);
  assert(text.includes("Hi Ava, Spring picnic is on the calendar. Are you going?"), text);
  assert(text.includes("When: Saturday, May 10 at 12:00 PM\nWhere: Hall B\nReply by: Thursday, May 8 at 9:00 PM"), text);
  assertEquals([...html.matchAll(/href="[^"]*\?reply=(\w+)"[^>]*>([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`), [
    "yes:Going",
    "maybe:Maybe",
    "no:Can&#39;t go",
  ]);
  assert(!text.includes("View event"), "no other button");
  assert(!text.includes("Repeats:"), "an event that does not repeat says nothing of it");
  assert(!text.includes("Your answer is for"), text);
  assert(text.includes("To stop these emails, turn off Email for New events in Settings."), text);
  assert(html.includes('<a href="https://two42.example/settings"'), "Settings is a link");
});

Deno.test("the invitation to an event that asks for no answer has one button, which opens it", () => {
  const { html } = eventInvitationEmail({ ...INVITATION, answers: [], replyByLabel: null, location: null });
  const text = plain(html);
  assert(text.includes("Hi Ava, Spring picnic is on the calendar."), text);
  assert(!text.includes("Are you going?"), text);
  assert(!text.includes("Where:") && !text.includes("Reply by:"), "what the event does not have is left out");
  assertEquals([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), [
    "https://two42.example/g/g1/calendar/e1",
    "https://two42.example/settings",
  ]);
  assert(text.includes("View event"), text);
});

Deno.test("the invitation to a repeating event says how it repeats and which date its buttons answer", () => {
  const monthly = plain(eventInvitationEmail({ ...INVITATION, replyByLabel: null, repeats: true, repeatsLabel: "Monthly" }).html);
  assert(monthly.includes("Where: Hall B\nRepeats: Monthly"), monthly);
  assert(monthly.includes("Your answer is for Saturday, May 10 at 12:00 PM. You can answer the other dates on the event's page."), monthly);
  const noButtons = plain(eventInvitationEmail({ ...INVITATION, answers: [], repeats: true, repeatsLabel: "Monthly" }).html);
  assert(!noButtons.includes("Your answer is for"), "nothing to say about buttons it does not have");
  const everyFew = plain(eventInvitationEmail({ ...INVITATION, replyByLabel: null, repeats: true, repeatsLabel: "Every 2 weeks" }).html);
  assert(everyFew.includes("Where: Hall B\nRepeats: Every 2 weeks") && everyFew.includes("Your answer is for"), everyFew);
  const unnamed = plain(eventInvitationEmail({ ...INVITATION, repeats: true, repeatsLabel: null }).html);
  assert(!unnamed.includes("Repeats:") && unnamed.includes("Your answer is for"), unnamed);
});

Deno.test("the invitation greets without a name, names the household, and keeps its subject on one line", () => {
  const { subject, html } = eventInvitationEmail({
    ...INVITATION,
    name: null,
    groupName: null,
    title: "Picnic\r\nBcc: x@example.test",
    household: { line: "Sam is invited too.", linkLabel: "Answer for Sam", url: "https://two42.example/g/g1/calendar/e1?for=s" },
  });
  assertEquals(subject, "New event: Picnic Bcc: x@example.test on Saturday, May 10 at 12:00 PM");
  const text = plain(html);
  assert(text.includes("Hi, Picnic"), text);
  assert(text.includes("New event") && !text.includes("New event in"), text);
  assert(text.includes("Sam is invited too.\nAnswer for Sam"), text);
  assert(html.includes('href="https://two42.example/g/g1/calendar/e1?for=s"'));
});

const ITEM = {
  orgName: "Grace Fellowship",
  accent: "#B85C38",
  hostName: "Robert Smith",
  item: "Dessert",
  title: "Spring picnic",
  dateLabel: "Saturday, May 10 at 12:00 PM",
  location: "Hall B",
  eventUrl: "https://two42.example/g/g1/calendar/e1",
  settingsUrl: "https://two42.example/settings",
};

Deno.test("the email to a person a host put down for an item names the host, the item and the event, and says how to get out of it", () => {
  const { subject, html } = eventItemEmail(ITEM);
  assertEquals(subject, "You're down for Dessert: Spring picnic");
  const text = plain(html);
  assert(text.includes("Robert Smith put you down for Dessert."), text);
  assert(text.includes("Spring picnic\nWhen: Saturday, May 10 at 12:00 PM\nWhere: Hall B"), text);
  assert(text.includes("Can't do it? Open the event and take your name off."), text);
  assertStringIncludes(html, `<a href="https://two42.example/g/g1/calendar/e1"`);
  assertEquals([...html.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]), ["View event", "Settings"]);
});

Deno.test("the item email's small print names its row in Settings, with Settings a link", () => {
  const { html } = eventItemEmail(ITEM);
  assert(plain(html).includes("To stop these emails, turn off Email for Items and jobs a host gives you in Settings."), html);
  assertStringIncludes(html, `in <a href="https://two42.example/settings"`);
});

Deno.test("the item email leaves out a place the event does not have, and says A host when the host is gone", () => {
  const text = plain(eventItemEmail({ ...ITEM, location: null, hostName: null }).html);
  assert(!text.includes("Where:"), text);
  assert(text.includes("A host put you down for Dessert."), text);
});

Deno.test("the item email escapes what people typed, and keeps line breaks out of its subject", () => {
  const { subject, html } = eventItemEmail({
    ...ITEM,
    orgName: "Grace <b>Fellowship</b>",
    hostName: "Rob <i>S</i>",
    item: "Dessert <u>x2</u>\r\nBcc: a@b.test",
    title: "Fall <u>potluck</u>",
    location: "Hall <u>B</u>",
    eventUrl: "https://two42.example/g/g1/calendar/e1?occurrence=a&x=\"1\"",
  });
  assert(!/<(b|i|u)>/.test(html), html);
  assertStringIncludes(html, "Rob &lt;i&gt;S&lt;/i&gt; put you down for");
  assertStringIncludes(html, "Fall &lt;u&gt;potluck&lt;/u&gt;");
  assertStringIncludes(html, "Hall &lt;u&gt;B&lt;/u&gt;");
  assertStringIncludes(html, "occurrence=a&amp;x=&quot;1&quot;");
  assertEquals(subject, "You're down for Dessert <u>x2</u> Bcc: a@b.test: Fall <u>potluck</u>");
});

const TEAM_REQUEST = {
  orgName: "Grace Fellowship",
  accent: "#B85C38",
  teamName: "Greeters",
  groupName: "Young families",
  teamUrl: "https://two42.example/g/g1/serving/t1",
  settingsUrl: "https://two42.example/settings",
};

Deno.test("the email to a person whose request to join a team was approved names the team and the group, and opens the team", () => {
  const { subject, html } = teamRequestApprovedEmail(TEAM_REQUEST);
  assertEquals(subject, "You're on Greeters");
  const text = plain(html);
  assert(text.includes("Your request to join Greeters in Young families was approved."), text);
  assertStringIncludes(html, `<a href="https://two42.example/g/g1/serving/t1"`);
  assertEquals([...html.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]), ["Open the team", "Settings"]);
});

Deno.test("the approved email's small print names its row in Settings, with Settings a link", () => {
  const { html } = teamRequestApprovedEmail(TEAM_REQUEST);
  assert(plain(html).includes("To stop these emails, turn off Email for Requests to join a team in Settings."), html);
  assertStringIncludes(html, `in <a href="https://two42.example/settings"`);
});

Deno.test("the approved email escapes what people typed, and keeps line breaks out of its subject", () => {
  const { subject, html } = teamRequestApprovedEmail({
    ...TEAM_REQUEST,
    orgName: "Grace <b>Fellowship</b>",
    teamName: "Greeters <u>x2</u>\r\nBcc: a@b.test",
    groupName: "Young <i>families</i>",
  });
  assert(!/<(b|i|u)>/.test(html), html);
  assertStringIncludes(html, "Greeters &lt;u&gt;x2&lt;/u&gt;");
  assertStringIncludes(html, "in Young &lt;i&gt;families&lt;/i&gt; was approved.");
  assertEquals(subject, "You're on Greeters <u>x2</u> Bcc: a@b.test");
});
