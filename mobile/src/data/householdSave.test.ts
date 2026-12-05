import { saveHouseholdThroughWeb } from "./householdSave";
import { recordingClient, SIGN_IN_PAGE } from "./testing/recordingClient";

const HOUSEHOLD = "f0000000-0000-0000-0000-000000000005";
const save = (token: string | null = "token") =>
  saveHouseholdThroughWeb(recordingClient({}, { token }).client, HOUSEHOLD, { city: "Chatham" });

/** Answers each fetch in turn: the household check, then the save. */
function respondInTurn(...answers: [status: number, body: unknown, contentType?: string][]) {
  let call = 0;
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => {
    const [status, body, contentType = "application/json"] = answers[Math.min(call++, answers.length - 1)];
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "Content-Type": contentType } });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const STILL_HERE: [number, unknown] = [200, { data: { id: HOUSEHOLD } }];
const SAVE_FAILED = { ok: false, message: "Couldn't save the household. Try again." };

describe("saveHouseholdThroughWeb", () => {
  it("checks the household, then sends the change to the web app as the member and succeeds on the household it saved", async () => {
    const fetchMock = respondInTurn(STILL_HERE, [200, { data: { id: HOUSEHOLD } }]);
    await expect(save()).resolves.toEqual({ ok: true });
    const [checkUrl, check] = fetchMock.mock.calls[0];
    expect(checkUrl).toMatch(/\/api\/household$/);
    expect(check?.method).toBeUndefined();
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toMatch(/\/api\/household$/);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(init?.body as string)).toEqual({ city: "Chatham" });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("writes nothing when the member is now in another household", async () => {
    const fetchMock = respondInTurn([200, { data: { id: "another household" } }]);
    await expect(save()).resolves.toEqual({ ok: false, message: "Your household changed. Go back and open it again." });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each<[string, [number, unknown, string?]]>([
    ["the sign-in page", [200, SIGN_IN_PAGE, "text/html"]],
    ["a server failure", [500, { error: "Couldn't load your household. Try again." }]],
    ["no household", [403, { error: "Forbidden" }]],
  ])("writes nothing when the check meets %s", async (_name, answer) => {
    const fetchMock = respondInTurn(answer);
    await expect(save()).resolves.toEqual(SAVE_FAILED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each<[string, [number, unknown, string?]]>([
    ["another household", [200, { data: { id: "someone else's" } }]],
    ["the sign-in page", [200, SIGN_IN_PAGE, "text/html"]],
    ["a server failure", [500, { error: "Failed to update household" }]],
    ["a refused value", [400, { error: "Invalid input" }]],
    ["a refusal without a reason", [403, { error: "Forbidden" }]],
  ])("fails on %s", async (_name, answer) => {
    respondInTurn(STILL_HERE, answer);
    await expect(save()).resolves.toEqual(SAVE_FAILED);
  });

  it("says who may choose a spouse's number when the web app refuses the phone", async () => {
    respondInTurn(STILL_HERE, [403, { error: "Only that spouse can choose their own number." }]);
    await expect(save()).resolves.toEqual({
      ok: false,
      message: "Only that spouse can choose their own number. Choose a shared home phone, or ask them to.",
    });
  });

  it("says who may change the household when the web app refuses the member", async () => {
    respondInTurn(STILL_HERE, [403, { error: "Only the household primary or spouse can update household info." }]);
    await expect(save()).resolves.toEqual({ ok: false, message: "Only the household's primary member or spouse can change it." });
  });

  it("asks the member to sign in again without a session", async () => {
    const fetchMock = respondInTurn(STILL_HERE);
    await expect(save(null)).resolves.toEqual({
      ok: false,
      message: "Couldn't save the household. Sign in again, then try again.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
