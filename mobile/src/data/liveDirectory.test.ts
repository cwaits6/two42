import { LIVE_UNAVAILABLE } from "@/shared/livePlan";

import { createLiveDirectory } from "./liveDirectory";
import { ok, recordingClient, refused, respond, SIGN_IN_PAGE } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const OFF = { mode: "off" };
const LIVE = {
  mode: "live",
  unavailable: false,
  people: { u1: { birthday: { state: "shown", value: { month: 4, day: 4 } } } },
  households: { h1: { address: { state: "unavailable" }, anniversary: { state: "hidden" } } },
  children: { c1: { grade: { state: "empty" } } },
  canHide: { person: "u1", household: "h1" },
};

describe("the directory's live details", () => {
  it("asks the web app as the member and passes its answer through", async () => {
    const fetchMock = respond(200, LIVE);
    const { client } = recordingClient({});
    await expect(createLiveDirectory(client).read(viewer)).resolves.toEqual(LIVE);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/directory\/live$/);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("is off for a church that shows nothing live", async () => {
    respond(200, OFF);
    await expect(createLiveDirectory(recordingClient({}).client).read(viewer)).resolves.toEqual(OFF);
  });

  const failures: [string, () => void, string | null][] = [
    ["a refusal", () => respond(401, { error: "Unauthorized" }), "token"],
    ["a server failure", () => respond(500, {}), "token"],
    ["the sign-in page", () => respond(200, SIGN_IN_PAGE, "text/html"), "token"],
    ["a body of the wrong shape", () => respond(200, { mode: "live", people: [] }), "token"],
    ["no session", () => respond(200, LIVE), null],
    [
      "a dropped connection",
      () => {
        global.fetch = jest.fn(async () => {
          throw new Error("offline");
        }) as unknown as typeof fetch;
      },
      "token",
    ],
  ];

  it.each(failures)("reads %s as off before any live answer", async (_name, fail, token) => {
    fail();
    await expect(createLiveDirectory(recordingClient({}, { token }).client).read(viewer)).resolves.toEqual(OFF);
  });

  it.each(failures.filter(([, , token]) => token))("reads %s as unavailable once the church has answered live", async (_name, fail) => {
    const live = createLiveDirectory(recordingClient({}).client);
    respond(200, LIVE);
    await live.read(viewer);
    fail();
    await expect(live.read(viewer)).resolves.toEqual(LIVE_UNAVAILABLE);
  });

  it("forgets a live answer for another church, and once the church answers off", async () => {
    const live = createLiveDirectory(recordingClient({}).client);
    respond(200, LIVE);
    await live.read(viewer);
    respond(500, {});
    await expect(live.read({ ...viewer, orgId: "o2" })).resolves.toEqual(OFF);
    respond(200, OFF);
    await live.read(viewer);
    respond(500, {});
    await expect(live.read(viewer)).resolves.toEqual(OFF);
  });

  it("keeps the newer answer when an earlier read answers after it", async () => {
    const live = createLiveDirectory(recordingClient({}).client);
    const answers: ((body: unknown) => void)[] = [];
    global.fetch = jest.fn(
      () =>
        new Promise<Response>((resolve) =>
          answers.push((body) => resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }))),
        ),
    ) as unknown as typeof fetch;
    const earlier = live.read(viewer);
    const later = live.read(viewer);
    while (answers.length < 2) await Promise.resolve();
    answers[1](OFF);
    await later;
    answers[0](LIVE);
    await expect(earlier).resolves.toEqual(LIVE);
    respond(500, {});
    await expect(live.read(viewer)).resolves.toEqual(OFF);
  });

  it("gives up on a request that never answers", async () => {
    jest.useFakeTimers();
    try {
      global.fetch = jest.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
      ) as unknown as typeof fetch;
      const read = createLiveDirectory(recordingClient({}).client).read(viewer);
      await jest.advanceTimersByTimeAsync(20_000);
      await expect(read).resolves.toEqual(OFF);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("hiding a live detail", () => {
  it("hides and shows again through records_live_hide", async () => {
    const { client, rpcs } = recordingClient({});
    const live = createLiveDirectory(client);
    await expect(live.setHidden("anniversary", true)).resolves.toEqual({ ok: true });
    await expect(live.setHidden("birthday", false)).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([
      ["records_live_hide", { _field: "anniversary", _hidden: true }],
      ["records_live_hide", { _field: "birthday", _hidden: false }],
    ]);
  });

  it("says which way it failed", async () => {
    const live = createLiveDirectory(recordingClient({}, { rpc: { records_live_hide: refused } }).client);
    expect(await live.setHidden("address", true)).toEqual({ ok: false, message: "Couldn't hide that. Try again." });
    expect(await live.setHidden("address", false)).toEqual({ ok: false, message: "Couldn't show that again. Try again." });
    expect(ok(null).error).toBeNull();
  });
});
