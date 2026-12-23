import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Result = { data: unknown; error: { code: string; message: string } | null };

const FAILED: Result = { data: null, error: { code: "57014", message: "canceling statement" } };
const EVENT = { id: "00000000-0000-4000-8000-000000000001", org_id: "o1", group_id: "g1", series_id: null as string | null };

let event: typeof EVENT;
let asked: Result;
let answered: Result;
/** Each read of the questions: the table or function, and what it was asked for. */
let reads: [string, unknown][];
let form: Record<string, unknown> | null;

function from(table: string) {
  const chain = {
    select: () => chain,
    eq: (column: string, value: string) => {
      if (table === "event_questions") reads.push([table, { [column]: value }]);
      return chain;
    },
    maybeSingle: async () => ({ data: event, error: null }),
    then: (resolve: (r: Result) => unknown) => resolve(asked),
  };
  return chain;
}

async function rpc(fn: string, args: unknown) {
  reads.push([fn, args]);
  return answered;
}

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from, rpc }) }));
vi.mock("@/lib/groups/server", () => ({ requireActiveGroup: async (id: string) => ({ id, name: "Grace", permissions: [] }) }));
vi.mock("@/lib/groups/settings", () => ({ getGroupSettings: async () => null }));
vi.mock("@/lib/events/hosts", () => ({
  getEventAccess: async () => ({ canManage: true, canDelete: true }),
  getEventHosts: async () => null,
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/pageTitle", () => ({ groupPageTitle: () => async () => ({}) }));
vi.mock("./EditEventForm", () => ({
  EditEventForm: (props: Record<string, unknown>) => {
    form = props;
    return "edit form";
  },
}));

const { default: EditEventPage } = await import("./page");

async function render() {
  const element = (await EditEventPage({ params: Promise.resolve({ groupId: "g1", id: event.id }) })) as ReactElement;
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  event = { ...EVENT };
  reads = [];
  form = null;
  asked = {
    data: [
      { id: "q2", kind: "short_answer", prompt: "A song?", is_required: false, position: 2, event_question_choices: [] },
      {
        id: "q1",
        kind: "choice",
        prompt: "Meal",
        is_required: true,
        position: 1,
        event_question_choices: [{ id: "c1", label: "Chicken", position: 1 }],
      },
    ],
    error: null,
  };
  answered = { data: ["q1"], error: null };
});

describe("the questions the edit form gets", () => {
  it("are this event's, with the ones people have answered", async () => {
    expect(await render()).toContain("edit form");
    expect(form?.questions).toEqual({
      asked: [
        { id: "q1", kind: "choice", prompt: "Meal", is_required: true, choices: [{ id: "c1", label: "Chicken" }] },
        { id: "q2", kind: "short_answer", prompt: "A song?", is_required: false, choices: [] },
      ],
      answeredIds: ["q1"],
    });
    expect(reads).toEqual([
      ["event_questions", { event_id: EVENT.id }],
      ["event_answered_questions", { _event_id: EVENT.id }],
    ]);
  });

  it("are null when the questions can't be read", async () => {
    asked = FAILED;
    expect(await render()).toContain("edit form");
    expect(form?.questions).toBeNull();
  });

  it("are null when the answered ones can't be read", async () => {
    answered = FAILED;
    expect(await render()).toContain("edit form");
    expect(form?.questions).toBeNull();
  });

  it("are null, with no read, for a date edited on its own", async () => {
    event = { ...EVENT, series_id: "00000000-0000-4000-8000-000000000002" };
    expect(await render()).toContain("edit form");
    expect(form?.questions).toBeNull();
    expect(reads).toEqual([]);
  });
});
