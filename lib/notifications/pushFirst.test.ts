import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushNotice, PushOutcome, UndeliveredPush } from "@/supabase/functions/_shared/expo-push";
import type { PushFirstPerson } from "@/supabase/functions/_shared/push-first";

const service = vi.hoisted(() => ({ client: { service: true }, made: 0 }));
const expo = vi.hoisted(() => ({
  built: [] as { client: unknown; options: { accessToken?: string; remainingMs: () => number } }[],
  pusher: null as unknown,
}));

vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => {
    service.made++;
    return service.client;
  },
}));
vi.mock("@/supabase/functions/_shared/expo-push", () => ({
  createExpoPusher: (client: unknown, options: { accessToken?: string; remainingMs: () => number }) => {
    expo.built.push({ client, options });
    return expo.pusher;
  },
}));

const { pushChoiceOff, sendPushFirst } = await import("./pushFirst");

const onPushError = vi.fn();

const notice = (profileId: string): PushNotice => ({
  profileId,
  title: "Greeters",
  body: "Body.",
  data: { kind: "serving", groupId: "g1", teamId: "t1" },
});

function fakePusher(outcomes: Record<string, PushOutcome> | "throws", late: Record<string, UndeliveredPush["outcome"]> = {}) {
  const pushed: { orgId: string; notices: PushNotice[] }[] = [];
  return {
    pushed,
    finished: vi.fn(),
    pushEach: async (orgId: string, _toggle: null, notices: PushNotice[]): Promise<PushOutcome[]> => {
      if (outcomes === "throws") throw new Error("push_devices query failed");
      pushed.push({ orgId, notices });
      return notices.map((n) => outcomes[n.profileId] ?? "no_phone");
    },
    async finish(): Promise<UndeliveredPush[]> {
      this.finished();
      return pushed.flatMap(({ notices }) =>
        notices.flatMap((n) => (late[n.profileId] ? [{ notice: n, outcome: late[n.profileId] }] : [])),
      );
    },
  };
}

function people() {
  const mailed: string[] = [];
  const person = (profileId: string, takes: { push?: boolean; email?: boolean }): PushFirstPerson => ({
    profileId,
    push: takes.push ? notice(profileId) : null,
    email: takes.email
      ? async () => {
          mailed.push(profileId);
          return "sent";
        }
      : null,
  });
  return { mailed, person };
}

beforeEach(() => {
  service.made = 0;
  expo.built = [];
  expo.pusher = null;
  onPushError.mockReset();
  vi.unstubAllEnvs();
});

describe("pushChoiceOff", () => {
  function choicesClient(answer: (ids: string[]) => { data: { profile_id: string }[] | null; error: unknown }) {
    const reads: { table: string; filters: [string, unknown][]; ids: string[] }[] = [];
    const client = {
      from(table: string) {
        const read = { table, filters: [] as [string, unknown][], ids: [] as string[] };
        reads.push(read);
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            read.filters.push([column, value]);
            return chain;
          },
          in: async (_column: string, ids: string[]) => {
            read.ids = ids;
            return answer(ids);
          },
        };
        return chain;
      },
    };
    return { client: client as never, reads };
  }

  it("reads only the church it was given, and only the choice asked for", async () => {
    const { client, reads } = choicesClient(() => ({ data: [{ profile_id: "ben" }], error: null }));
    const off = await pushChoiceOff(client, "org-a", ["ada", "ben"], "push_serving");
    expect([...off]).toEqual(["ben"]);
    expect(reads).toEqual([
      { table: "notification_choices", filters: [["org_id", "org-a"], ["push_serving", false]], ids: ["ada", "ben"] },
    ]);

    const supper = choicesClient(() => ({ data: [], error: null }));
    await pushChoiceOff(supper.client, "org-b", ["ada"], "push_supper_club");
    expect(supper.reads[0].filters).toEqual([["org_id", "org-b"], ["push_supper_club", false]]);
  });

  it("asks in parts of 200, each inside the church", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `p${i}`);
    const { client, reads } = choicesClient((part) => ({ data: [{ profile_id: part[0] }], error: null }));
    const off = await pushChoiceOff(client, "org-a", ids, "push_serving");
    expect(reads.map((read) => read.ids.length)).toEqual([200, 200, 50]);
    expect(reads.every((read) => read.filters[0][1] === "org-a")).toBe(true);
    expect([...off]).toEqual(["p0", "p200", "p400"]);
  });

  it("reads nothing for nobody", async () => {
    const { client, reads } = choicesClient(() => ({ data: [], error: null }));
    expect((await pushChoiceOff(client, "org-a", [], "push_serving")).size).toBe(0);
    expect(reads).toEqual([]);
  });

  it("throws when the choices can't be read, so nobody is pushed against a choice that is off", async () => {
    const { client } = choicesClient(() => ({ data: null, error: { code: "57014" } }));
    await expect(pushChoiceOff(client, "org-a", ["ada"], "push_serving")).rejects.toThrow("Failed to load the Push choices");
  });
});

describe("sendPushFirst", () => {
  it("sends no email to a person a push reaches, and the email to one whose push is unknown", async () => {
    const { mailed, person } = people();
    const pusher = fakePusher({ ada: "reached", ben: "unknown" });
    const { result } = await sendPushFirst(
      "org-a",
      [person("ada", { push: true, email: true }), person("ben", { push: true, email: true }), person("cat", { email: true })],
      { onPushError, pusher },
    );
    expect(pusher.pushed).toEqual([{ orgId: "org-a", notices: [notice("ada"), notice("ben")] }]);
    expect(mailed).toEqual(["ben", "cat"]);
    expect(result).toEqual({ told: 3, queued: 0, missed: 0, unconfirmed: 0 });
    expect(service.made).toBe(0);
  });

  it("builds no pusher and opens no service client when nobody may get a push", async () => {
    const { mailed, person } = people();
    const sleep = vi.fn(async () => {});
    const { result, followUp } = await sendPushFirst("org-a", [person("ada", { email: true })], { onPushError, sleep });
    await followUp();
    expect(service.made).toBe(0);
    expect(expo.built).toEqual([]);
    expect(mailed).toEqual(["ada"]);
    expect(result.told).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("gives the pushes until the answer is due, then the follow-up until the stop", async () => {
    vi.stubEnv("EXPO_ACCESS_TOKEN", "expo-token");
    const { person } = people();
    const pusher = fakePusher({ ada: "reached" });
    expo.pusher = pusher;
    let clock = 1_000;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const { followUp } = await sendPushFirst("org-a", [person("ada", { push: true })], {
      onPushError,
      answerByMs: 30_000,
      stopByMs: 50_000,
      now: () => clock,
      sleep,
    });
    expect(service.made).toBe(1);
    expect(expo.built).toHaveLength(1);
    expect(expo.built[0].client).toBe(service.client);
    expect(expo.built[0].options.accessToken).toBe("expo-token");
    const { remainingMs } = expo.built[0].options;
    expect(remainingMs()).toBe(30_000);
    clock += 12_000;
    expect(remainingMs()).toBe(18_000);

    await followUp();
    // A receipt is written some seconds after the push is taken.
    expect(sleep).toHaveBeenCalledExactlyOnceWith(5_000);
    expect(pusher.finished).toHaveBeenCalledOnce();
    expect(remainingMs()).toBe(50_000 - 17_000);
  });

  it("answers in 40 seconds and stops in 55 unless told otherwise", async () => {
    const { person } = people();
    expo.pusher = fakePusher({});
    const clock = 0;
    const { followUp } = await sendPushFirst("org-a", [person("ada", { push: true })], {
      onPushError,
      now: () => clock,
      sleep: async () => {},
    });
    expect(expo.built[0].options.remainingMs()).toBe(40_000);
    await followUp();
    expect(expo.built[0].options.remainingMs()).toBe(55_000);
  });

  it("does not wait for receipts when no push was taken", async () => {
    const { person } = people();
    const pusher = fakePusher({ ada: "no_phone" });
    const sleep = vi.fn(async () => {});
    const { followUp } = await sendPushFirst("org-a", [person("ada", { push: true, email: true })], { onPushError, pusher, sleep });
    await followUp();
    expect(sleep).not.toHaveBeenCalled();
    expect(pusher.finished).toHaveBeenCalledOnce();
  });

  it("emails, in the follow-up, a person whose receipt says no phone got the push, and changes no number", async () => {
    const { mailed, person } = people();
    const pusher = fakePusher({ ada: "reached", ben: "reached", cat: "reached" }, { ada: "refused", cat: "refused" });
    const { result, followUp } = await sendPushFirst(
      "org-a",
      [person("ada", { push: true, email: true }), person("ben", { push: true, email: true }), person("cat", { push: true })],
      { onPushError, pusher, sleep: async () => {} },
    );
    expect(mailed).toEqual([]);
    const shown = { ...result };
    await followUp();
    expect(mailed).toEqual(["ada"]);
    expect(result).toEqual(shown);
  });

  it("tells the caller once when the phones can't be read, and still sends the emails", async () => {
    const { mailed, person } = people();
    const { result } = await sendPushFirst(
      "org-a",
      [person("ada", { push: true, email: true }), person("ben", { push: true })],
      { onPushError, pusher: fakePusher("throws") },
    );
    expect(mailed).toEqual(["ada"]);
    expect(result).toEqual({ told: 1, queued: 0, missed: 1, unconfirmed: 0 });
    expect(onPushError).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
  });
});
