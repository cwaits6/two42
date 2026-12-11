import {
  type ChurchPersonKey,
  connectRock,
  createRecordsChurch,
  expect,
  journalMark,
  linkSuggested,
  LINKED_HOUSEHOLD_ID,
  openAsChurch,
  refreshNow,
  removeRecordsChurch,
  requestsSince,
  rockId,
  runRefreshFunction,
  sql,
  test,
  CHURCH_ORG,
} from "./fixtures/recordsChurch";

// What the church admin sees of the households two42 suggests from Rock's
// families, and who sees the children Rock lists for a household once it is
// confirmed. The families, their members and the children are read from the
// fake records server, which replays what a seeded Rock answered: the spec
// writes no link or suggestion itself. beforeAll connects and links the
// church's people through the app's routes and refreshes once. The church is
// the spec's own and afterAll deletes it.
test.describe.configure({ mode: "serial" });

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const SUGGESTED = "Suggested from your church's records";
// The Quillfeather family's children in Rock.
const TOBIN = rockId("coupleChildA");
const MARIGOLD = rockId("coupleChildB");

test.beforeAll(async ({ browser, baseURL }) => {
  await createRecordsChurch();
  const { context } = await openAsChurch(browser, baseURL!, "admin");
  try {
    await connectRock(context.request);
    await linkSuggested(context.request);
    await refreshNow(context.request);
  } finally {
    await context.close();
  }
});

test.afterAll(() => removeRecordsChurch());

for (const viewport of [PHONE, DESKTOP]) {
  test.describe(`the church admin at ${viewport.width} wide`, () => {
    test.use({ as: "admin", viewport });

    test("sees the households Rock's families suggest, named from two42, and the children switch off", async ({ page }) => {
      await page.goto("/admin/settings/church-records");
      await page.getByRole("tab", { name: "Households" }).click();
      const panel = page.getByRole("tabpanel", { name: "Households" });
      await expect(panel.getByRole("switch", { name: "Suggest children" })).not.toBeChecked();
      // Three families whose people already share a household, and one person Rock has in another family.
      await expect(panel.getByText("Ready to confirm · 3")).toBeVisible();
      await expect(panel.getByText("Check first · 1")).toBeVisible();
      await expect(
        panel.getByText("Your church's records list Percival Wrenfield in one family. Put them in the Larkspire household?"),
      ).toBeVisible();
      await expect(panel.getByText("In the Wrenfield household · moves · as Other")).toBeVisible();
      await panel.getByRole("button", { name: "Review list" }).click();
      await expect(panel.getByText(/is in the Quillfeather household\. Link it/)).toBeVisible();
    });
  });
}

test.describe("the church admin", () => {
  test.use({ as: "admin" });

  test("confirms the households that are ready and turns on suggested children, which the next refresh reads from Rock", async ({ page }) => {
    await page.goto("/admin/settings/church-records");
    await page.getByRole("tab", { name: "Households" }).click();
    const panel = page.getByRole("tabpanel", { name: "Households" });
    await panel.getByRole("button", { name: "Confirm all 3" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Confirm/ }).click();
    await expect(panel.getByText("Ready to confirm · 0")).toBeVisible();
    await page.getByRole("switch", { name: "Suggest children" }).click();
    await expect(page.getByRole("switch", { name: "Suggest children" })).toBeChecked();

    const mark = journalMark();
    await page.getByRole("tab", { name: "People" }).click();
    await page.getByRole("button", { name: "Refresh now" }).click();
    await expect(page.getByText("Refreshed.", { exact: false }).first()).toBeVisible();
    expect(requestsSince(mark)).toContain("GET /api/GroupMembers");
    expect(
      sql(`select string_agg(external_person_id, ',' order by external_person_id) from public.records_child_suggestions
            where org_id = '${CHURCH_ORG}' and family_id = '${LINKED_HOUSEHOLD_ID}';`),
    ).toBe([TOBIN, MARIGOLD].sort().join(","));
  });
});

for (const viewport of [PHONE, DESKTOP]) {
  for (const who of ["husband", "wife"] as const satisfies readonly ChurchPersonKey[]) {
    test.describe(`the household's ${who === "wife" ? "spouse" : "primary"} at ${viewport.width} wide`, () => {
      test.use({ as: who, viewport });

      test("sees the children suggested for their household, with no birth year", async ({ page }) => {
        await page.goto("/profile?tab=household");
        const card = page.locator("[data-slot=card]", { has: page.getByRole("heading", { name: SUGGESTED }) });
        await expect(card.getByText("Tobin Quillfeather")).toBeVisible();
        await expect(card.getByText("Marigold Quillfeather")).toBeVisible();
        await expect(card.getByText("Birthday May 9")).toBeVisible();
        await expect(card.getByText("Birthday September 27")).toBeVisible();
        await expect(card.getByRole("button", { name: "Add to household" })).toHaveCount(2);
      });
    });
  }
}

test.describe("someone in another household", () => {
  test.use({ as: "stayed" });

  test("sees no suggested children", async ({ page }) => {
    await page.goto("/profile?tab=household");
    await expect(page.getByRole("heading", { name: "Household details" })).toBeVisible();
    await expect(page.getByRole("heading", { name: SUGGESTED })).toHaveCount(0);
    await expect(page.getByText("Tobin Quillfeather")).toHaveCount(0);
  });
});

test.describe("with the children switch off", () => {
  test.use({ as: "husband" });

  test("the household's primary sees no suggested child, even one still stored", async ({ page }) => {
    sql(`update public.records_org_settings set suggest_children = false where org_id = '${CHURCH_ORG}';`);
    try {
      await page.goto("/profile?tab=household");
      await expect(page.getByRole("heading", { name: "Household details" })).toBeVisible();
      await expect(page.getByRole("heading", { name: SUGGESTED })).toHaveCount(0);
      await expect(page.getByText("Tobin Quillfeather")).toHaveCount(0);
    } finally {
      sql(`update public.records_org_settings set suggest_children = true where org_id = '${CHURCH_ORG}';`);
    }
  });
});

test.describe("the household's primary on a phone", () => {
  test.use({ as: "husband", viewport: PHONE });

  test("adds a suggested child, who joins the household without a birth year and isn't suggested again", async ({ page }) => {
    await page.goto("/profile?tab=household");
    const tobin = page.getByRole("listitem").filter({ hasText: "Tobin Quillfeather" });
    await tobin.getByRole("button", { name: "Add to household" }).click();
    await expect(page.getByText("Added Tobin to your household.")).toBeVisible();
    const others = page.locator("[data-slot=card]", { has: page.getByRole("heading", { name: "Others in your household" }) });
    await expect(others.getByText("Tobin Quillfeather")).toBeVisible();
    expect(
      sql(`select coalesce(birth_year::text, 'none') from public.family_members
            where id = (select family_member_id from public.records_child_suggestions
                         where org_id = '${CHURCH_ORG}' and external_person_id = '${TOBIN}');`),
    ).toBe("none");
    await page.reload();
    const card = page.locator("[data-slot=card]", { has: page.getByRole("heading", { name: SUGGESTED }) });
    await expect(card.getByText("Marigold Quillfeather")).toBeVisible();
    await expect(card.getByText("Tobin Quillfeather")).toHaveCount(0);
  });

  test("the nightly refresh function then fetches the added child's photo from Rock", async () => {
    const mark = journalMark();
    const summary = await runRefreshFunction();
    expect(summary.failed).toEqual([]);
    expect(requestsSince(mark)).toContain("GET /GetImage.ashx");
    expect(
      sql(`select count(*) from public.family_members
            where org_id = '${CHURCH_ORG}' and first_name = 'Tobin' and avatar_url like '%records-photo.jpg%';`),
    ).toBe("1");
  });
});

test.describe("the household's spouse at desktop width", () => {
  test.use({ as: "wife", viewport: DESKTOP });

  test("dismisses a suggested child, who is never suggested again", async ({ page }) => {
    await page.goto("/profile?tab=household");
    const marigold = page.getByRole("listitem").filter({ hasText: "Marigold Quillfeather" });
    await marigold.getByRole("button", { name: "Dismiss" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByText("Dismissed. Marigold won't be suggested again.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Household details" })).toBeVisible();
    await expect(page.getByText("Marigold Quillfeather")).toHaveCount(0);
    expect(
      sql(`select state from public.records_child_suggestions
            where org_id = '${CHURCH_ORG}' and external_person_id = '${MARIGOLD}';`),
    ).toBe("dismissed");
  });
});
