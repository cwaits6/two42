import {
  createRecordsChurch,
  expect,
  journalMark,
  person,
  removeRecordsChurch,
  requestsSince,
  ROCK_ADDRESS,
  ROCK_KEYS,
  runRefreshFunction,
  sql,
  test,
} from "./fixtures/recordsChurch";

// A church admin connects the church's Rock, links the people two42 suggests,
// chooses what is copied and refreshes; then what a linked member sees of the
// details copied, and what a household's primary sees of their spouse's.
// Everything two42 knows of Rock here it read from the fake records server,
// which replays what a seeded Rock answered: the spec writes no connection,
// link or copied value itself. The church is the spec's own and afterAll
// deletes it.
test.describe.configure({ mode: "serial" });

const OSRIC = person("husband");
const WILHELMINA = person("wife");
// The listed mobile number Rock holds for Osric, as two42 shows it.
const CHURCH_MOBILE = "(602) 555-0143";

test.beforeAll(createRecordsChurch);
test.afterAll(() => removeRecordsChurch());

test.describe("the church admin", () => {
  test.use({ as: "admin" });

  test("connects Rock, links the people two42 suggests, chooses what is copied and refreshes", async ({ page }) => {
    const mark = journalMark();
    await page.goto("/admin/settings/church-records");
    await page.getByRole("textbox", { name: "Rock RMS address" }).fill(ROCK_ADDRESS);
    await page.getByRole("textbox", { name: "REST key" }).fill(ROCK_KEYS.read);
    await page.getByRole("button", { name: "Connect Rock RMS" }).click();
    await expect(page.getByText("Rock RMS connected", { exact: true })).toBeVisible();

    // Six people agree on name, email and birthday; two people in Rock share Rowan's name.
    await expect(page.getByText("Ready to link · 6")).toBeVisible();
    await expect(page.getByText("Check first · 1")).toBeVisible();
    const rowan = page.getByRole("listitem").filter({ hasText: "Rowan Marrowby" });
    await expect(rowan.getByText("2 possible matches")).toBeVisible();
    await page.getByRole("button", { name: "Link all 6" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Link 6 people" }).click();
    await expect(page.getByText("Linked · 6")).toBeVisible();
    await expect(page.getByText("Ready to link · 0")).toBeVisible();

    await page.getByRole("group", { name: "Name", exact: true }).getByRole("button", { name: "From them, locked" }).click();
    for (const field of ["Mobile phone", "Anniversary"]) {
      await page.getByRole("group", { name: field, exact: true }).getByRole("button", { name: "From them, member can change" }).click();
    }
    await page.getByRole("button", { name: "Save what two42 copies" }).click();
    await expect(page.getByRole("button", { name: "Save what two42 copies" })).toBeDisabled();
    await page.getByRole("button", { name: "Refresh now" }).click();
    await expect(page.getByText(/Last refreshed/)).toBeVisible();

    // The connection check, the suggestions and the refresh each read the fake Rock.
    const asked = requestsSince(mark);
    for (const path of ["People", "PhoneNumbers", "DefinedValues", "Groups", "GroupMembers", "Locations"]) {
      expect(asked).toContain(`GET /api/${path}`);
    }
    expect(sql(`select phone_mobile from public.profiles where id = '${OSRIC.id}';`)).toBe("+16025550143");
  });

  test("the nightly refresh function reads the same Rock and finds nothing new to copy", async () => {
    const mark = journalMark();
    const summary = await runRefreshFunction();
    expect(summary.connected).toBeGreaterThanOrEqual(1);
    expect(summary.failed).toEqual([]);
    expect(summary.copyFailed).toEqual([]);
    expect(requestsSince(mark)).toContain("GET /api/People");
  });
});

test.describe("a linked member", () => {
  test.use({ as: "husband" });

  test("the one-time notice shows until the member says they've seen it", async ({ page }) => {
    await page.goto("/profile");
    const notice = page.getByRole("region", { name: "Your church filled in some of your details from its records." });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Got it" }).click();
    await expect(notice).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { name: "My profile" })).toBeVisible();
    await expect(notice).toBeHidden();
  });

  test("a locked name is managed by the church and has no field to edit", async ({ page }) => {
    await page.goto("/profile");
    await expect(page.getByText("Managed by your church").first()).toBeVisible();
    await expect(page.getByText(OSRIC.lastName, { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "First name" })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Last name" })).toHaveCount(0);
  });

  test("a mobile number the member changed offers the church's value back", async ({ page }) => {
    await page.goto("/profile");
    const mobile = page.getByRole("textbox", { name: "Mobile phone" });
    await expect(mobile).toHaveValue(CHURCH_MOBILE);
    await mobile.fill("(602) 555-0177");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Changed in two42")).toBeVisible();
    await page.getByRole("button", { name: "Use your church's value" }).click();
    await expect(mobile).toHaveValue(CHURCH_MOBILE);
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Mobile phone" })).toHaveValue(CHURCH_MOBILE);
    await expect(page.getByText("From your church's records")).toBeVisible();
    await expect(page.getByText("Changed in two42")).toHaveCount(0);
  });
});

test.describe("a household's primary editing their linked spouse", () => {
  test.use({ as: "husband" });

  test("sees the spouse's locked name as managed by the church, and where the anniversary came from", async ({ page }) => {
    await page.goto("/profile?tab=household");
    // Rock holds the couple's anniversary on both spouses, and they agree.
    await expect(page.getByRole("combobox", { name: "Anniversary month" })).toContainText("June");
    await expect(page.getByText("From your church's records")).toBeVisible();
    await page.getByRole("button", { name: `Edit ${WILHELMINA.name}` }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("Managed by your church").first()).toBeVisible();
    await expect(sheet.getByRole("textbox", { name: "First name" })).toHaveCount(0);
  });
});
