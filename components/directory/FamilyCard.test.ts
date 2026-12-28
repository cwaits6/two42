// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { FamilyCard } from "./FamilyCard";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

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
        { ...person("Noor", "child"), claimed_profile_id: null, listed_as_adult: true, graduation_year: 2036 },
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
    expect(host.textContent).toContain("Noor MockinghamChild");
    expect(host.textContent!.match(/3rd grade/g)).toHaveLength(1);
    expect(host.textContent).toContain("Pat MockinghamParent");
    expect(host.textContent).toContain("Lily Mockingham3rd grade");
  });

  it("names a child who has a profile by the gender the viewer can read, and leaves a listed child alone", async () => {
    const member = (first_name: string, phone_mobile: string | null = null) => ({
      id: first_name,
      first_name,
      last_name: "Mockingham",
      preferred_name: null,
      avatar_url: null,
      relationship: "child",
      phone_mobile,
    });
    const family = {
      id: "f1",
      family_name: "Mockingham",
      members: [member("Owen"), member("Ivy"), member("Robin"), member("Unread"), member("Cal", "5125550100")],
      family_members_list: [
        { ...member("Jack"), claimed_profile_id: null },
        { ...member("Lily"), claimed_profile_id: null, graduation_year: 2036 },
      ],
    } as unknown as FamilyDirectoryFull;
    // Unread is in the household but not among the people this viewer can read.
    const profileMap = Object.fromEntries(
      (
        [
          ["Owen", "male"],
          ["Ivy", "female"],
          ["Robin", null],
          ["Cal", "male"],
        ] as const
      ).map(([id, gender]) => [id, { id, gender } as DirectoryProfile]),
    );

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(createElement(FamilyCard, { family, profileMap, onOpenPerson: () => {}, viewerFamilyId: null, today }));
    });

    expect(host.textContent).toContain("Owen MockinghamSon");
    expect(host.textContent).toContain("Ivy MockinghamDaughter");
    expect(host.textContent).toContain("Robin MockinghamChild");
    expect(host.textContent).toContain("Unread MockinghamChild");
    expect(host.textContent).toMatch(/Cal Mockingham[^A-Za-z]+ · mobile/);
    expect(host.textContent).not.toMatch(/Jack Mockingham(Child|Son|Daughter)/);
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
