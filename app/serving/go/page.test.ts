// Pins how the serving landing tells its two kinds of link apart, and that a
// link to stop serving emails that does not work gets the same notice as any
// other.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const unsubscribeLanding = vi.fn();
vi.mock("./unsubscribe", () => ({
  unsubscribeLanding: (...args: unknown[]) => unsubscribeLanding(...args),
}));
const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
  createServiceClient: () => createServiceClient(),
}));
vi.mock("@/lib/pageTitle", () => ({ pageTitle: async () => ({}) }));

const { default: ServingLinkPage } = await import("./page");
const { createUnsubscribeToken } = await import("@/supabase/functions/_shared/serving-unsubscribe");

const SECRET = "test-secret";
const open = async (token: string) =>
  renderToStaticMarkup((await ServingLinkPage({ searchParams: Promise.resolve({ token }) })) as ReactElement);

beforeEach(() => {
  vi.stubEnv("SERVING_LINK_SECRET", SECRET);
  unsubscribeLanding.mockReset();
  createServiceClient.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ServingLinkPage with a link to stop serving emails", () => {
  it("hands a valid link to the landing with the person and org it names", async () => {
    unsubscribeLanding.mockResolvedValue(createElement("p", null, "landing"));
    const token = await createUnsubscribeToken(
      { profileId: "profile-1", orgId: "org-1" },
      SECRET,
      Math.floor(Date.now() / 1000) + 60,
    );

    expect(await open(token)).toBe("<p>landing</p>");
    expect(unsubscribeLanding).toHaveBeenCalledWith(token, expect.objectContaining({ a: "unsub", p: "profile-1", o: "org-1" }));
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it("shows the one invalid-link notice when the landing finds nobody", async () => {
    unsubscribeLanding.mockResolvedValue(null);
    const token = await createUnsubscribeToken(
      { profileId: "profile-1", orgId: "org-1" },
      SECRET,
      Math.floor(Date.now() / 1000) + 60,
    );
    expect(await open(token)).toContain("no longer works");
  });

  it("shows the same notice for an altered link, and reads nothing", async () => {
    const token = await createUnsubscribeToken(
      { profileId: "profile-1", orgId: "org-1" },
      SECRET,
      Math.floor(Date.now() / 1000) + 60,
    );
    expect(await open(`${token.slice(0, -1)}${token.at(-1) === "A" ? "B" : "A"}`)).toContain("no longer works");
    expect(unsubscribeLanding).not.toHaveBeenCalled();
    expect(createServiceClient).not.toHaveBeenCalled();
  });
});
