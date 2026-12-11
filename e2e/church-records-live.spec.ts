import {
  CHURCH_ORG,
  connectRock,
  createRecordsChurch,
  expect,
  journalMark,
  linkSuggested,
  openAsChurch,
  person,
  refreshNow,
  removeRecordsChurch,
  requestsSince,
  ROCK_ADDRESS,
  saveFields,
  sql,
  test,
} from "./fixtures/recordsChurch";

// What a church admin is told before switching to showing details live, and
// what a member then sees in the directory. The details are read from the fake
// records server, which replays what a seeded Rock answered, each time the
// directory asks: the spec writes no connection, link or copied value itself.
// beforeAll connects and links the church's people through the app's routes
// and copies their birthdays once. The church is the spec's own and afterAll
// deletes it.
test.describe.configure({ mode: "serial" });

const OSRIC = person("husband");
const HENRIETTA = person("stayed");
const birthdayOf = (id: string) =>
  sql(`select concat_ws('/', birth_month, birth_day, birth_year) from public.profiles where id = '${id}';`);

test.beforeAll(async ({ browser, baseURL }) => {
  await createRecordsChurch();
  const { context } = await openAsChurch(browser, baseURL!, "admin");
  try {
    await connectRock(context.request);
    await linkSuggested(context.request);
    // Once linked, Henrietta's birthday in two42 differs from Rock's, so it is hers and not the church's.
    sql(`update public.profiles set birth_month = 1, birth_day = 1, birth_year = null where id = '${HENRIETTA.id}';`);
    await saveFields(context.request, { birthday: "member" });
    await refreshNow(context.request);
  } finally {
    await context.close();
  }
});

test.afterAll(() => removeRecordsChurch());

test.describe("a church admin switching from copy to live", () => {
  test.use({ as: "admin" });

  test("is told how many copied details go, and the one a member changed stays", async ({ page }) => {
    const henriettasBirthday = birthdayOf(HENRIETTA.id);
    expect(birthdayOf(OSRIC.id)).toBe("3/14/1981");

    await page.goto("/admin/settings/church-records");
    const card = page.getByText("How two42 uses your church's records").locator("xpath=ancestor::*[@data-slot='card'][1]");
    await expect(card.getByText(/copied from Rock RMS into two42/)).toBeVisible();
    await card.getByRole("button", { name: "Live from your church's records" }).click();
    const dialog = page.getByRole("dialog");
    // Five linked people's birthdays are still the church's; Henrietta's is her own.
    await expect(dialog.getByText("This removes 5 details copied from your church's records.", { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: "Remove and switch" }).click();
    await expect(card.getByText(/never stored in two42/)).toBeVisible();

    expect(sql(`select mode from public.records_org_settings where org_id = '${CHURCH_ORG}';`)).toBe("live");
    expect(birthdayOf(OSRIC.id)).toBe("");
    expect(birthdayOf(HENRIETTA.id)).toBe(henriettasBirthday);
  });
});

test.describe("a member, in a church that shows details live", () => {
  test.use({ as: "husband" });

  test("sees their birthday from the church's records, on their card and in Birthdays, and may hide it", async ({ page }) => {
    const mark = journalMark();
    let asked = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/directory/live") asked++;
    });
    await page.goto(`/directory?person=${OSRIC.id}`);
    // Rock's birthday for Osric; two42 holds none since the switch.
    await expect(page.getByText("Birthday — March 14")).toBeVisible();
    await expect(page.getByRole("button", { name: "Don't show" })).toBeVisible();
    await page.getByRole("link", { name: "Birthdays" }).click();
    const march = page.getByRole("heading", { name: /^March/ }).locator("xpath=..");
    await expect(march.getByText(OSRIC.name)).toBeVisible();
    expect(asked).toBe(1);
    expect(requestsSince(mark)).toContain("GET /api/People");
  });

  test("when the records can't be reached, the directory still loads and says the detail isn't available", async ({ page }) => {
    // A name the address check refuses, as it would any host that isn't the church's public address.
    sql(`update public.records_connections set base_url = 'https://unreachable.records-fake.test' where org_id = '${CHURCH_ORG}';`);
    try {
      await page.goto(`/directory?person=${OSRIC.id}`);
      await expect(page.getByText("Birthday — Not available right now")).toBeVisible();
      await page.getByRole("link", { name: "Birthdays" }).click();
      await expect(page.getByText("Birthdays from your church's records: Not available right now")).toBeVisible();
      // Henrietta's birthday is her own in two42, so it shows as ever.
      const list = page.getByRole("main");
      await expect(list.getByText(HENRIETTA.name)).toBeVisible();
      await expect(list.getByText(OSRIC.name)).toHaveCount(0);
    } finally {
      sql(`update public.records_connections set base_url = '${ROCK_ADDRESS}' where org_id = '${CHURCH_ORG}';`);
    }
  });

  test("when two42 can't load the details either, says so rather than showing none", async ({ page }) => {
    await page.route("**/api/directory/live", (route) => route.fulfill({ status: 500, json: { error: "x" } }));
    await page.goto(`/directory?person=${OSRIC.id}`);
    await expect(page.getByText("Details from your church's records: Not available right now")).toBeVisible();
    await page.getByRole("link", { name: "Birthdays" }).click();
    await expect(page.getByText("Birthdays from your church's records: Not available right now")).toBeVisible();
  });
});
