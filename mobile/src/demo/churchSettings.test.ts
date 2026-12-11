import { createDemoChurchSettings } from "./churchSettings";

const viewer = { userId: "me", orgId: "o1" } as never;

it("keeps each setting it saves, for the page to read back", async () => {
  const demo = createDemoChurchSettings({ memberEmails: () => [] });
  await demo.saveDirectoryVisibility(viewer, true);
  await demo.saveTimeZone(viewer, "Europe/London");
  await demo.savePrayerRetention(viewer, 24);
  await expect(demo.churchSettings(viewer)).resolves.toMatchObject({ directoryOrgWide: true, timeZone: "Europe/London", prayerRetention: 24 });
});

it("starts with Messages off, and keeps it once turned on", async () => {
  const demo = createDemoChurchSettings({ memberEmails: () => [] });
  await expect(demo.churchSettings(viewer)).resolves.toMatchObject({ messagesOn: false });
  await demo.saveMessages(viewer, true);
  await expect(demo.churchSettings(viewer)).resolves.toMatchObject({ messagesOn: true });
});

it("skips members and anyone already invited, as the web's route does", async () => {
  const demo = createDemoChurchSettings({ memberEmails: () => ["Joined@example.com", null] });
  await expect(demo.churchMemberEmails()).resolves.toEqual(new Set(["joined@example.com"]));
  await expect(demo.inviteBulk(["new@example.com", "joined@example.com", "NEW@example.com"])).resolves.toEqual({
    ok: true,
    sent: 1,
    skipped: 1,
    errors: [],
  });
  await expect(demo.inviteBulk(["new@example.com"])).resolves.toMatchObject({ sent: 0, skipped: 1 });
});

it("exports example addresses only", async () => {
  const file = await createDemoChurchSettings({ memberEmails: () => [] }).exportMembers();
  expect(file.ok && file.csv.match(/@[\w.]+/g)?.every((domain) => domain === "@example.com")).toBe(true);
});
