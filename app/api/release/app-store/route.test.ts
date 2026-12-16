import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const SECRET = "a-long-random-webhook-secret";
const URL = "https://app.two42.io/api/release/app-store";

const event = (newValue: string, type = "appStoreVersionAppVersionStateUpdated") =>
  JSON.stringify({
    data: {
      type,
      id: "7c813492-0000-4000-8000-000000000001",
      version: 1,
      attributes: { newValue, oldValue: "PENDING_DEVELOPER_RELEASE", timestamp: "2026-12-16T05:00:52.745Z" },
      relationships: { instance: { data: { type: "appStoreVersions", id: "ad7e6298-0000-4000-8000-000000000002" } } },
    },
  });
const LIVE = event("READY_FOR_DISTRIBUTION");

const sign = (body: string, secret = SECRET) => `hmacsha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

function post(body: string, headers: Record<string, string> = {}) {
  return POST(new Request(URL, { method: "POST", body, headers }));
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv("APP_STORE_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("RELEASE_DISPATCH_TOKEN", "github-token");
  vi.stubEnv("RELEASE_DISPATCH_REPOSITORY", "cwaits6/two42");
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/release/app-store", () => {
  it("starts the release check, and nothing else, for a signed delivery that says a version is live", async () => {
    const res = await post(LIVE, { "x-apple-signature": sign(LIVE) });
    expect(res.status).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/cwaits6/two42/actions/workflows/app-store-release.yml/dispatches");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer github-token");
    // No inputs: the request cannot name a tag.
    expect(JSON.parse(init.body)).toEqual({ ref: "main" });
  });

  it("sends nothing from the delivery to GitHub", async () => {
    const body = event("READY_FOR_DISTRIBUTION").replace('"version":1', '"version":1,"tag":"v9.9.9","ref":"evil"');
    await post(body, { "x-apple-signature": sign(body) });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ref: "main" });
    expect(fetchMock.mock.calls[0][0]).not.toContain("v9.9.9");
  });

  it("refuses a delivery with no signature", async () => {
    const res = await post(LIVE);
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a delivery signed with another secret", async () => {
    const res = await post(LIVE, { "x-apple-signature": sign(LIVE, "another app's secret") });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a body changed after it was signed", async () => {
    const res = await post(LIVE, { "x-apple-signature": sign(event("IN_REVIEW")) });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a signature in any other form", async () => {
    const hex = sign(LIVE).slice("hmacsha256=".length);
    for (const header of [hex, `sha256=${hex}`, `hmacsha256=${hex.slice(0, 62)}`, `hmacsha256=${hex}00`, "hmacsha256=", ""]) {
      const res = await post(LIVE, { "x-apple-signature": header });
      expect(res.status).toBe(401);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an unsigned body that is not JSON without reading it", async () => {
    const res = await post("{not json");
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("verifies the way Apple documents", async () => {
    // The example in Apple's webhook documentation: this secret and body give this digest.
    vi.stubEnv("APP_STORE_WEBHOOK_SECRET", "This is my secret");
    const documented = "hmacsha256=7f062172b01cb00b53ca068614674a3d982a34062a0f5d37687d5e3377e54657";
    expect(sign("Hello, World!", "This is my secret")).toBe(documented);
    // Signed, so it is accepted; not a version going live, so nothing starts.
    const res = await post("Hello, World!", { "x-apple-signature": documented });
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts nothing for a signed delivery about any other state or event", async () => {
    const others = [
      event("IN_REVIEW"),
      event("PENDING_DEVELOPER_RELEASE"),
      event("READY_FOR_REVIEW"),
      event("READY_FOR_DISTRIBUTION", "buildUploadStateUpdated"),
      JSON.stringify({ data: { type: "webhookPingCreated" } }),
      "null",
      "[]",
    ];
    for (const body of others) {
      const res = await post(body, { "x-apple-signature": sign(body) });
      expect(res.status).toBe(200);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 and starts nothing when it is not set up", async () => {
    for (const name of ["APP_STORE_WEBHOOK_SECRET", "RELEASE_DISPATCH_TOKEN", "RELEASE_DISPATCH_REPOSITORY"]) {
      vi.stubEnv(name, "");
      const res = await post(LIVE, { "x-apple-signature": sign(LIVE) });
      expect(res.status).toBe(503);
      vi.stubEnv(name, name === "RELEASE_DISPATCH_REPOSITORY" ? "cwaits6/two42" : name === "APP_STORE_WEBHOOK_SECRET" ? SECRET : "github-token");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a repository value that is not owner/name", async () => {
    vi.stubEnv("RELEASE_DISPATCH_REPOSITORY", "cwaits6/two42/../../other");
    const res = await post(LIVE, { "x-apple-signature": sign(LIVE) });
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a body over the size limit", async () => {
    const body = "x".repeat(64 * 1024 + 1);
    const res = await post(body, { "x-apple-signature": sign(body) });
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 502 when GitHub refuses, so Apple delivers again", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await post(LIVE, { "x-apple-signature": sign(LIVE) })).status).toBe(502);
    fetchMock.mockRejectedValue(new Error("network"));
    expect((await post(LIVE, { "x-apple-signature": sign(LIVE) })).status).toBe(502);
  });

  it("answers with no body", async () => {
    const res = await post(LIVE, { "x-apple-signature": sign(LIVE) });
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("reads no database or session", () => {
    const source = readFileSync("app/api/release/app-store/route.ts", "utf8");
    expect(source).not.toMatch(/supabase|cookies|createClient|createServiceClient/i);
  });

  it("starts a workflow that exists and takes no inputs", () => {
    const workflow = readFileSync(".github/workflows/app-store-release.yml", "utf8");
    expect(workflow).toMatch(/\n {2}workflow_dispatch:\n\npermissions:/);
  });
});
