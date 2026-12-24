import { expect, it, vi } from "vitest";

const createBrowserClient = vi.fn();
vi.mock("@supabase/ssr", () => ({ createBrowserClient: (...args: unknown[]) => createBrowserClient(...args) }));

const { createClient } = await import("./client");

// Without it the browser can't see a cancelled event, so an edit form can't say why its save was refused.
it("asks for cancelled events on the browser's own requests", () => {
  createClient();
  const config = createBrowserClient.mock.calls[0][2] as { global: { headers: Record<string, string> } };
  expect(config.global.headers["x-two42-cancelled-events"]).toBe("1");
});
