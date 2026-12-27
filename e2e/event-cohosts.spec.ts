import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/auth";
import { GROUP_B, PERSONAS } from "./fixtures/personas";

// Group B gets two events: a weekly one Leo made, with no permission of his
// own, and a one-off with no maker on record. Zoe leads the group; Isaac
// becomes the weekly event's co-host and stops being one. Nora Newell, a member
// without an account, then co-hosts it until she is linked to Isaac's account.
// Leo then chooses not to show as a host, and Zoe adds an event with that off.
test.describe.configure({ mode: "serial" });

const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "supabase_db_small-group-hub";
const SUNDAY_CLASS = "e0000000-0000-0000-0000-000000000002";
const HOSTED = "e5420000-0000-0000-0000-000000000001";
const UNHOSTED = "e5420000-0000-0000-0000-000000000002";
const NORA_ID = "b0000000-0000-0000-0000-0000000000f7";
const NORA = "Nora Newell";
const ADDED_TITLE = "Trail walk";
const SHOW_AS_HOST = "Show me as a host";
const TOKEN = "e3".repeat(32);
const PHONE = { width: 390, height: 844 };
const { householdPrimary, leadsB, oneGroup, twoGroups } = PERSONAS;

const CLEAR_SQL = `
  delete from public.events where id in ('${HOSTED}', '${UNHOSTED}') or series_id = '${HOSTED}'
    or (group_id = '${GROUP_B}' and title = '${ADDED_TITLE}');
  delete from public.member_without_account_adds where id = '${NORA_ID}';
  delete from auth.users where id = '${NORA_ID}';
`;
const SETUP_SQL = `
  ${CLEAR_SQL}
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode)
    select '${HOSTED}', e.org_id, e.group_id, e.calendar_id, 'Porch supper', now() + interval '3 days',
           now() + interval '3 days 1 hour', p.id, 'weekly', 'never'
    from public.events e join public.profiles p on p.email = '${twoGroups.email}' and p.org_id = e.org_id
    where e.id = '${SUNDAY_CLASS}';
  insert into public.events (id, org_id, group_id, calendar_id, title, start_time, end_time)
    select '${UNHOSTED}', org_id, group_id, calendar_id, 'Work day', now() + interval '4 days', now() + interval '4 days 1 hour'
    from public.events where id = '${SUNDAY_CLASS}';
`;

// Nora in Group B as the weekly event's co-host, and a request to link her to
// Isaac's account whose email has left.
const NORA_SQL = `
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    select '${NORA_ID}', g.org_id, g.id, 'Nora', 'Newell', p.id
    from public.groups g join public.profiles p on p.org_id = g.org_id and p.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
  insert into auth.users (id, email) values ('${NORA_ID}', 'no-login-${NORA_ID}@no-login.invalid');
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    select org_id, id, group_id, '${NORA_ID}' from public.events where id = '${HOSTED}';
  insert into public.member_account_requests (org_id, kind, member_id, group_id, account_id, token_hash, expires_at, armed_at, created_by)
    select g.org_id, 'link', '${NORA_ID}', g.id, a.id, '${createHash("sha256").update(TOKEN).digest("hex")}', now() + interval '7 days', now(), l.id
    from public.groups g
    join public.profiles a on a.org_id = g.org_id and a.email = '${oneGroup.email}'
    join public.profiles l on l.org_id = g.org_id and l.email = '${leadsB.email}'
    where g.id = '${GROUP_B}';
`;

function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

test.beforeAll(() => {
  sql(SETUP_SQL);
});
test.afterAll(() => {
  sql(CLEAR_SQL);
});

const eventUrl = (id: string) => `/g/${GROUP_B}/calendar/${id}`;
/** The second weekly date, so the first keeps answering the series' own link. */
const secondDate = () =>
  sql(`select to_char((start_time + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.events where id = '${HOSTED}'`);
/** The third weekly date, at the event's own time of day in the church's zone. */
const thirdDate = () =>
  sql(`select to_char((((e.start_time at time zone o.timezone) + interval '14 days') at time zone o.timezone) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
       from public.events e join public.organizations o on o.id = e.org_id where e.id = '${HOSTED}'`);
/** The co-host cancels or restores the third date while someone else has its page open. */
const asCoHost = (fn: "event_cancel" | "event_restore") =>
  sql(`begin;
       select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
         from public.profiles where email = '${oneGroup.email}';
       create temp table third on commit drop as
         select ((e.start_time at time zone o.timezone)::date + 14) as day
         from public.events e join public.organizations o on o.id = e.org_id where e.id = '${HOSTED}';
       grant select on third to authenticated;
       set local role authenticated;
       select public.${fn}('${HOSTED}', (select day from third));
       commit;`);
const editButton = (page: Page) => page.getByRole("button", { name: "Edit event" });
const hostNames = (page: Page) =>
  page.getByRole("region", { name: "Hosted by" }).getByRole("listitem").locator("span").allTextContents();

test.describe("the leader of Group B", () => {
  test.use({ persona: "leadsB" });

  test("adds a co-host from the search, and the event names both hosts", async ({ page }) => {
    await page.goto(eventUrl(HOSTED));
    await expect(page.getByRole("heading", { name: "Porch supper" })).toBeVisible();
    expect(await hostNames(page)).toEqual([twoGroups.name]);

    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await page.getByRole("button", { name: "Add co-host" }).click();
    await expect(page.getByRole("button", { name: /^Add (?!co-host|question|cover photo)/ })).toHaveCount(7);
    await expect(page.getByText(/^\d+ more\. Search to find anyone in the group\.$/)).toBeVisible();
    await expect(page.getByRole("button", { name: `Add ${twoGroups.name}` })).toHaveCount(0);
    await page.getByLabel("Search members").fill(oneGroup.name);
    await expect(page.getByText("1 found")).toBeVisible();
    await page.getByRole("button", { name: `Add ${oneGroup.name}` }).click();
    await expect(page.getByRole("button", { name: `Remove ${oneGroup.name}` })).toBeVisible();

    await page.goto(eventUrl(HOSTED));
    await expect(page.getByRole("heading", { name: "Hosted by" })).toBeVisible();
    expect(await hostNames(page)).toEqual([twoGroups.name, oneGroup.name]);
  });

  test("sees no Hosted by on an event with no host on record", async ({ page }) => {
    await page.goto(eventUrl(UNHOSTED));
    await expect(page.getByRole("heading", { name: "Work day" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Hosted by" })).toHaveCount(0);
  });
});

test.describe("the co-host, with no permission", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("has Edit event on that event and not on another", async ({ page }) => {
    await page.goto(eventUrl(HOSTED));
    await expect(editButton(page)).toBeVisible();
    await page.goto(eventUrl(UNHOSTED));
    await expect(page.getByRole("heading", { name: "Work day" })).toBeVisible();
    await expect(editButton(page)).toHaveCount(0);
    expect((await page.goto(`${eventUrl(UNHOSTED)}/edit`))?.status()).toBe(404);
  });

  test("reads the co-hosts without changing them, has no Delete event, and saves the event", async ({ page }) => {
    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await expect(page.getByRole("list", { name: "Co-hosts" }).getByText(oneGroup.name)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add co-host" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete event" })).toHaveCount(0);
    await page.getByLabel("Title").fill("Porch potluck");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "Porch potluck" })).toBeVisible();
  });

  test("saves one date at a new time, whose form points to the whole event", async ({ page }) => {
    const second = secondDate();
    await page.goto(`${eventUrl(HOSTED)}/edit?occurrence=${encodeURIComponent(second)}`);
    await expect(page.getByRole("heading", { name: "Co-hosts" })).toBeVisible();
    await page.getByRole("combobox", { name: "Save changes for" }).click();
    await page.getByRole("option", { name: "This date only" }).click();
    await expect(page.getByRole("heading", { name: "Co-hosts" })).toHaveCount(0);
    await expect(page.getByText("Co-hosts and other event settings are set on the whole event.")).toBeVisible();
    await page.getByLabel("Title").fill("Porch breakfast");
    const day = (await page.getByLabel("Start time").inputValue()).split("T")[0];
    await page.getByLabel("Start time").fill(`${day}T08:00`);
    await page.getByLabel("End time").fill(`${day}T09:30`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL((url) => url.pathname === `/g/${GROUP_B}/calendar`);

    const [date, kept, length] = sql(
      `select id, date_trunc('milliseconds', series_occurrence_date) = '${second}', end_time - start_time
       from public.events where series_id = '${HOSTED}' and title = 'Porch breakfast'`
    ).split("|");
    expect([kept, length]).toEqual(["t", "01:30:00"]);
    await page.goto(eventUrl(date));
    await expect(page.getByText("8:00 AM", { exact: true })).toBeVisible();
    await expect(page.getByText("Until 9:30 AM", { exact: true })).toBeVisible();
    await expect(editButton(page)).toBeVisible();
    expect(await hostNames(page)).toEqual([twoGroups.name, oneGroup.name]);
  });
});

test.describe("the co-host and a cancel, with no permission", () => {
  test.use({ persona: "oneGroup", viewport: PHONE });

  test("cancels one date and restores it from Cancelled events", async ({ page }) => {
    const third = encodeURIComponent(thirdDate());
    await page.goto(`${eventUrl(HOSTED)}/edit?occurrence=${third}`);
    await expect(page.getByRole("button", { name: "Cancel event" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel this date" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel this date" }).click();

    await expect(page.getByRole("heading", { name: "This date is cancelled." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Are you going?" })).toHaveCount(0);
    await expect(editButton(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete event" })).toHaveCount(0);

    await page.goto(`/g/${GROUP_B}/calendar`);
    await page.getByRole("button", { name: "Cancelled events" }).click();
    await expect(page.getByRole("dialog").getByRole("listitem")).toHaveCount(1);
    await page.getByRole("dialog").getByRole("link", { name: /^Porch potluck/ }).click();
    await page.getByRole("button", { name: "Restore this date" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Restore this date" }).click();
    await expect(page.getByRole("heading", { name: "Are you going?" })).toBeVisible();
    await expect(editButton(page)).toBeVisible();
    await page.goto(`/g/${GROUP_B}/calendar`);
    await expect(page.getByRole("button", { name: "Subscribe" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancelled events" })).toHaveCount(0);
  });
});

test.describe("a member who doesn't host the event", () => {
  test.use({ persona: "householdPrimary", viewport: PHONE });

  test("is refused an answer once it is cancelled, can't restore it, and takes it off their own calendar", async ({ page }) => {
    const url = `${eventUrl(HOSTED)}?occurrence=${encodeURIComponent(thirdDate())}`;
    await page.goto(url);
    const going = page.getByRole("button", { name: "Going", exact: true });
    await expect(going).toBeVisible();
    asCoHost("event_cancel");
    await going.click();
    await expect(page.getByRole("heading", { name: "This date is cancelled." })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Restore/ })).toHaveCount(0);
    expect(sql(`select count(*) from public.rsvps r join public.profiles p on p.id = r.user_id
                where r.event_id = '${HOSTED}' and p.email = '${householdPrimary.email}'`)).toBe("0");

    const cancelledCards = page.getByText("Cancelled", { exact: true });
    await page.goto(`/g/${GROUP_B}/calendar`);
    await expect(cancelledCards).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Cancelled events" })).toHaveCount(0);

    await page.goto(url);
    await page.getByRole("button", { name: "Remove from my calendar" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("You removed this from your calendar.")).toBeVisible();
    await page.goto(`/g/${GROUP_B}/calendar`);
    await expect(page.getByRole("link", { name: /Porch potluck/ }).first()).toBeVisible();
    await expect(cancelledCards).toHaveCount(0);

    asCoHost("event_restore");
    await page.goto(url);
    await expect(going).toBeVisible();
  });
});

test.describe("the member who made the event, with no permission", () => {
  test.use({ persona: "twoGroups" });

  test("removes the co-host, and can delete the event", async ({ page }) => {
    await page.goto(eventUrl(HOSTED));
    await expect(editButton(page)).toBeVisible();
    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await expect(page.getByRole("button", { name: "Delete event" })).toBeVisible();
    await page.getByRole("button", { name: `Remove ${oneGroup.name}` }).click();
    await expect(page.getByRole("button", { name: `Remove ${oneGroup.name}` })).toHaveCount(0);
  });
});

test.describe("the removed co-host", () => {
  test.use({ persona: "oneGroup" });

  test("has no Edit event on the next page load", async ({ page }) => {
    await page.goto(eventUrl(HOSTED));
    await expect(page.getByRole("heading", { name: "Porch potluck" })).toBeVisible();
    await expect(editButton(page)).toHaveCount(0);
    expect(await hostNames(page)).toEqual([twoGroups.name]);
  });
});

test.describe("an account a co-host without an account is linked to", () => {
  test.use({ persona: "oneGroup" });

  test.beforeAll(() => {
    sql(NORA_SQL);
  });

  test("is no host of the event until they confirm", async ({ page }) => {
    await page.goto(`/link-account/${TOKEN}`);
    await expect(page.getByRole("button", { name: "Link to my account" })).toBeVisible();
    await page.goto(eventUrl(HOSTED));
    await expect(page.getByRole("heading", { name: "Porch potluck" })).toBeVisible();
    expect(await hostNames(page)).toEqual([twoGroups.name, NORA]);
    await expect(editButton(page)).toHaveCount(0);
  });

  test("takes the member's place under Hosted by, on every date", async ({ page }) => {
    await page.goto(`/link-account/${TOKEN}`);
    await page.getByRole("button", { name: "Link to my account" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/link-account"));

    for (const url of [eventUrl(HOSTED), `${eventUrl(HOSTED)}?occurrence=${encodeURIComponent(secondDate())}`]) {
      await page.goto(url);
      await expect(page.getByRole("heading", { name: "Hosted by" })).toBeVisible();
      expect(await hostNames(page)).toEqual([twoGroups.name, oneGroup.name]);
      await expect(editButton(page)).toBeVisible();
    }
  });

  test("saves the event, and has no Delete event and no way to change its co-hosts", async ({ page }) => {
    await page.goto(`${eventUrl(HOSTED)}/edit`);
    const coHosts = page.getByRole("list", { name: "Co-hosts" });
    await expect(coHosts.getByRole("listitem")).toHaveCount(1);
    await expect(coHosts.getByText(oneGroup.name)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add co-host" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete event" })).toHaveCount(0);
    await page.getByLabel("Title").fill("Porch dinner");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "Porch dinner" })).toBeVisible();
  });
});

const hostSwitch = (page: Page) => page.getByRole("switch", { name: SHOW_AS_HOST });
/** The Going list under "Who's coming". */
const going = (page: Page) => page.getByRole("list", { name: /^Going/ });
const hostedBy = (page: Page) => page.getByRole("heading", { name: "Hosted by" });
/** The date the co-host saved on its own. */
const dateSavedAlone = () => sql(`select id from public.events where series_id = '${HOSTED}' and title = 'Porch breakfast'`);
const makerShown = () => sql(`select show_maker_as_host from public.events where id = '${HOSTED}'`);

test.describe("the member who made the event and Show me as a host", () => {
  test.use({ persona: "twoGroups" });

  test("turns it off, and every date names only the co-host", async ({ page }) => {
    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await expect(hostSwitch(page)).toBeChecked();
    await expect(
      page.getByText("Turn this off to leave your name out of Hosted by. You can still edit the event and see every answer."),
    ).toBeVisible();
    await hostSwitch(page).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "Porch dinner" })).toBeVisible();
    expect(makerShown()).toBe("f");

    const third = `${eventUrl(HOSTED)}?occurrence=${encodeURIComponent(thirdDate())}`;
    for (const url of [eventUrl(HOSTED), third, eventUrl(dateSavedAlone())]) {
      await page.goto(url);
      await expect(hostedBy(page)).toBeVisible();
      expect(await hostNames(page)).toEqual([oneGroup.name]);
    }
  });

  test("still edits and deletes the event and changes its co-hosts, and their own answer still shows", async ({ page }) => {
    await page.goto(eventUrl(HOSTED));
    await expect(editButton(page)).toBeVisible();
    await page.getByRole("button", { name: "Going", exact: true }).click();
    await expect(going(page).getByText(twoGroups.name)).toBeVisible();
    expect(await hostNames(page)).toEqual([oneGroup.name]);

    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await expect(hostSwitch(page)).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Delete event" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add co-host" })).toBeVisible();
    await expect(page.getByRole("button", { name: `Remove ${oneGroup.name}` })).toBeVisible();
  });

  test("has the switch for Every date and the whole-event line for This date only, which leaves it as it was", async ({ page }) => {
    await page.goto(`${eventUrl(HOSTED)}/edit?occurrence=${encodeURIComponent(thirdDate())}`);
    await expect(hostSwitch(page)).not.toBeChecked();
    await hostSwitch(page).click();
    await page.getByRole("combobox", { name: "Save changes for" }).click();
    await page.getByRole("option", { name: "This date only" }).click();
    await expect(hostSwitch(page)).toHaveCount(0);
    await expect(page.getByText("Co-hosts and other event settings are set on the whole event.")).toBeVisible();
    await page.getByLabel("Title").fill("Porch brunch");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL((url) => url.pathname === `/g/${GROUP_B}/calendar`);
    expect(makerShown()).toBe("f");

    await page.goto(`${eventUrl(dateSavedAlone())}/edit`);
    await expect(page.getByText("Co-hosts and other event settings are set on the whole event.")).toBeVisible();
    await expect(hostSwitch(page)).toHaveCount(0);
  });
});

test.describe("the group's leader and the co-host, who did not make the event", () => {
  for (const persona of ["leadsB", "oneGroup"] as const) {
    test.describe(persona, () => {
      test.use({ persona, viewport: PHONE });

      test("has no switch, and a save of theirs leaves the maker out of Hosted by", async ({ page }) => {
        await page.goto(`${eventUrl(HOSTED)}/edit`);
        await expect(page.getByRole("heading", { name: "Co-hosts" })).toBeVisible();
        await expect(hostSwitch(page)).toHaveCount(0);
        await expect(page.getByText(SHOW_AS_HOST)).toHaveCount(0);
        const title = persona === "leadsB" ? "Porch lunch" : "Porch tea";
        await page.getByLabel("Title").fill(title);
        await page.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByRole("heading", { name: title })).toBeVisible();
        expect(await hostNames(page)).toEqual([oneGroup.name]);
        expect(makerShown()).toBe("f");
      });
    });
  }
});

test.describe("the member who made the event, at a phone's width", () => {
  test.use({ persona: "twoGroups", viewport: PHONE });

  test("turns it on again and is named first", async ({ page }) => {
    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await hostSwitch(page).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(hostedBy(page)).toBeVisible();
    expect(await hostNames(page)).toEqual([twoGroups.name, oneGroup.name]);
  });

  test("turns it off with no co-host left, and the event has no Hosted by", async ({ page }) => {
    await page.goto(`${eventUrl(HOSTED)}/edit`);
    await page.getByRole("button", { name: `Remove ${oneGroup.name}` }).click();
    await expect(page.getByRole("button", { name: `Remove ${oneGroup.name}` })).toHaveCount(0);
    await hostSwitch(page).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "Porch tea" })).toBeVisible();
    await expect(hostedBy(page)).toHaveCount(0);
    await expect(going(page).getByText(twoGroups.name)).toBeVisible();
    await expect(editButton(page)).toBeVisible();
  });
});

test.describe("the group's leader adding an event", () => {
  test.use({ persona: "leadsB" });

  test("has the switch on, and an event added with it off has no Hosted by", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/calendar/new`);
    await expect(hostSwitch(page)).toBeChecked();
    await page.getByLabel("Title").fill(ADDED_TITLE);
    await hostSwitch(page).click();
    await page.getByRole("button", { name: "Save event" }).click();
    await expect(page.getByRole("heading", { name: ADDED_TITLE })).toBeVisible();
    await expect(hostedBy(page)).toHaveCount(0);
    await expect(editButton(page)).toBeVisible();
  });

  test("is named on one added with it on", async ({ page }) => {
    await page.goto(`/g/${GROUP_B}/calendar/new`);
    await page.getByLabel("Title").fill(ADDED_TITLE);
    await page.getByRole("button", { name: "Save event" }).click();
    await expect(page.getByRole("heading", { name: ADDED_TITLE })).toBeVisible();
    expect(await hostNames(page)).toEqual([leadsB.name]);
  });
});
