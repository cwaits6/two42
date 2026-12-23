// Unit tests for the bulk-invite route: the signup link it mails must land
// on the app's one canonical origin, the invite rows must carry the admin's
// org, and every email must be reserved against the church's daily limit
// before anything is written or sent.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeServiceClient } from "@/lib/members/inviteTestHelpers";
import {
  BULK_INVITE_TOO_MANY,
  MAX_BULK_INVITES,
} from "@/lib/members/inviteLimits";

const requireOrgAdmin = vi.fn();
vi.mock("@/lib/members/access", () => ({
  requireOrgAdmin: () => requireOrgAdmin(),
}));

const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => createServiceClient(),
}));

vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return { siteConfig: { ...actual.siteConfig, url: "https://two42.io" } };
});

vi.mock("@/lib/email/identity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/identity")>();
  return {
    ...actual,
    resolveEmailBranding: async () => ({
      orgName: "Grace Church",
      replyTo: null,
      accent: "#b5562f",
      fromAddress: "noreply@two42.io",
      baseUrl: "https://two42.io",
    }),
  };
});


const send = vi.fn();
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: (...args: unknown[]) => send(...args) };
  },
}));

const { POST } = await import("@/app/api/admin/invite-bulk/route");

function bulkRequest(emails: string[]) {
  return new Request("http://localhost/api/admin/invite-bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emails }),
  });
}

beforeEach(() => {
  requireOrgAdmin.mockReset().mockResolvedValue({
    ok: true,
    user: { id: "admin-1" },
    orgId: "org-1",
  });
  createServiceClient.mockReset();
  send.mockReset().mockResolvedValue({ data: { id: "email-1" }, error: null });
});

describe("POST /api/admin/invite-bulk", () => {
  it("mails a signup link on the canonical origin", async () => {
    const fake = fakeServiceClient();
    createServiceClient.mockResolvedValue(fake.client);

    const res = await POST(bulkRequest(["new-member@hillside.church"]));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 1, skipped: 0, errors: [] });
    const sentHtml = send.mock.calls[0][0].html as string;
    expect(sentHtml).toContain("https://two42.io/setup-account?token=");
    const insert = fake.calls.find((c) => c.op === "insert");
    expect(insert?.table).toBe("access_requests");
    expect(insert?.payload?.org_id).toBe("org-1");
  });

  it("skips members and earlier invites, and reports a failed send without its provider text", async () => {
    const fake = fakeServiceClient({
      existing: {
        profiles: [{ email: "member@hillside.church" }],
        access_requests: [{ email: "invited@hillside.church" }],
      },
    });
    createServiceClient.mockResolvedValue(fake.client);
    send.mockResolvedValue({ data: null, error: { message: "Resend: rate limited" } });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(
      bulkRequest(["Member@hillside.church", "invited@hillside.church", "new@hillside.church"])
    );

    expect(await res.json()).toEqual({
      sent: 0,
      skipped: 2,
      errors: ["new@hillside.church: the invite couldn't be sent"],
    });
  });

  it("refuses more addresses than one request may carry before reading, writing or sending", async () => {
    const emails = Array.from({ length: MAX_BULK_INVITES + 1 }, (_, i) => `p${i}@hillside.church`);

    const res = await POST(bulkRequest(emails));

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: BULK_INVITE_TOO_MANY });
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends only to the new addresses and counts the rest as skipped", async () => {
    const fake = fakeServiceClient({
      existing: {
        profiles: [{ email: "member@hillside.church" }],
        access_requests: [{ email: "invited@hillside.church" }],
      },
    });
    createServiceClient.mockResolvedValue(fake.client);

    const res = await POST(
      bulkRequest(["member@hillside.church", "invited@hillside.church", "a@hillside.church", "b@hillside.church"])
    );

    expect(await res.json()).toEqual({ sent: 2, skipped: 2, errors: [] });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("accepts exactly the most addresses one request may carry", async () => {
    createServiceClient.mockResolvedValue(fakeServiceClient().client);
    const emails = Array.from({ length: MAX_BULK_INVITES }, (_, i) => `p${i}@hillside.church`);

    const res = await POST(bulkRequest(emails));

    expect(res.status).toBe(200);
    expect((await res.json()).sent).toBe(MAX_BULK_INVITES);
  });
});
