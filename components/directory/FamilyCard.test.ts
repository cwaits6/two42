// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { FamilyCard } from "./FamilyCard";
import type { FamilyDirectoryFull } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const today = new Date(2026, 10, 26);

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

describe("FamilyCard", () => {
  it("labels an adult child with an account, once, and a child without one by name and grade alone", async () => {
    const person = (first_name: string, relationship: string) => ({
      id: first_name,
      first_name,
      last_name: "Mockingham",
      preferred_name: null,
      avatar_url: null,
      relationship,
    });
    const family = {
      id: "f1",
      family_name: "Mockingham",
      members: [{ ...person("Grown", "child"), phone_mobile: null }],
      family_members_list: [
        { ...person("Grown", "child"), claimed_profile_id: "p1" },
        { ...person("Jack", "child"), claimed_profile_id: null },
        { ...person("Pat", "parent"), claimed_profile_id: null },
        { ...person("Lily", "child"), claimed_profile_id: null, graduation_year: 2036 },
      ],
    } as unknown as FamilyDirectoryFull;

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(FamilyCard, { family, profileMap: {}, onOpenPerson: () => {}, viewerFamilyId: null, today }),
      );
    });

    expect(host.textContent!.match(/Grown Mockingham/g)).toHaveLength(1);
    expect(host.textContent).toContain("Grown MockinghamChild");
    expect(host.textContent).not.toContain("Jack MockinghamChild");
    expect(host.textContent).toContain("Pat MockinghamParent");
    expect(host.textContent).toContain("Lily Mockingham3rd grade");
  });

  it("offers Edit household on the viewer's own household only", async () => {
    // The viewer is hidden from the directory, so the listed members are someone else.
    const family = {
      id: "f1",
      family_name: "Mockingham",
      members: [
        {
          id: "spouse",
          first_name: "Sam",
          last_name: "Mockingham",
          preferred_name: null,
          avatar_url: null,
          relationship: "spouse",
          phone_mobile: null,
        },
      ],
      family_members_list: [],
    } as unknown as FamilyDirectoryFull;
    const render = async (viewerFamilyId: string | null) => {
      await act(async () => {
        root.render(
          createElement(FamilyCard, { family, profileMap: {}, onOpenPerson: () => {}, viewerFamilyId, today }),
        );
      });
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await render("f1");
    const link = [...host.querySelectorAll("a")].find((a) => a.textContent === "Edit household");
    expect(link?.getAttribute("href")).toBe("/profile?tab=household");

    await render("f2");
    expect(host.textContent).not.toContain("Edit household");

    await render(null);
    expect(host.textContent).not.toContain("Edit household");
  });

  it("opens the household photo from a button named for the household, and offers none without a photo", async () => {
    const family = (photo_url: string | null) =>
      ({ id: "f1", family_name: "Mockingham", photo_url, members: [], family_members_list: [] }) as unknown as FamilyDirectoryFull;
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const render = (photo_url: string | null) =>
      act(async () => {
        root.render(
          createElement(FamilyCard, {
            family: family(photo_url),
            profileMap: {},
            onOpenPerson: () => {},
            viewerFamilyId: null,
            today,
          }),
        );
      });

    await render(null);
    expect(host.querySelector('button[aria-label^="View photo"]')).toBeNull();

    await render("https://signed/household.jpg?token=t");
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="View photo of Mockingham household"]');
    expect(button).not.toBeNull();
    await act(async () => button!.click());
    expect(document.querySelector('[role="dialog"] img')?.getAttribute("src")).toBe(
      "https://signed/household.jpg?token=t",
    );
  });
});
