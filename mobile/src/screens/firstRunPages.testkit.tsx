import { act, cleanup, render, screen } from "@testing-library/react-native";
import { isValidElement, useEffect, type ReactElement } from "react";
import { StyleSheet } from "react-native";

import type { OwnProfile, Viewer } from "@/data/types";
import { SetupProvider, useSetup, type SetupStart } from "@/screens/setup/SetupContext";
import { EMPTY_PERSON } from "@/screens/setupForm";

export const VIEWER: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: false,
  firstName: "Riley",
  preferredName: null,
  lastName: "Sampleton",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};

export const PROFILE = {
  id: "u1",
  first_name: "Riley",
  last_name: "Sampleton",
  preferred_name: null,
  phone_mobile: "5555550100",
  phone_home: null,
  phone_work: null,
  birth_month: 3,
  birth_day: 4,
  birth_year: null,
  occupation: "Carpenter",
  employer: null,
  family_id: "h1",
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
  gender: null,
  avatar_url: null,
} as OwnProfile;

export const START: SetupStart = {
  viewer: VIEWER,
  profile: PROFILE,
  email: "riley.sampleton@example.test",
  householdName: "Sampleton Family",
  records: null,
};

/** Setup before a household is found, and what its search then finds. */
export const NO_HOUSEHOLD: SetupStart = { ...START, profile: { ...PROFILE, family_id: null }, householdName: null };

export const FOUND_HOUSEHOLD = {
  ok: true as const,
  matches: [{ id: "h1", family_name: "Sampleton Family", members: [{ id: "ava", name: "Ava Sampleton", relationship: "primary" as const, can_link: true, in_family: false }] }],
};

export const LIVE_GROUP = {
  kind: "live",
  groupId: "g1",
  groupName: "Group A",
  orgName: "Sample Organization",
  viewer: "signed_out",
} as never;

export const LIVE_HOUSEHOLD = {
  kind: "live",
  memberName: "Riley Sampleton",
  familyName: "Sampleton",
  inviteEmail: "riley@example.test",
  viewer: "signed_out",
} as never;

/** Gives the test the setup draft, to add a person or read what a step kept. */
export const draft: { current: ReturnType<typeof useSetup> | null } = { current: null };

function Draft() {
  const setup = useSetup();
  useEffect(() => {
    draft.current = setup;
  });
  return null;
}

export const inSetup = (step: ReactElement, start: SetupStart = START) => (
  <SetupProvider start={start}>
    <Draft />
    {step}
  </SetupProvider>
);

export const addSpouse = () =>
  act(async () => draft.current!.addPerson({ ...EMPTY_PERSON, first_name: "Jordan", last_name: "" }, "spouse"));

type Drawn = { type: string; props: Record<string, unknown>; children: (Drawn | string)[] | null };

const HANDLERS = new Set(["function", "undefined"]);

/** A value of a prop as plain data: a dynamic color as "light|dark", an element by its props. */
function plain(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(plain);
  if (isValidElement(value)) return plain(value.props);
  const { dynamic } = value as { dynamic?: { light: string; dark: string } };
  if (dynamic) return `${dynamic.light}|${dynamic.dark}`;
  const kept = Object.entries(value).filter(([, inner]) => !HANDLERS.has(typeof inner));
  return Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, inner]) => [name, plain(inner)]));
}

/** What the phone is given to draw, a line for each view: each style as the one object its list comes to, and no handlers. */
function outline(node: Drawn | string, depth = 0): string[] {
  const indent = "  ".repeat(depth);
  if (typeof node === "string") return [indent + JSON.stringify(node)];
  const props = Object.fromEntries(
    Object.entries(node.props).map(([name, value]) => [name, /style$/i.test(name) ? (StyleSheet.flatten(value as object) ?? {}) : value]),
  );
  return [
    `${indent}${node.type} ${JSON.stringify(plain(props))}`,
    ...(node.children ?? []).flatMap((child) => outline(child, depth + 1)),
  ];
}

export async function drawn(page: ReactElement): Promise<string> {
  await cleanup();
  await render(page);
  await act(async () => {});
  return drawnNow();
}

export function drawnNow(): string {
  const tree = screen.toJSON() as unknown as Drawn | Drawn[] | null;
  return [tree ?? []].flat().flatMap((node) => outline(node)).join("\n");
}
