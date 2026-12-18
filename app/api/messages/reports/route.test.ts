import { beforeEach, describe, expect, it, vi } from "vitest";

const afterTasks: Promise<unknown>[] = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => {
    afterTasks.push(task());
  },
}));

const MESSAGE = "8c0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";
const EARLIER_A = "1a0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";
const EARLIER_B = "2b0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";
let user: { id: string } | null;
let earlier: { data: { id: string } | null; error: { message: string } | null };
let rpcResult: { data: string | null; error: { code: string; message: string } | null };
let readBack: { data: { org_id: string } | null; error: { message: string } | null };
const rpc = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async (...args: unknown[]) => {
      rpc(...args);
      return rpcResult;
    },
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => earlier,
        single: async () => readBack,
      };
      return chain;
    },
  }),
}));

const notify = vi.fn();
vi.mock("@/lib/messages/reportEmail", () => ({
  notifyChurchAdminsOfReport: (...args: unknown[]) => notify(...args),
}));

const { POST } = await import("@/app/api/messages/reports/route");

function submit(body: unknown) {
  return POST(
    new Request("http://localhost/api/messages/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  user = { id: "user-1" };
  earlier = { data: null, error: null };
  rpcResult = { data: "report-1", error: null };
  readBack = { data: { org_id: "org-1" }, error: null };
  rpc.mockReset();
  notify.mockReset().mockResolvedValue(undefined);
  afterTasks.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/messages/reports", () => {
  it("refuses a caller who isn't signed in", async () => {
    user = null;
    expect((await submit({ messageId: MESSAGE, text: "hi" })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a report with neither text nor a photo", async () => {
    expect((await submit({ messageId: MESSAGE, text: " " })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("stores a new report and emails the church admins of the report's org", async () => {
    const response = await submit({ messageId: MESSAGE, text: "  rude  ", note: "again" });
    await Promise.all(afterTasks);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "report-1" });
    expect(rpc).toHaveBeenCalledWith("message_report", {
      _message_id: MESSAGE,
      _text: "rude",
      _note: "again",
      _earlier: [],
      _photo_count: 0,
    });
    expect(notify).toHaveBeenCalledWith("org-1", "report-1");
  });

  it("sends the earlier messages and the photo count with a photo that has no words", async () => {
    const response = await submit({
      messageId: MESSAGE,
      photoCount: 2,
      earlier: [
        { messageId: EARLIER_A, text: " before " },
        { messageId: EARLIER_B, hasPhoto: true },
      ],
    });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("message_report", {
      _message_id: MESSAGE,
      _earlier: [
        { message_id: EARLIER_A, text: "before", has_photo: false },
        { message_id: EARLIER_B, has_photo: true },
      ],
      _photo_count: 2,
    });
  });

  it("refuses more earlier messages or photos than a report carries", async () => {
    const six = Array.from({ length: 6 }, (_, n) => ({ messageId: `${n}${EARLIER_A.slice(1)}`, text: "before" }));
    expect((await submit({ messageId: MESSAGE, text: "rude", earlier: six })).status).toBe(400);
    expect((await submit({ messageId: MESSAGE, text: "rude", photoCount: 11 })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("emails no one for a message the caller already reported", async () => {
    earlier = { data: { id: "report-1" }, error: null };
    const response = await submit({ messageId: MESSAGE, text: "rude" });
    await Promise.all(afterTasks);
    expect(response.status).toBe(200);
    expect(notify).not.toHaveBeenCalled();
  });

  it("still answers ok when the report can't be read back, and emails no one", async () => {
    readBack = { data: null, error: { message: "boom" } };
    expect((await submit({ messageId: MESSAGE, text: "rude" })).status).toBe(200);
    expect(notify).not.toHaveBeenCalled();
  });

  it.each([
    ["MS005", 400],
    ["MS006", 404],
    ["MS001", 403],
    ["XX000", 500],
  ])("answers %s with %i and emails no one", async (code, status) => {
    rpcResult = { data: null, error: { code, message: "no" } };
    expect((await submit({ messageId: MESSAGE, text: "rude" })).status).toBe(status);
    expect(notify).not.toHaveBeenCalled();
  });

  it("refuses when the earlier-report check fails", async () => {
    earlier = { data: null, error: { message: "boom" } };
    expect((await submit({ messageId: MESSAGE, text: "rude" })).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });
});
