// The monthly open dates for one team: who is pushed, who is emailed, and who
// gets the email after a receipt says no phone got the push.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import type { PushNotice, PushOutcome, UndeliveredPush } from "../_shared/expo-push.ts";
import type { EmailState } from "../_shared/push-first.ts";
import {
  MONTHLY_OPEN_DATES,
  type OpenDatesMember,
  sendTeamOpenDates,
  type Settle,
  settleOpenDates,
} from "../_shared/serving-monthly.ts";

const member = (id: string, over: Partial<OpenDatesMember> = {}): OpenDatesMember => ({
  id,
  first_name: id,
  preferred_name: null,
  email: `${id}@example.com`,
  email_announcements: true,
  role: "member",
  has_login: true,
  ...over,
});

const TEAM = { orgId: "org-a", groupId: "g1", teamId: "t1", teamName: "Greeters", openDates: ["2027-02-07", "2027-02-14"] };

function setup(opts: {
  /** Saved Push choices; a person with no entry has no saved row. */
  choices?: Record<string, boolean>;
  choicesError?: string;
  outcomes?: Record<string, PushOutcome>;
  email?: EmailState;
} = {}) {
  const reads: Array<{ table: string; columns: string; orgId: string; ids: string[] }> = [];
  const pushed: Array<{ orgId: string; toggle: unknown; notices: PushNotice[] }> = [];
  const mailed: Array<{ id: string; dates: readonly string[] }> = [];
  const client = {
    from: (table: "notification_choices") => ({
      select: (columns: string) => ({
        eq: (_column: "org_id", orgId: string) => ({
          in: (_col: "profile_id", ids: string[]) => {
            reads.push({ table, columns, orgId, ids });
            return Promise.resolve(
              opts.choicesError
                ? { data: null, error: { message: opts.choicesError } }
                : {
                  data: ids
                    .filter((id) => opts.choices && id in opts.choices)
                    .map((id) => ({ profile_id: id, push_serving: opts.choices![id] })),
                  error: null,
                },
            );
          },
        }),
      }),
    }),
  };
  const deps = {
    pusher: {
      pushEach: (orgId: string, toggle: null, notices: PushNotice[]) => {
        pushed.push({ orgId, toggle, notices });
        return Promise.resolve(notices.map((n): PushOutcome => opts.outcomes?.[n.profileId] ?? "no_phone"));
      },
    },
    email: (m: OpenDatesMember, dates: readonly string[]) => {
      mailed.push({ id: m.id, dates });
      return Promise.resolve(opts.email ?? "sent");
    },
  };
  const pushedIds = () => pushed.flatMap((call) => call.notices.map((n) => n.profileId));
  const mailedIds = () => mailed.map((m) => m.id);
  return { client, deps, reads, pushed, mailed, pushedIds, mailedIds };
}

Deno.test("a member a push reaches gets no email, and the push opens the team's Serving page", async () => {
  const t = setup({ outcomes: { ann: "reached" } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann")], t.deps);

  assertEquals(t.pushed.length, 1);
  assertEquals(t.pushed[0].orgId, "org-a");
  assertEquals(t.pushed[0].toggle, null);
  assertEquals(t.pushed[0].notices, [{
    profileId: "ann",
    title: "Greeters",
    body: "2 dates still need someone. The next is Sunday, February 7, 2027.",
    data: { kind: "serving", groupId: "g1", teamId: "t1" },
  }]);
  assertEquals(t.mailed, []);
  assertEquals(send.told, 1);
});

Deno.test("the Push choices are read for the team's recipients, inside the church being processed", async () => {
  const t = setup();
  await sendTeamOpenDates(t.client, TEAM, [member("ann"), member("pat", { role: "pending" }), null], t.deps);
  assertEquals(t.reads, [{ table: "notification_choices", columns: "profile_id, push_serving", orgId: "org-a", ids: ["ann"] }]);
});

Deno.test("a member with Push off is not pushed and gets the email", async () => {
  const t = setup({ choices: { ann: false, bob: true }, outcomes: { ann: "reached", bob: "reached" } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann"), member("bob")], t.deps);
  assertEquals(t.pushedIds(), ["bob"]);
  assertEquals(t.mailedIds(), ["ann"]);
  assertEquals(send.told, 2);
});

Deno.test("a member with no saved choices has Push on", async () => {
  const t = setup({ choices: {}, outcomes: { ann: "reached" } });
  await sendTeamOpenDates(t.client, TEAM, [member("ann")], t.deps);
  assertEquals(t.pushedIds(), ["ann"]);
  assertEquals(t.mailedIds(), []);
});

Deno.test("a member without an account gets the email and never a push", async () => {
  const t = setup({ outcomes: { ann: "reached" } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann", { has_login: false })], t.deps);
  assertEquals(t.pushed, []);
  assertEquals(t.mailedIds(), ["ann"]);
  assertEquals(send.told, 1);
});

Deno.test("with Email off or no address, a member with an account gets the push and no email", async () => {
  const t = setup({ outcomes: { ann: "reached", bob: "reached" } });
  const send = await sendTeamOpenDates(
    t.client,
    TEAM,
    [member("ann", { email_announcements: false }), member("bob", { email: null })],
    t.deps,
  );
  assertEquals(t.pushedIds(), ["ann", "bob"]);
  assertEquals(t.mailed, []);
  assertEquals(send.told, 2);
});

Deno.test("with both switches off nothing goes, and the person is not counted", async () => {
  const t = setup({ choices: { ann: false } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann", { email_announcements: false })], t.deps);
  assertEquals(t.pushed, []);
  assertEquals(t.mailed, []);
  assertEquals(send.told, 0);
});

Deno.test("a pending person with an account gets nothing", async () => {
  const t = setup({ outcomes: { pat: "reached" } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("pat", { role: "pending" })], t.deps);
  assertEquals(t.reads, []);
  assertEquals(t.pushed, []);
  assertEquals(t.mailed, []);
  assertEquals(send.told, 0);
});

Deno.test("a member no phone takes the push for gets the email, and is told once", async () => {
  const t = setup({ outcomes: { ann: "refused" } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann")], t.deps);
  assertEquals(t.pushedIds(), ["ann"]);
  assertEquals(t.mailedIds(), ["ann"]);
  assertEquals(send.told, 1);
});

Deno.test("an email that was not sent leaves the person out of the count", async () => {
  const t = setup({ email: "failed" });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann", { has_login: false })], t.deps);
  assertEquals(send.told, 0);
});

Deno.test("when the Push choices cannot be read the team fails with nothing sent", async () => {
  const t = setup({ choicesError: "timeout", outcomes: { ann: "reached" } });
  await assertRejects(
    () => sendTeamOpenDates(t.client, TEAM, [member("ann")], t.deps),
    Error,
    "notification_choices query failed: timeout",
  );
  assertEquals(t.pushed, []);
  assertEquals(t.mailed, []);
});

Deno.test("the push counts every open date, and the email lists only the first few", async () => {
  const openDates = Array.from({ length: MONTHLY_OPEN_DATES + 3 }, (_, i) => `2027-03-${String(i + 1).padStart(2, "0")}`);
  const t = setup({ outcomes: { ann: "reached" } });
  await sendTeamOpenDates(t.client, { ...TEAM, openDates }, [member("ann"), member("bob", { has_login: false })], t.deps);

  assertEquals(t.pushed[0].notices[0].body.startsWith(`${MONTHLY_OPEN_DATES + 3} dates still need someone.`), true);
  assertEquals(t.mailed, [{ id: "bob", dates: openDates.slice(0, MONTHLY_OPEN_DATES) }]);
});

Deno.test("a receipt that says no phone got the push sends that member the email", async () => {
  const t = setup({ outcomes: { ann: "reached", bob: "reached" } });
  const send = await sendTeamOpenDates(t.client, TEAM, [member("ann"), member("bob")], t.deps);
  assertEquals(t.mailed, []);

  const annNotice = t.pushed[0].notices[0];
  const waits: number[] = [];
  let finished = 0;
  await settleOpenDates(
    {
      totals: { sent: 2, failed: 0, unknown: 0, forgotten: 0 },
      finish: () => {
        finished++;
        return Promise.resolve<UndeliveredPush[]>([{ notice: annNotice, outcome: "refused" }]);
      },
    },
    [send.settle],
    () => Promise.resolve(waits.push(1)),
  );

  assertEquals(waits.length, 1);
  assertEquals(finished, 1);
  assertEquals(t.mailedIds(), ["ann"]);
  assertEquals(send.told, 2);
});

Deno.test("every team's late emails go out, and a run that pushed nothing does not wait", async () => {
  const settled: string[] = [];
  const settles: Settle[] = ["t1", "t2"].map((team) => () => Promise.resolve(void settled.push(team)));
  let waited = false;
  await settleOpenDates(
    { totals: { sent: 0, failed: 0, unknown: 0, forgotten: 0 }, finish: () => Promise.resolve([]) },
    settles,
    () => Promise.resolve(void (waited = true)),
  );
  assertEquals(waited, false);
  assertEquals(settled, ["t1", "t2"]);
});

Deno.test("a large team's Push choices are read in batches, and every batch counts", async () => {
  const ids = Array.from({ length: 450 }, (_, i) => `p${i}`);
  const t = setup({ choices: { p449: false }, outcomes: { p449: "reached" } });
  await sendTeamOpenDates(t.client, TEAM, ids.map((id) => member(id)), t.deps);
  assertEquals(t.reads.map((read) => read.ids.length), [200, 200, 50]);
  assertEquals(t.pushedIds().includes("p449"), false);
});
