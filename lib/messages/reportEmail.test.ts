import { beforeEach, describe, expect, it, vi } from "vitest";

const filters: [string, unknown][] = [];
let adminsRead: { data: { email: string | null }[] | null; error: { message: string } | null };

vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => ({
    from: (table: string) => {
      expect(table).toBe("profiles");
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        not: async () => adminsRead,
      };
      return chain;
    },
  }),
}));

const sendMessageReportEmail = vi.fn();
vi.mock("@/lib/email/resend", () => ({
  sendMessageReportEmail: (...args: unknown[]) => sendMessageReportEmail(...args),
}));
vi.mock("@/lib/email/identity", () => ({
  resolveEmailBranding: async (orgId: string) => ({ orgName: `Church ${orgId}`, baseUrl: "https://two42.example" }),
}));

const { notifyChurchAdminsOfReport } = await import("@/lib/messages/reportEmail");

beforeEach(() => {
  filters.length = 0;
  adminsRead = { data: [{ email: "admin@example.org" }, { email: null }], error: null };
  sendMessageReportEmail.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("notifyChurchAdminsOfReport", () => {
  it("emails the church admins of the report's own org a link to Reports", async () => {
    await notifyChurchAdminsOfReport("org-1", "report-1");
    expect(filters).toContainEqual(["org_id", "org-1"]);
    expect(filters).toContainEqual(["role", "admin"]);
    expect(sendMessageReportEmail).toHaveBeenCalledWith(
      ["admin@example.org"],
      "https://two42.example/admin/reports",
      expect.objectContaining({ orgName: "Church org-1" }),
      "report-1",
    );
  });

  it("sends nothing when the church has no admin with an address", async () => {
    adminsRead = { data: [], error: null };
    await notifyChurchAdminsOfReport("org-1", "report-1");
    expect(sendMessageReportEmail).not.toHaveBeenCalled();
  });

  it("sends nothing and doesn't throw when the read fails", async () => {
    adminsRead = { data: null, error: { message: "boom" } };
    await expect(notifyChurchAdminsOfReport("org-1", "report-1")).resolves.toBeUndefined();
    expect(sendMessageReportEmail).not.toHaveBeenCalled();
  });

  it("doesn't throw when the email fails", async () => {
    sendMessageReportEmail.mockRejectedValue(new Error("down"));
    await expect(notifyChurchAdminsOfReport("org-1", "report-1")).resolves.toBeUndefined();
  });
});
