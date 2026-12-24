import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import { contactsFileName, groupContactsFile } from "./groupContacts";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));
jest.mock("@/log", () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const GROUP = "11111111-1111-4111-8111-111111111111";
const VCF = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Secret Person\r\nEND:VCARD\r\n";
const vcardHeaders = {
  "Content-Type": "text/vcard; charset=utf-8",
  "Content-Disposition": 'attachment; filename="Young-Couples-contacts.vcf"',
};

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, headers: Record<string, string>) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status, headers }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => jest.clearAllMocks());

it("fetches the group's file as the member and keeps its name", async () => {
  const fetchMock = respond(200, VCF, vcardHeaders);
  await expect(groupContactsFile(webClient("tok"), GROUP)).resolves.toEqual({
    ok: true,
    fileName: "Young-Couples-contacts.vcf",
    contents: VCF,
  });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(`https://two42.io/api/groups/${GROUP}/contacts`);
  expect(init?.headers).toEqual({ Authorization: "Bearer tok", "x-two42-cancelled-events": "1" });
});

it("asks a signed-out member to sign in again without a request", async () => {
  const fetchMock = respond(200, VCF, vcardHeaders);
  const result = await groupContactsFile(webClient(null), GROUP);
  expect(result.ok).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("takes a page that isn't a contact file as a lost session, and logs only the status", async () => {
  respond(200, "<html>Sign in</html>", { "Content-Type": "text/html" });
  const signIn = await groupContactsFile(webClient("tok"), GROUP);
  respond(401, "Unauthorized", { "Content-Type": "text/plain" });
  expect(signIn).toEqual(await groupContactsFile(webClient("tok"), GROUP));
  respond(500, VCF, { "Content-Type": "text/plain" });
  expect(await groupContactsFile(webClient("tok"), GROUP)).toEqual({ ok: false, message: "Couldn't save everyone. Try again." });
  expect(JSON.stringify(jest.mocked(logWarn).mock.calls)).not.toContain("Secret");
});

it("says a failed connection plainly", async () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
  expect(await groupContactsFile(webClient("tok"), GROUP)).toEqual({
    ok: false,
    message: "Couldn't save everyone. Check your connection and try again.",
  });
});

it("keeps the file name to letters, digits and dashes", () => {
  expect(contactsFileName('attachment; filename="Young-Couples-contacts.vcf"')).toBe("Young-Couples-contacts.vcf");
  expect(contactsFileName('attachment; filename="../x/y.vcf"')).toBe("xy.vcf");
  expect(contactsFileName(null)).toBe("group-contacts.vcf");
});
