import { createDemoChurchSettings } from "./churchSettings";

const viewer = { userId: "me", orgId: "o1" } as never;

it("keeps each setting it saves, for the page to read back", async () => {
  const demo = createDemoChurchSettings({ messages: { on: true }, memberEmails: () => [] });
  await demo.saveDirectoryVisibility(viewer, true);
  await demo.saveTimeZone(viewer, "Europe/London");
  await demo.savePrayerRetention(viewer, 24);
  await expect(demo.churchSettings(viewer)).resolves.toMatchObject({ directoryOrgWide: true, timeZone: "Europe/London", prayerRetention: 24 });
});

it("turns the demo's own Messages on and off, and keeps what invite links do", async () => {
  const messages = { on: true };
  const demo = createDemoChurchSettings({ messages, memberEmails: () => [] });
  await demo.saveMessagesEnabled(viewer, false);
  await demo.saveInviteLinkPolicy(viewer, "ask_admin");
  expect(messages.on).toBe(false);
  await expect(demo.churchSettings(viewer)).resolves.toMatchObject({ messagesOn: false, groups: { inviteLinks: "ask_admin" } });
});

it("skips members and anyone already invited, as the web's route does", async () => {
  const demo = createDemoChurchSettings({ messages: { on: true }, memberEmails: () => ["Joined@example.com", null] });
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
  const file = await createDemoChurchSettings({ messages: { on: true }, memberEmails: () => [] }).exportMembers();
  expect(file.ok && file.csv.match(/@[\w.]+/g)?.every((domain) => domain === "@example.com")).toBe(true);
});
