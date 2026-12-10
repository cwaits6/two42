// Pins that opening the link that stops serving emails only reads: a mail
// scanner that fetches the page changes nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { table: string; method: string; args: unknown[] }[] = [];
let result: { data: unknown; error: unknown } = { data: null, error: null };
const createServiceClient = vi.fn();

function serviceClient() {
  return {
    from: (table: string) =>
      new Proxy(
        {},
        {
          get: (_target, method: string) => {
            if (method === "then") return undefined;
            return (...args: unknown[]) => {
              calls.push({ table, method, args });
              return method === "maybeSingle" ? Promise.resolve(result) : serviceClient().from(table);
            };
          },
        },
      ),
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    throw new Error("the landing has no session to read");
  },
  createServiceClient: () => createServiceClient(),
}));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));
vi.mock("@/components/serving/ServingNotice", () => ({
  ServingNotice: ({ title, em, body, children }: { title: string; em: string; body: string; children?: ReactNode }) =>
    createElement("section", null, createElement("h1", null, `${title} ${em}.`), createElement("p", null, body), children),
}));

const { unsubscribeLanding } = await import("./unsubscribe");

const TOKEN = "payload-part.signature-part";
const PAYLOAD = { v: 1, a: "unsub", p: "profile-1", o: "org-1", exp: 4_102_444_800 } as const;

const html = async () => {
  const page = await unsubscribeLanding(TOKEN, PAYLOAD);
  return page === null ? null : renderToStaticMarkup(page as ReactElement);
};

beforeEach(() => {
  calls.length = 0;
  logError.mockClear();
  result = { data: { id: "profile-1", email_announcements: true }, error: null };
  createServiceClient.mockReset().mockImplementation(async () => serviceClient());
});

describe("unsubscribeLanding", () => {
  it("says what stops and offers one button, having only read the person under both ids", async () => {
    const markup = await html();

    expect(markup).toContain("Stop serving emails.");
    expect(markup).toContain("This stops serving reminders, emails about open dates");
    expect(markup).toContain("You still get an email confirming a date you sign up for.");
    expect(markup!.match(/<button/g)).toHaveLength(1);
    expect(markup).toContain(">Stop serving emails</button>");

    expect(calls.map((c) => [c.table, c.method, ...c.args])).toEqual([
      ["profiles", "select", "id, email_announcements"],
      ["profiles", "eq", "id", "profile-1"],
      ["profiles", "eq", "org_id", "org-1"],
      ["profiles", "maybeSingle"],
    ]);
  });

  it("says the emails are off, with no button, when they already are", async () => {
    result = { data: { id: "profile-1", email_announcements: false }, error: null };
    const markup = await html();

    expect(markup).toContain("Serving emails are off.");
    expect(markup).not.toContain("<button");
    expect(calls.some((c) => c.method === "update")).toBe(false);
  });

  it("answers null, for the caller's one invalid-link notice, when no row matches", async () => {
    result = { data: null, error: null };
    expect(await html()).toBeNull();
    expect(logError).not.toHaveBeenCalled();
  });

  it("answers the same null when the read fails, logging the ids and never the token", async () => {
    result = { data: null, error: { code: "57014", message: "timeout" } };
    expect(await html()).toBeNull();
    expect(logError).toHaveBeenCalledWith("Serving unsubscribe page: profile lookup failed", expect.anything(), {
      route: "/serving/go",
      ids: { profile: "profile-1", org: "org-1" },
    });
    expect(JSON.stringify(logError.mock.calls)).not.toContain("payload-part");
  });

  it("answers the same null when there is no service client", async () => {
    createServiceClient.mockRejectedValue(new Error("no service key"));
    expect(await html()).toBeNull();
    expect(JSON.stringify(logError.mock.calls)).not.toContain("payload-part");
  });
});
