// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, it, vi } from "vitest";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { SignInSecurityCard } = await import("./SignInSecurityCard");

let root: Root;

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function open(panel: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(SignInSecurityCard, { currentEmail: "ada@example.test" })));
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === panel)!;
  await act(async () => button.click());
  return document.querySelector("form")!;
}

describe("SignInSecurityCard required fields", () => {
  it("announces each starred password field as required", async () => {
    expectRequiredConvention(await open("Change password"));
  });

  it("announces the new email as required", async () => {
    expectRequiredConvention(await open("Change email"));
  });
});
