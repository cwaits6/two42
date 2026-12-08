import { saveHouseholdThroughWeb } from "./householdSave";
import { recordingClient, respond, SIGN_IN_PAGE } from "./testing/recordingClient";

const HOUSEHOLD = "f0000000-0000-0000-0000-000000000005";
const save = (token: string | null = "token") =>
  saveHouseholdThroughWeb(recordingClient({}, { token }).client, HOUSEHOLD, { city: "Chatham" });

const SAVE_FAILED = { ok: false, message: "Couldn't save the household. Try again." };

describe("saveHouseholdThroughWeb", () => {
  it("sends the change and the household it was opened on to the web app as the member, and succeeds on the household it saved", async () => {
    const fetchMock = respond(200, { data: { id: HOUSEHOLD } });
    await expect(save()).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/household$/);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(init?.body as string)).toEqual({ city: "Chatham", household_id: HOUSEHOLD });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("says the household changed when the web app refuses a household the member has left", async () => {
    respond(409, { error: "Your household changed. Go back and open it again." });
    await expect(save()).resolves.toEqual({ ok: false, message: "Your household changed. Go back and open it again." });
  });

  it.each<[string, [number, unknown, string?]]>([
    ["another household", [200, { data: { id: "someone else's" } }]],
    ["the sign-in page", [200, SIGN_IN_PAGE, "text/html"]],
    ["a server failure", [500, { error: "Failed to update household" }]],
    ["a refused value", [400, { error: "Invalid input" }]],
    ["a refusal without a reason", [403, { error: "Forbidden" }]],
  ])("fails on %s", async (_name, answer) => {
    respond(...answer);
    await expect(save()).resolves.toEqual(SAVE_FAILED);
  });

  it("says who may choose a spouse's number when the web app refuses the phone", async () => {
    respond(403, { error: "Only that spouse can choose their own number." });
    await expect(save()).resolves.toEqual({
      ok: false,
      message: "Only that spouse can choose their own number. Choose a shared home phone, or ask them to.",
    });
  });

  it("says who may change the household when the web app refuses the member", async () => {
    respond(403, { error: "Only the household primary or spouse can update household info." });
    await expect(save()).resolves.toEqual({ ok: false, message: "Only the household's primary member or spouse can change it." });
  });

  it("asks the member to sign in again without a session", async () => {
    const fetchMock = respond(200, { data: { id: HOUSEHOLD } });
    await expect(save(null)).resolves.toEqual({
      ok: false,
      message: "Couldn't save the household. Sign in again, then try again.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
