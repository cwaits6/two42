import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";
import { LAST_CHURCH_ADMIN_MESSAGE, PLATFORM_OPERATOR_MESSAGE, type DeletionSummary } from "@/shared/deletionCopy";

import {
  deleteOwnAccount,
  deletionReview,
  emailSettings,
  exportOwnData,
  FEEDBACK_EMPTY,
  saveEmailSetting,
  sendFeedback,
  type EmailSetting,
} from "./accountWrites";
import { ReadError } from "./backend";
import { failed, has, ok, recordingClient } from "./recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;

function clientWith(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, contentType = "application/json") {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(body, { status, headers: { "Content-Type": contentType } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function unreachable() {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit): Promise<Response> => {
    throw new TypeError("Network request failed");
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const SIGN_IN_PAGE = "<!doctype html><title>Sign in</title>";

const SUMMARY: DeletionSummary = {
  name: "Henry Mockingham",
  lastChurchAdmin: false,
  platformOperator: false,
  groupContent: { kind: "names", fundsPassedOn: [], fundsNeedingRecipient: [], groupsLosingLeader: ["Group B"] },
  household: { name: "Mockingham", shared: true, entries: [] },
};

beforeEach(() => jest.mocked(logError).mockClear());

describe("emailSettings", () => {
  it("reads the member's own four settings by name, and a setting never chosen as on", async () => {
    const { client, statements } = recordingClient(() =>
      ok({ email_group_announcements: true, email_announcements: false, email_event_reminders: null, email_supper_club: true }),
    );
    await expect(emailSettings(client, viewer)).resolves.toEqual({
      email_group_announcements: true,
      email_announcements: false,
      email_event_reminders: true,
      email_supper_club: true,
    });
    expect(statements).toHaveLength(1);
    expect(statements[0].table).toBe("profiles");
    expect(statements[0].columns).toBe(
      "email_group_announcements, email_announcements, email_event_reminders, email_supper_club",
    );
    expect(has(statements[0], "eq", "id", "u1")).toBe(true);
  });

  it.each([
    ["an error", failed()],
    ["no row", ok(null)],
  ])("fails on %s", async (_, result) => {
    const { client } = recordingClient(() => result);
    await expect(emailSettings(client, viewer)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("saveEmailSetting", () => {
  it.each<EmailSetting>(["email_group_announcements", "email_announcements", "email_event_reminders", "email_supper_club"])(
    "writes %s on the member's own profile, as the web's switch does",
    async (key) => {
      const { client, statements } = recordingClient(() => ok([{ id: "u1" }]));
      await expect(saveEmailSetting(client, viewer, key, false)).resolves.toEqual({ ok: true });
      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatchObject({ table: "profiles", op: "update", values: { [key]: false }, columns: "id" });
      expect(has(statements[0], "eq", "id", "u1")).toBe(true);
    },
  );

  it.each([
    ["an error", failed()],
    ["a write that matched no row", ok([])],
  ])("reports %s with the web's sentence", async (_, result) => {
    const { client } = recordingClient(() => result);
    await expect(saveEmailSetting(client, viewer, "email_supper_club", true)).resolves.toEqual({
      ok: false,
      message: "Couldn't save your email setting. Try again.",
    });
  });
});

describe("sendFeedback", () => {
  it("posts the kind and the trimmed message to the web's route as the member", async () => {
    const fetchMock = respond(200, JSON.stringify({ ok: true }));
    await expect(sendFeedback(clientWith("token"), "problem", "  The calendar is blank.  ")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/feedback$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual({ type: "problem", message: "The calendar is blank." });
  });

  it("asks for a message before sending anything", async () => {
    const fetchMock = respond(200, JSON.stringify({ ok: true }));
    await expect(sendFeedback(clientWith("token"), "idea", "   ")).resolves.toEqual({ ok: false, error: FEEDBACK_EMPTY });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never sends more than the route accepts", async () => {
    const fetchMock = respond(200, JSON.stringify({ ok: true }));
    const result = await sendFeedback(clientWith("token"), "idea", "a".repeat(2001));
    expect(result).toEqual({ ok: false, message: "Couldn't send your feedback. Try again." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, failureMessage("send your feedback", 401)],
    [403, failureMessage("send your feedback", 403)],
    [429, failureMessage("send your feedback", 429)],
    [500, failureMessage("send your feedback", 500)],
  ])("shows the web's sentence for a %i", async (status, message) => {
    respond(status, JSON.stringify({ error: "nope" }));
    await expect(sendFeedback(clientWith("token"), "idea", "Hello")).resolves.toEqual({ ok: false, message });
  });

  it("fails on the sign-in page a refused request is redirected to", async () => {
    respond(200, SIGN_IN_PAGE, "text/html");
    const result = await sendFeedback(clientWith("token"), "idea", "Hello");
    expect(result).toEqual({ ok: false, message: failureMessage("send your feedback", 401) });
  });

  it("fails without a session, asking nothing", async () => {
    const fetchMock = respond(200, JSON.stringify({ ok: true }));
    const result = await sendFeedback(clientWith(null), "idea", "Hello");
    expect(result).toEqual({ ok: false, message: failureMessage("send your feedback", 401) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says to check the connection when the request gets no answer", async () => {
    unreachable();
    const result = await sendFeedback(clientWith("token"), "idea", "Hello");
    expect(result).toEqual({ ok: false, message: failureMessage("send your feedback", "network") });
  });

  it("never logs what the member wrote", async () => {
    respond(500, JSON.stringify({ error: "nope" }));
    await sendFeedback(clientWith("token"), "idea", "A private note");
    expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain("A private note");
  });
});

describe("exportOwnData", () => {
  it("returns the route's file, formatted as the web's download is", async () => {
    const data = { profile: { first_name: "Henry" }, household: null, groups: [] };
    const fetchMock = respond(200, JSON.stringify(data));
    await expect(exportOwnData(clientWith("token"))).resolves.toEqual({ ok: true, json: JSON.stringify(data, null, 2) });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/account\/export$/);
    expect(init?.method).toBeUndefined();
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it.each([
    [401, failureMessage("download your data", 401)],
    [403, failureMessage("download your data", 403)],
    [404, failureMessage("download your data", 404)],
    [500, failureMessage("download your data", 500)],
  ])("shows the web's sentence for a %i", async (status, message) => {
    respond(status, "Nope", "text/plain");
    await expect(exportOwnData(clientWith("token"))).resolves.toEqual({ ok: false, message });
  });

  it("fails on a 200 that is not the file", async () => {
    respond(200, SIGN_IN_PAGE, "text/html");
    await expect(exportOwnData(clientWith("token"))).resolves.toEqual({
      ok: false,
      message: failureMessage("download your data", 401),
    });
  });

  it("says the server couldn't be reached when the request gets no answer", async () => {
    unreachable();
    await expect(exportOwnData(clientWith("token"))).resolves.toEqual({ ok: false, message: NETWORK_ERROR });
  });

  it("logs nothing from the file", async () => {
    respond(200, JSON.stringify({ profile: { first_name: "Secretname" } }));
    await exportOwnData(clientWith("token"));
    respond(500, JSON.stringify({ profile: { first_name: "Secretname" } }));
    await exportOwnData(clientWith("token"));
    expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain("Secretname");
  });
});

describe("deletionReview", () => {
  it("reads the web's summary as the member and words it as the web does", async () => {
    const fetchMock = respond(200, JSON.stringify(SUMMARY));
    const review = await deletionReview(clientWith("token"));
    expect(review.kind).toBe("review");
    if (review.kind !== "review") return;
    expect(review.copy.title).toBe("Delete your account?");
    expect(review.copy.goes[0]).toBe("Your profile, photo and sign-in");
    expect(review.copy.stays[0]).toBe("The Mockingham household, and everyone else's details in it");
    expect(review.copy.stays).toContain("Group B, with no leader until a church admin adds one");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/account$/);
    expect(init?.method).toBeUndefined();
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("refuses the last church admin", async () => {
    respond(200, JSON.stringify({ ...SUMMARY, lastChurchAdmin: true }));
    await expect(deletionReview(clientWith("token"))).resolves.toEqual({
      kind: "refused",
      message: LAST_CHURCH_ADMIN_MESSAGE.self,
    });
  });

  it("refuses a platform operator first, as the web does", async () => {
    respond(200, JSON.stringify({ ...SUMMARY, lastChurchAdmin: true, platformOperator: true }));
    await expect(deletionReview(clientWith("token"))).resolves.toEqual({
      kind: "refused",
      message: PLATFORM_OPERATOR_MESSAGE.self,
    });
  });

  it.each([
    [404, "Your account is already deleted.", true],
    [401, "You're signed out.", false],
  ])("reads a %i as nothing left to delete", async (status, message, deleted) => {
    respond(status, JSON.stringify({ error: "x" }));
    await expect(deletionReview(clientWith("token"))).resolves.toEqual({ kind: "gone", message, deleted });
  });

  it("reads no session as signed out, asking nothing", async () => {
    const fetchMock = respond(200, JSON.stringify(SUMMARY));
    await expect(deletionReview(clientWith(null))).resolves.toEqual({
      kind: "gone",
      message: "You're signed out.",
      deleted: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [403, failureMessage("delete your account", 403)],
    [500, failureMessage("delete your account", 500)],
  ])("fails on a %i", async (status, message) => {
    respond(status, JSON.stringify({ error: "x" }));
    await expect(deletionReview(clientWith("token"))).resolves.toEqual({ kind: "failed", message });
  });

  it.each([
    ["the sign-in page", SIGN_IN_PAGE],
    ["a summary missing a key", JSON.stringify({ ...SUMMARY, household: undefined })],
    ["a summary with a misshapen list", JSON.stringify({ ...SUMMARY, groupContent: { kind: "names" } })],
  ])("fails on a 200 that is %s", async (_, body) => {
    respond(200, body);
    await expect(deletionReview(clientWith("token"))).resolves.toEqual({
      kind: "failed",
      message: failureMessage("delete your account"),
    });
  });

  it("says the server couldn't be reached when the request gets no answer", async () => {
    unreachable();
    await expect(deletionReview(clientWith("token"))).resolves.toEqual({ kind: "failed", message: NETWORK_ERROR });
  });
});

describe("deleteOwnAccount", () => {
  it("sends one DELETE as the member", async () => {
    const fetchMock = respond(200, JSON.stringify({ ok: true, photosNotRemoved: 0 }));
    await expect(deleteOwnAccount(clientWith("token"))).resolves.toEqual({ kind: "deleted", notice: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/account$/);
    expect(init?.method).toBe("DELETE");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("says which photos are still stored", async () => {
    respond(200, JSON.stringify({ ok: true, photosNotRemoved: 2 }));
    await expect(deleteOwnAccount(clientWith("token"))).resolves.toEqual({
      kind: "deleted",
      notice: "Your account is deleted, but 2 photos are still stored. Ask your church admin to have them removed.",
    });
  });

  it.each([
    [404, "Your account is already deleted.", true],
    [401, "You're signed out.", false],
  ])("reads a %i as nothing left to delete", async (status, message, deleted) => {
    respond(status, JSON.stringify({ error: "x" }));
    await expect(deleteOwnAccount(clientWith("token"))).resolves.toEqual({ kind: "gone", message, deleted });
  });

  it.each([
    ["last_church_admin", LAST_CHURCH_ADMIN_MESSAGE.self],
    ["platform_operator", PLATFORM_OPERATOR_MESSAGE.self],
  ])("shows the web's refusal for %s", async (error, message) => {
    respond(409, JSON.stringify({ error }));
    await expect(deleteOwnAccount(clientWith("token"))).resolves.toEqual({ kind: "failed", message });
  });

  it.each([
    [403, JSON.stringify({ error: "Forbidden" }), failureMessage("delete your account", 403)],
    [500, JSON.stringify({ error: "Failed to delete" }), failureMessage("delete your account", 500)],
    [200, SIGN_IN_PAGE, failureMessage("delete your account")],
    [200, JSON.stringify({ ok: false }), failureMessage("delete your account")],
  ])("fails on a %i answering %s, after one request", async (status, body, message) => {
    const fetchMock = respond(status, body);
    await expect(deleteOwnAccount(clientWith("token"))).resolves.toEqual({ kind: "failed", message });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing a second time when the request gets no answer", async () => {
    const fetchMock = unreachable();
    await expect(deleteOwnAccount(clientWith("token"))).resolves.toEqual({ kind: "failed", message: NETWORK_ERROR });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing a second time when the request times out", async () => {
    jest.useFakeTimers();
    try {
      const fetchMock = jest.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
          ),
      );
      global.fetch = fetchMock as unknown as typeof fetch;
      const outcome = deleteOwnAccount(clientWith("token"));
      await jest.advanceTimersByTimeAsync(20_000);
      await expect(outcome).resolves.toEqual({ kind: "failed", message: NETWORK_ERROR });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
