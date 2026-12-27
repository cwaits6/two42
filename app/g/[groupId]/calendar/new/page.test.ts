import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";

let permissions: string[];
let copy: unknown;
const asked = vi.fn();

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
}));
vi.mock("@/lib/groups/server", () => ({
  requireGroupPermission: async (id: string, permission: string) => {
    if (!permissions.includes(permission)) throw new Error("not found");
    return { id, name: "Grace", permissions };
  },
}));
const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: { org_id: "o1" } }) };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => chain }) }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
vi.mock("@/lib/groups/calendar", () => ({ getGroupCalendar: async () => ({ id: "c1" }) }));
vi.mock("@/lib/groups/settings", () => ({ getGroupSettings: async () => null }));
vi.mock("@/lib/calendar/sharing", () => ({ groupSharing: () => null }));
vi.mock("@/lib/events/reminders", () => ({ GROUP_REMINDERS_DEFAULT: {}, groupReminders: () => ({}) }));
vi.mock("@/lib/events/gettingThereRead", () => ({ getContactChoices: async () => [] }));
vi.mock("@/lib/messages/web", () => ({ getMessagesOn: async () => false }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/groups/pageTitle", () => ({ groupPageTitle: () => async () => ({}) }));
vi.mock("@/components/states/ErrorState", () => ({ ErrorState: () => null }));
vi.mock("@/components/events/NewEventForm", () => ({ NewEventForm: () => null }));
vi.mock("@/components/events/CopyEventLoader", () => ({ CopyEventLoader: () => null }));
vi.mock("@/lib/events/copySource", () => ({
  getEventCopy: async (...args: unknown[]) => {
    asked(...args);
    return copy;
  },
}));

const { ErrorState } = await import("@/components/states/ErrorState");
const { NewEventForm } = await import("@/components/events/NewEventForm");
const { CopyEventLoader } = await import("@/components/events/CopyEventLoader");
const { default: NewEventPage } = await import("./page");

function flatten(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((n) => flatten(n, out));
  else if (node && typeof node === "object" && "props" in node) {
    const element = node as ReactElement<{ children?: ReactNode }>;
    out.push(element);
    flatten(element.props.children, out);
  }
  return out;
}
const render = async (query: { copy?: string | string[]; occurrence?: string | string[] } = {}) =>
  flatten(await NewEventPage({ params: Promise.resolve({ groupId: "g1" }), searchParams: Promise.resolve(query) }));
const find = (elements: ReactElement[], type: unknown) => elements.find((e) => e.type === type);

beforeEach(() => {
  permissions = ["calendar"];
  copy = { event: { title: "Supper" }, contactChoices: [{ id: "u2" }], messagesOn: true, settings: {} };
  asked.mockReset();
});

describe("NewEventPage", () => {
  it("shows the ordinary form with no event named", async () => {
    const elements = await render();
    expect(find(elements, NewEventForm)!.props).not.toHaveProperty("copy");
    expect(asked).not.toHaveBeenCalled();
  });

  it("hands the form the event to copy, as the date asked for has it", async () => {
    const elements = await render({ copy: "e1", occurrence: "2026-06-12T23:00:00.000Z" });
    expect(asked.mock.calls[0][1]).toEqual({
      eventId: "e1",
      occurrence: "2026-06-12T23:00:00.000Z",
      viewer: { id: "me", orgId: "o1" },
      timeZone: "America/New_York",
    });
    expect(find(elements, CopyEventLoader)!.props).toMatchObject({ copy, groupId: "g1", calendarId: "c1", messagesOn: true });
  });

  it("shows the load error and no form when a part couldn't be read", async () => {
    copy = "failed";
    const elements = await render({ copy: "e1" });
    expect(find(elements, ErrorState)!.props).toMatchObject({ thing: "the event" });
    expect(find(elements, CopyEventLoader)).toBeUndefined();
  });

  it("finds nothing for an event that isn't there, or an address naming two", async () => {
    copy = "gone";
    await expect(render({ copy: "e1" })).rejects.toThrow("not found");
    await expect(render({ copy: ["e1", "e2"] })).rejects.toThrow("not found");
  });

  it("refuses a person who can't add events as Add event does, before it reads anything", async () => {
    permissions = [];
    await expect(render()).rejects.toThrow("not found");
    await expect(render({ copy: "e1" })).rejects.toThrow("not found");
    expect(asked).not.toHaveBeenCalled();
  });
});
