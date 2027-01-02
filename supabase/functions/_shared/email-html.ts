// The one email layout, and the reminder emails built on it. lib/email imports
// this file as well, so both sides render the same markup. It must stay free
// of imports: Deno needs ".ts" specifiers, which the app's TypeScript config
// refuses.
//
// Every member-, event- or admin-supplied string in email HTML must pass
// through escapeHtml: Resend sends the markup as-is. A helper's `html`
// parameter takes markup that has already been escaped; its other string
// parameters are plain text and are escaped here. `accent` is the exception:
// the HEX gate on both sides is its injection boundary.

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The name an email greets someone by: preferred, then first; null when they gave neither. */
export function greetingName(
  preferredName: string | null | undefined,
  firstName: string | null | undefined,
): string | null {
  return preferredName?.trim() || firstName?.trim() || null;
}

/** "Hi Ava," — or "Hi," for someone with no name on record, never "Hi ,". */
export function greeting(name: string | null): string {
  return name ? `Hi ${escapeHtml(name)},` : "Hi,";
}

export const EMAIL_COLORS = {
  page: "#F4EEE2",
  card: "#FBF7F0",
  panel: "#F3E7D9",
  rule: "#E8DECF",
  ink: "#2A211A",
  muted: "#5C5044",
  link: "#8A4227",
  onAccent: "#FFFFFF",
} as const;

const HEADING_FONT = "Fraunces, Georgia, 'Times New Roman', serif";
const BODY_FONT =
  "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const BODY_TEXT = `font-size:18px;line-height:1.6;color:${EMAIL_COLORS.ink};`;
const SMALL_TEXT = `font-size:16px;line-height:1.5;color:${EMAIL_COLORS.muted};`;

/** The frame every email shares, signed with the church's name alone. */
export function emailLayout(orgName: string, html: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${EMAIL_COLORS.page};">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:${EMAIL_COLORS.card};border-radius:8px;">
        <tr>
          <td style="padding:32px 24px;font-family:${BODY_FONT};text-align:left;">
${html}
            <p style="${BODY_TEXT}margin:32px 0 0;">${escapeHtml(orgName)}</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
}

export function heading(text: string): string {
  return `<h1 style="font-family:${HEADING_FONT};font-size:28px;line-height:1.25;font-weight:600;color:${EMAIL_COLORS.ink};margin:0 0 16px;">${escapeHtml(text)}</h1>`;
}

export function paragraph(html: string): string {
  return `<p style="${BODY_TEXT}margin:0 0 16px;">${html}</p>`;
}

export function smallPrint(html: string): string {
  return `<p style="${SMALL_TEXT}margin:24px 0 0;">${html}</p>`;
}

export function strong(text: string): string {
  return `<strong>${escapeHtml(text)}</strong>`;
}

export function link(href: string, text: string): string {
  return `<a href="${escapeHtml(href)}" style="color:${EMAIL_COLORS.link};word-break:break-word;">${escapeHtml(text)}</a>`;
}

export function button(href: string, label: string, accent: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;background-color:${accent};color:${EMAIL_COLORS.onAccent};padding:14px 24px;text-decoration:none;border-radius:8px;font-size:18px;line-height:1.25;font-weight:600;white-space:nowrap;">${escapeHtml(label)}</a>`;
}

/** The set-apart box for the facts of an email: a date, a place, a message. */
export function panel(html: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${EMAIL_COLORS.panel};border-radius:8px;margin:0 0 16px;">
  <tr>
    <td style="padding:16px 20px;${BODY_TEXT}">${html}</td>
  </tr>
</table>`;
}

/** Lines for a panel, such as ["When", "Tuesday, November 10 at 7:00 PM"]. */
export function factLines(facts: [label: string, value: string][]): string {
  return facts
    .map(([label, value]) => `${strong(`${label}:`)} ${escapeHtml(value)}`)
    .join("<br />");
}

/** A button with the fallback a client that drops button styling still needs. */
export function primaryAction(href: string, label: string, accent: string): string {
  return `${button(href, label, accent)}
${smallPrint(`If the button doesn&#39;t work, copy and paste this link into your browser:<br />${link(href, href)}`)}`;
}

export function cancelTurn(cancelUrl: string, accent: string): string {
  return `${paragraph("Can&#39;t make it? Cancel your turn and the date opens up for someone else.")}
${button(cancelUrl, "Cancel my turn", accent)}`;
}

export function openDateRows(
  dates: { dateLabel: string; url: string }[],
  accent: string,
): string {
  return dates
    .map(
      ({ dateLabel, url }) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid ${EMAIL_COLORS.rule};">
  <tr>
    <td style="padding:12px 12px 12px 0;${BODY_TEXT}">${escapeHtml(dateLabel)}</td>
    <td align="right" style="padding:12px 0;">${button(url, "Sign up", accent)}</td>
  </tr>
</table>`,
    )
    .join("\n");
}

export function viewSchedule(scheduleUrl: string): string {
  return smallPrint(`See who is serving on each date: ${link(scheduleUrl, "View schedule")}`);
}

/** For a member without an account, who cannot reach the Settings switch. */
export function stopServingEmails(unsubscribeUrl: string): string {
  return smallPrint(`To stop serving emails: ${link(unsubscribeUrl, "Stop these emails")}`);
}

export interface RenderedEmail {
  subject: string;
  html: string;
}

export function servingReminderEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  teamName: string;
  dateLabel: string;
  cancelUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedEmail {
  return {
    subject: `Reminder: you're serving with ${opts.teamName} on ${opts.dateLabel}`,
    html: emailLayout(
      opts.orgName,
      `${heading("Serving reminder")}
${paragraph(`${greeting(opts.name)} you&#39;re signed up to serve with ${strong(opts.teamName)}.`)}
${panel(factLines([["When", opts.dateLabel]]))}
${cancelTurn(opts.cancelUrl, opts.accent)}${opts.unsubscribeUrl ? `\n${stopServingEmails(opts.unsubscribeUrl)}` : ""}`,
    ),
  };
}

export function openDatesEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  teamName: string;
  dates: { dateLabel: string; url: string }[];
  scheduleUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedEmail {
  return {
    subject: `${opts.teamName}: dates that still need someone`,
    html: emailLayout(
      opts.orgName,
      `${heading("Can you take one of these dates?")}
${paragraph(`${greeting(opts.name)} these dates for ${strong(opts.teamName)} still need someone. Choose a date to sign up.`)}
${openDateRows(opts.dates, opts.accent)}
${viewSchedule(opts.scheduleUrl)}${opts.unsubscribeUrl ? `\n${stopServingEmails(opts.unsubscribeUrl)}` : ""}`,
    ),
  };
}

/** What an event email adds about people of the reader's household without an account. */
export interface HouseholdNoteText {
  line: string;
  linkLabel: string;
  url: string;
}

function householdNoteHtml(note: HouseholdNoteText | null): string {
  if (!note) return "";
  return `\n<p style="${BODY_TEXT}margin:24px 0 0;">${escapeHtml(note.line)}<br />${link(note.url, note.linkLabel)}</p>`;
}

/** Names the row Settings shows, so the reader can find it. */
function stopEmails(row: string, settingsUrl: string): string {
  return smallPrint(`To stop these emails, turn off Email for ${escapeHtml(row)} in ${link(settingsUrl, "Settings")}.`);
}

function eventFacts(opts: { dateLabel: string; location: string | null; replyByLabel?: string | null }): string {
  const facts: [string, string][] = [["When", opts.dateLabel]];
  if (opts.location) facts.push(["Where", opts.location]);
  if (opts.replyByLabel) facts.push(["Reply by", opts.replyByLabel]);
  return panel(factLines(facts));
}

export function eventReminderEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  title: string;
  dateLabel: string;
  location: string | null;
  eventUrl: string;
  household: HouseholdNoteText | null;
  settingsUrl: string;
}): RenderedEmail {
  return {
    subject: `Reminder: ${opts.title} on ${opts.dateLabel}`,
    html: emailLayout(
      opts.orgName,
      `${heading("Event reminder")}
${paragraph(`${greeting(opts.name)} ${strong(opts.title)} is coming up.`)}
${eventFacts(opts)}
${button(opts.eventUrl, "View event", opts.accent)}${householdNoteHtml(opts.household)}
${stopEmails("Reminders", opts.settingsUrl)}`,
    ),
  };
}

/**
 * To a member of the group of a new event. With `answers` each button opens the
 * event page, which saves for whoever is signed in; without, one button opens it.
 */
export function eventInvitationEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  /** Null when the group has no name to show. */
  groupName: string | null;
  title: string;
  /** The first date, for an event that repeats. */
  dateLabel: string;
  location: string | null;
  replyByLabel: string | null;
  /** "Monthly"; null for an event that does not repeat. */
  repeatsLabel: string | null;
  /** True for an event that repeats, whose buttons answer the first date only. */
  repeats: boolean;
  /** Empty when the event asks for no answer. */
  answers: { label: string; url: string }[];
  eventUrl: string;
  household: HouseholdNoteText | null;
  settingsUrl: string;
}): RenderedEmail {
  const asks = opts.answers.length > 0;
  const facts: [string, string][] = [["When", opts.dateLabel]];
  if (opts.location) facts.push(["Where", opts.location]);
  if (opts.replyByLabel) facts.push(["Reply by", opts.replyByLabel]);
  if (opts.repeatsLabel) facts.push(["Repeats", opts.repeatsLabel]);
  const buttons = opts.answers
    .map(({ label, url }) => `<span style="display:inline-block;margin:0 8px 8px 0;">${button(url, label, opts.accent)}</span>`)
    .join("\n");
  const firstDateOnly = opts.repeats
    ? `\n${paragraph(`Your answer is for ${escapeHtml(opts.dateLabel)}. You can answer the other dates on the event&#39;s page.`)}`
    : "";
  return {
    // The title is a host's free text, and the subject is a header.
    // deno-lint-ignore no-control-regex
    subject: `New event: ${opts.title} on ${opts.dateLabel}`.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " "),
    html: emailLayout(
      opts.orgName,
      `${heading(opts.groupName ? `New event in ${opts.groupName}` : "New event")}
${paragraph(`${greeting(opts.name)} ${strong(opts.title)} is on the calendar.${asks ? " Are you going?" : ""}`)}
${panel(factLines(facts))}
${asks ? `<div>${buttons}</div>${firstDateOnly}` : button(opts.eventUrl, "View event", opts.accent)}${householdNoteHtml(opts.household)}
${stopEmails("New events", opts.settingsUrl)}`,
    ),
  };
}

/** To a member with no answer for a date. Each button opens the event page, which saves for whoever is signed in. */
export function eventRequestEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  title: string;
  dateLabel: string;
  location: string | null;
  replyByLabel: string | null;
  answers: { label: string; url: string }[];
  household: HouseholdNoteText | null;
  settingsUrl: string;
}): RenderedEmail {
  const buttons = opts.answers
    .map(({ label, url }) => `<span style="display:inline-block;margin:0 8px 8px 0;">${button(url, label, opts.accent)}</span>`)
    .join("\n");
  return {
    subject: `Are you going? ${opts.title} on ${opts.dateLabel}`,
    html: emailLayout(
      opts.orgName,
      `${heading("Are you going?")}
${paragraph(`${greeting(opts.name)} you haven&#39;t answered for ${strong(opts.title)} yet.`)}
${eventFacts(opts)}
<div>${buttons}</div>${householdNoteHtml(opts.household)}
${stopEmails("Requests to answer", opts.settingsUrl)}`,
    ),
  };
}

/** To a household member with no message of their own for the date. */
export function eventHouseholdEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  title: string;
  dateLabel: string;
  location: string | null;
  replyByLabel: string | null;
  headline: string;
  /** Who has not answered, to stand before "for {event} yet". */
  clause: string;
  household: HouseholdNoteText;
  settingsUrl: string;
}): RenderedEmail {
  return {
    subject: `${opts.headline} ${opts.title} on ${opts.dateLabel}`,
    html: emailLayout(
      opts.orgName,
      `${heading(opts.headline)}
${paragraph(`${greeting(opts.name)} ${escapeHtml(opts.clause)} for ${strong(opts.title)} yet.`)}
${eventFacts(opts)}
${button(opts.household.url, opts.household.linkLabel, opts.accent)}
${stopEmails("Requests to answer", opts.settingsUrl)}`,
    ),
  };
}

/** A host's own message to one reader. It names no other reader and not whom the host chose. */
export function eventHostMessageEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  title: string;
  dateLabel: string;
  /** The host's name; null with none saved. */
  host: string | null;
  /** "This is for Sam.", when it is about someone without an account. */
  forLine: string | null;
  message: string;
  eventUrl: string;
  settingsUrl: string;
}): RenderedEmail {
  const host = opts.host ? strong(opts.host) : "A host";
  return {
    subject: `${opts.title}, ${opts.dateLabel}: a message from ${opts.host ?? "a host"}`.replace(/[\r\n]+/g, " "),
    html: emailLayout(
      opts.orgName,
      `${heading(opts.title)}
${paragraph(`${greeting(opts.name)} ${host} sent a message about ${strong(opts.title)} on ${escapeHtml(opts.dateLabel)}.`)}
${opts.forLine ? `${paragraph(escapeHtml(opts.forLine))}\n` : ""}${panel(escapeHtml(opts.message).replace(/\n/g, "<br />"))}
<div style="margin:0 0 16px;">${button(opts.eventUrl, "View event", opts.accent)}</div>
${paragraph(`Reply to this email to answer ${opts.host ? escapeHtml(opts.host) : "the host"}.`)}
${stopEmails("Messages from hosts", opts.settingsUrl)}`,
    ),
  };
}

/** To a person a host put down for an item on an event's list. */
export function eventItemEmail(opts: {
  orgName: string;
  accent: string;
  /** Null when the host's account is gone. */
  hostName: string | null;
  item: string;
  title: string;
  dateLabel: string;
  location: string | null;
  eventUrl: string;
  settingsUrl: string;
}): RenderedEmail {
  const headline = `You're down for ${opts.item}`;
  const facts: [string, string][] = [["When", opts.dateLabel]];
  if (opts.location) facts.push(["Where", opts.location]);
  return {
    // The item and the title are free text, and the subject is a header.
    // deno-lint-ignore no-control-regex
    subject: `${headline}: ${opts.title}`.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " "),
    html: emailLayout(
      opts.orgName,
      `${heading(headline)}
${paragraph(`${escapeHtml(opts.hostName ?? "A host")} put you down for ${strong(opts.item)}.`)}
${panel(`${strong(opts.title)}<br />${factLines(facts)}`)}
${paragraph("Can&#39;t do it? Open the event and take your name off.")}
${button(opts.eventUrl, "View event", opts.accent)}
${stopEmails("Items and jobs a host gives you", opts.settingsUrl)}`,
    ),
  };
}

/** To a person whose request to join a team was approved. */
export function teamRequestApprovedEmail(opts: {
  orgName: string;
  accent: string;
  teamName: string;
  groupName: string;
  teamUrl: string;
  settingsUrl: string;
}): RenderedEmail {
  const headline = `You're on ${opts.teamName}`;
  return {
    // The team's name is free text, and the subject is a header.
    // deno-lint-ignore no-control-regex
    subject: headline.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " "),
    html: emailLayout(
      opts.orgName,
      `${heading(headline)}
${paragraph(`Your request to join ${strong(opts.teamName)} in ${escapeHtml(opts.groupName)} was approved.`)}
${button(opts.teamUrl, "Open the team", opts.accent)}
${stopEmails("Requests to join a team", opts.settingsUrl)}`,
    ),
  };
}

/** To someone who moved in from a waiting list, or to the household of someone without an account who did. */
export function spotNoticeEmail(opts: {
  orgName: string;
  accent: string;
  /** The recipient's own name, whoever moved in. */
  name: string | null;
  /** Who moved in: the recipient, or someone of their household by first name, null with none on record. */
  moved: "recipient" | { firstName: string | null };
  title: string;
  dateLabel: string;
  eventUrl: string;
}): RenderedEmail {
  const room = `There&#39;s now room at ${strong(opts.title)} on ${escapeHtml(opts.dateLabel)}`;
  let headline: string;
  let subject: string;
  let body: string;
  if (opts.moved === "recipient") {
    headline = "You're off the waiting list";
    subject = `${headline}: you're going to ${opts.title}`;
    body = `${room}, so you&#39;re going. If you can&#39;t come, change your answer.`;
  } else {
    const { firstName } = opts.moved;
    headline = `${firstName ?? "Someone in your household"} is off the waiting list`;
    subject = `${headline}: they're going to ${opts.title}`;
    body = firstName
      ? `${room}, so ${escapeHtml(firstName)} is going. If ${escapeHtml(firstName)} can&#39;t come, change their answer.`
      : `${room}, so someone in your household is going. If they can&#39;t come, change their answer.`;
  }
  return {
    subject,
    html: emailLayout(
      opts.orgName,
      `${heading(headline)}
${paragraph(greeting(opts.name))}
${paragraph(body)}
${button(opts.eventUrl, "Open event", opts.accent)}`,
    ),
  };
}

/** Free text on lines of its own, as it was typed. */
function lines(text: string): string {
  return escapeHtml(text).replace(/\r\n|\r|\n/g, "<br />");
}

/** To someone who answered, when a host changed, cancelled, restored or deleted the event and chose to tell people. */
export function eventNoticeEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  subject: string;
  heading: string;
  /** Whom it is for, when it is about someone of the household without an account. */
  forLine: string | null;
  title: string;
  /** Stands above the facts, such as "Your next date:". */
  lead: string | null;
  facts: { label: string; value: string; was: string | null }[];
  note: { from: string; text: string } | null;
  waiting: string[];
  closing: string | null;
  /** Null when there is no event left to open. */
  eventUrl: string | null;
  settingsUrl: string;
}): RenderedEmail {
  const facts = opts.facts
    .map(({ label, value, was }) => `${strong(`${label}:`)} ${escapeHtml(value)}${was ? `<br />was ${escapeHtml(was)}` : ""}`)
    .join("<br />");
  const parts = [
    heading(opts.heading),
    paragraph(greeting(opts.name)),
    ...(opts.forLine ? [paragraph(escapeHtml(opts.forLine))] : []),
    paragraph(strong(opts.title)),
    ...(opts.lead ? [paragraph(escapeHtml(opts.lead))] : []),
    ...(facts ? [panel(facts)] : []),
    ...(opts.note ? [paragraph(`${strong(opts.note.from)}<br />${lines(opts.note.text)}`)] : []),
    ...opts.waiting.map((line) => paragraph(escapeHtml(line))),
    ...(opts.closing ? [paragraph(escapeHtml(opts.closing))] : []),
    ...(opts.eventUrl ? [button(opts.eventUrl, "View event", opts.accent)] : []),
    stopEmails("Changes and cancellations", opts.settingsUrl),
  ];
  return {
    // The title is a host's free text, and the subject is a header.
    // deno-lint-ignore no-control-regex
    subject: opts.subject.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " "),
    html: emailLayout(opts.orgName, parts.join("\n")),
  };
}

/** To a host, about one answer or the answers of one save. */
export function eventAnswerEmail(opts: {
  orgName: string;
  accent: string;
  subject: string;
  /** The same line as the push. */
  line: string;
  eventUrl: string;
}): RenderedEmail {
  return {
    subject: opts.subject,
    html: emailLayout(
      opts.orgName,
      `${heading(opts.subject)}
${paragraph(escapeHtml(opts.line))}
${button(opts.eventUrl, "Open event", opts.accent)}
${smallPrint("You get this because you host this event. Change it on the event&#39;s page.")}`,
    ),
  };
}

/** To a host, about a day of answers to their events. */
export function eventAnswerSummaryEmail(opts: {
  orgName: string;
  accent: string;
  subject: string;
  events: {
    dates: { heading: string; rows: string[]; totals: string | null; headCounts: string | null }[];
    eventUrl: string;
  }[];
}): RenderedEmail {
  const sections = opts.events.map(({ dates, eventUrl }) => {
    const parts = dates.map(({ heading, rows, totals, headCounts }) => {
      const now = [totals, headCounts].flatMap((line) => (line ? [escapeHtml(line)] : [])).join("<br />");
      return `<h2 style="${BODY_TEXT}font-weight:600;margin:0 0 8px;">${escapeHtml(heading)}</h2>
${panel(rows.map(escapeHtml).join("<br />"))}${now ? `\n${paragraph(now)}` : ""}`;
    });
    return `${parts.join("\n")}
<div style="margin:0 0 32px;">${button(eventUrl, "Open event", opts.accent)}</div>`;
  });
  return {
    subject: opts.subject,
    html: emailLayout(
      opts.orgName,
      `${heading(opts.subject)}
${sections.join("\n")}
${smallPrint(opts.events.length === 1
        ? "You get this because you host this event. Change it on the event&#39;s page."
        : "You get this because you host these events. Change it on each event&#39;s page.")}`,
    ),
  };
}

export function supperReminderEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  rotationTitle: string;
  dateLabel: string;
  hostNames: string | null;
  address: string | null;
  coming: string[];
  /** What the person's party brings, when the host has said. */
  bringing: string | null;
  pageUrl: string;
}): RenderedEmail {
  const facts: [string, string][] = [["When", opts.dateLabel]];
  if (opts.hostNames) facts.push(["Host", opts.hostNames]);
  if (opts.address) facts.push(["Where", opts.address]);
  if (opts.coming.length > 0) facts.push(["Who's coming", opts.coming.join(", ")]);
  if (opts.bringing) facts.push(["You're bringing", opts.bringing]);
  return {
    subject: `Reminder: ${opts.rotationTitle} supper on ${opts.dateLabel}`,
    html: emailLayout(
      opts.orgName,
      `${heading("Supper tomorrow")}
${paragraph(`${greeting(opts.name)} your ${strong(opts.rotationTitle)} supper is tomorrow.`)}
${panel(factLines(facts))}
${paragraph("Can&#39;t make it? Say Not going on the Supper club page so your host knows.")}
${button(opts.pageUrl, "View supper", opts.accent)}`,
    ),
  };
}

export function supperTablesEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  rotationTitle: string;
  suppers: { dateLabel: string; hostNames: string | null }[];
  pageUrl: string;
}): RenderedEmail {
  const rows = opts.suppers
    .map((d) => `${strong(d.dateLabel)}${d.hostNames ? `, host: ${escapeHtml(d.hostNames)}` : ""}`)
    .join("<br />");
  return {
    subject: `${opts.rotationTitle}: your table`,
    html: emailLayout(
      opts.orgName,
      `${heading("Your table")}
${paragraph(`${greeting(opts.name)} the tables for ${strong(opts.rotationTitle)} are ready. Your suppers:`)}
${panel(rows)}
${paragraph("See who is at your table and the host&#39;s address on the Supper club page.")}
${button(opts.pageUrl, "View my table", opts.accent)}`,
    ),
  };
}

export function supperMovedEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  rotationTitle: string;
  oldDateLabel: string;
  newDateLabel: string;
  pageUrl: string;
}): RenderedEmail {
  return {
    subject: `${opts.rotationTitle}: your supper moved to ${opts.newDateLabel}`,
    html: emailLayout(
      opts.orgName,
      `${heading("Your supper moved")}
${paragraph(`${greeting(opts.name)} your ${strong(opts.rotationTitle)} supper has a new date.`)}
${panel(factLines([["Was", opts.oldDateLabel], ["Now", opts.newDateLabel]]))}
${paragraph("Please say again whether you&#39;re going.")}
${button(opts.pageUrl, "Reply", opts.accent)}`,
    ),
  };
}

export function supperCancelledEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  rotationTitle: string;
  dateLabel: string;
  pageUrl: string;
}): RenderedEmail {
  return {
    subject: `${opts.rotationTitle}: your supper on ${opts.dateLabel} is off`,
    html: emailLayout(
      opts.orgName,
      `${heading("Your supper is off")}
${paragraph(`${greeting(opts.name)} the leader deleted ${strong(opts.dateLabel)} from ${strong(opts.rotationTitle)}, so your supper that day is off.`)}
${paragraph("Your other suppers stay as they are.")}
${button(opts.pageUrl, "View my table", opts.accent)}`,
    ),
  };
}

/** A whole rotation was deleted. `notice` is why this person hears; the heading is the title rotationOffPush() gives them. */
export function rotationOffEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  rotationTitle: string;
  notice: "signed_up" | "supper" | "waiting";
  pageUrl: string;
}): RenderedEmail {
  const off = `${greeting(opts.name)} ${strong(opts.rotationTitle)} won&#39;t go ahead`;
  const body = {
    signed_up: `${off}. Your sign-up has been deleted, and there is nothing you need to do.`,
    supper: `${off}, so your suppers still to come are off.`,
    waiting: `${off}, so you&#39;re no longer waiting for a table. There is nothing you need to do.`,
  }[opts.notice];
  return {
    subject: `${opts.rotationTitle} is off`,
    html: emailLayout(
      opts.orgName,
      `${heading(opts.notice === "supper" ? "Your suppers are off" : "Supper club is off")}
${paragraph(body)}
${button(opts.pageUrl, "View Supper club", opts.accent)}`,
    ),
  };
}

/** One block of an announcement, as announcement-format.ts reads it. */
export interface AnnouncementBlock {
  type: "paragraph" | "heading" | "bulletListItem" | "numberedListItem" | "quote";
  level?: 2 | 3;
  start?: number;
  depth: number;
  runs: { text: string; bold?: boolean; italic?: boolean; href?: string }[];
}

// In step with components/editor/BlockContent.css, in the email's own sizes.
const QUOTE_TEXT = `margin:0 0 16px;padding-left:12px;border-left:3px solid ${EMAIL_COLORS.link};font-style:italic;color:${EMAIL_COLORS.muted};`;
const ANNOUNCEMENT_HEADING = {
  2: `font-family:${HEADING_FONT};font-size:25px;line-height:1.25;font-weight:600;color:${EMAIL_COLORS.link};margin:16px 0 8px;`,
  3: `font-family:${HEADING_FONT};font-size:20px;line-height:1.3;font-weight:600;color:${EMAIL_COLORS.ink};margin:16px 0 8px;`,
} as const;
// Nesting deeper than this is drawn no further in, so the text keeps some width.
const INDENTS_MAX = 8;

function announcementRuns(runs: AnnouncementBlock["runs"], isSafeLink: (href: string) => boolean): string {
  let html = "";
  let linked: string | null = null;
  for (const { text, bold, italic, href } of runs) {
    const safe = href !== undefined && isSafeLink(href) ? href : null;
    if (safe !== linked) {
      if (linked !== null) html += "</a>";
      if (safe !== null) {
        html += `<a href="${escapeHtml(safe)}" style="color:${EMAIL_COLORS.link};text-decoration:underline;word-break:break-word;">`;
      }
      linked = safe;
    }
    let words = escapeHtml(text).replace(/\r\n?|\n/g, "<br />");
    if (italic) words = `<em>${words}</em>`;
    if (bold) words = `<strong>${words}</strong>`;
    html += words;
  }
  if (linked !== null) html += "</a>";
  // A blank line keeps its height.
  return html || "&nbsp;";
}

/**
 * An announcement's blocks as markup made of the tags below and no others: every
 * word and address in it is escaped. Lists keep their nesting, each inside the
 * item above it.
 */
function announcementBody(blocks: readonly AnnouncementBlock[], isSafeLink: (href: string) => boolean): string {
  // The open list, and the indent around it, at each depth down to the last block's.
  const levels: { list: "ul" | "ol" | null; indented: boolean }[] = [{ list: null, indented: false }];
  const html: string[] = [];
  const endList = (level: (typeof levels)[number]) => {
    if (level.list) html.push(`</li></${level.list}>`);
    level.list = null;
  };
  const endLevel = () => {
    const level = levels.pop()!;
    endList(level);
    if (level.indented) html.push("</div>");
  };
  for (const { type, level, start, depth, runs } of blocks) {
    while (levels.length > depth + 1) endLevel();
    while (levels.length < depth + 1) {
      // A list item's own indent already holds what is nested in it.
      const indented = levels[levels.length - 1].list === null;
      if (indented) html.push(`<div style="padding-left:${levels.length <= INDENTS_MAX ? 24 : 0}px;">`);
      levels.push({ list: null, indented });
    }
    const here = levels[depth];
    const words = announcementRuns(runs, isSafeLink);
    if (type === "bulletListItem" || type === "numberedListItem") {
      const list = type === "bulletListItem" ? "ul" : "ol";
      if (here.list === list) html.push("</li>");
      else {
        endList(here);
        const from = list === "ol" && Number.isInteger(start) && start !== 1 ? ` start="${start}"` : "";
        const indent = depth < INDENTS_MAX ? "padding-left:28px;" : "padding-left:0;list-style-position:inside;";
        html.push(`<${list}${from} style="margin:0 0 ${depth === 0 ? 16 : 0}px;${indent}">`);
        here.list = list;
      }
      html.push(`<li style="margin:0 0 6px;">${words}`);
      continue;
    }
    endList(here);
    if (type === "heading") {
      const size = level === 3 ? 3 : 2;
      html.push(`<h${size} style="${ANNOUNCEMENT_HEADING[size]}">${words}</h${size}>`);
    } else if (type === "quote") html.push(`<blockquote style="${QUOTE_TEXT}">${words}</blockquote>`);
    else html.push(paragraph(words));
  }
  while (levels.length > 0) endLevel();
  return html.join("\n");
}

export function announcementEmail(opts: {
  orgName: string;
  accent: string;
  name: string | null;
  groupName: string | null;
  title: string;
  blocks: readonly AnnouncementBlock[];
  /** The rule from announcement-format.ts: any other link shows as its words alone. */
  isSafeLink: (href: string) => boolean;
  announcementsUrl: string;
  settingsUrl: string;
}): RenderedEmail {
  const where = opts.groupName ? ` in ${strong(opts.groupName)}` : "";
  return {
    // The title and the group's name are free text, and the subject is a header.
    // deno-lint-ignore no-control-regex
    subject: (opts.groupName ? `${opts.groupName}: ${opts.title}` : opts.title).replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " "),
    html: emailLayout(
      opts.orgName,
      `${heading(opts.title)}
${paragraph(`${greeting(opts.name)} there&#39;s a new announcement${where}.`)}
${opts.blocks.length ? panel(announcementBody(opts.blocks, opts.isSafeLink)) : ""}
${primaryAction(opts.announcementsUrl, "View announcements", opts.accent)}
${stopEmails("Announcements", opts.settingsUrl)}`,
    ),
  };
}

/** To a person whose account got a passkey, their own included, from two42 itself and not their church. */
export function passkeyAddedEmail(opts: { appName: string; accent: string; passkeysUrl: string }): RenderedEmail {
  return {
    subject: "A passkey was added to your two42 account",
    html: emailLayout(
      opts.appName,
      `${heading("A passkey was added")}
${paragraph("A passkey was added to your two42 account. It can be used to sign in as you. If you didn&#39;t add it, delete it in Settings and change your password.")}
${button(opts.passkeysUrl, "Open Settings", opts.accent)}`,
    ),
  };
}
