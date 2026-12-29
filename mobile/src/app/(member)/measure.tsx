import { File, Paths } from "expo-file-system";
import { Redirect, useNavigationContainerRef, useRouter, type Href } from "expo-router";
import { useEffect } from "react";

import type { GroupMembership, Viewer } from "@/data/types";
import { logError } from "@/log";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { MEASURE, measure } from "@/shared/measure";
import { measurePages, openMany, type MeasuredKind, type MeasuredPage, type PageResult, type Phone } from "@/shared/measureRun";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

type Stage = "start" | "pages" | "many" | "done" | "failed";

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** How long the app rests at each stage, for scripts/measure-pages.sh to read the memory it holds. */
const REST_FOR_MEMORY_MS = 15_000;
/** Longer than a page takes to slide away. */
const BACK_MS = 800;

type Stack = { key: string; routes: { name: string; state?: unknown }[] };

/** The stack this page is in. */
function stackOf(state: unknown): Stack | null {
  const stack = state as Stack | undefined;
  if (!stack?.routes) return null;
  if (stack.routes.some((r) => r.name === "measure")) return stack;
  return stack.routes.reduce<Stack | null>((found, r) => found ?? stackOf(r.state), null);
}

function save(stage: Stage, pages: PageResult[], opened: number, loading: string[] = []): void {
  const file = new File(Paths.document, "measure.json");
  if (!file.exists) file.create();
  file.writeSync(JSON.stringify({ stage, opened, pages, loading }));
}

/** Every page to open, with a real event, person and team of this church, and what to open for the memory check. */
async function plan(viewer: Viewer, group: GroupMembership): Promise<{ pages: MeasuredPage[]; many: string[] }> {
  const [events, serving, church, directory] = await Promise.all([
    backend.upcomingEvents(viewer, group.groupId),
    backend.servingTeams(viewer, group),
    backend.churchPeople(viewer),
    backend.directory(viewer, [group.groupId]),
  ]);
  const event = events.find((e) => e.title === "Event 1") ?? events[0];
  const team = serving.teams.find((t) => t.name === "Team 1") ?? serving.teams[0];
  const person = directory.people.find((p) => p.family_id && p.id !== viewer.userId) ?? directory.people[0];
  // The offer to back messages up comes before the list until it is answered.
  await backend.setUpMessages(viewer);
  await backend.dismissBackupOffer(viewer);
  const chat = await backend.startDirect(viewer, person.id);
  const g = `/g/${group.groupId}`;
  const list = (kind: MeasuredKind, entries: [name: string, href: string | null][]) =>
    entries.flatMap(([name, href]) => (href ? [{ name, kind, href }] : []));
  return {
    pages: [
      ...list("page", [
        ["Home", g],
        ["Calendar", `${g}/calendar`],
        ["An event", `${g}/calendar/${event.id}`],
        ["Directory", `${g}/directory`],
        ["A person", `${g}/directory/person/${person.id}`],
        ["A household", person.family_id ? `${g}/directory/household/${person.family_id}` : null],
        ["Announcements", `${g}/announcements`],
        ["Prayer", `${g}/group/prayer`],
        ["Serving", `${g}/group/serving`],
        ["A team", `${g}/group/serving/${team.id}`],
        ["Lessons", `${g}/group/lessons`],
        ["Give", `${g}/group/give`],
        ["Supper club", `${g}/group/supper-club`],
        ["About", `${g}/group/about`],
        ["Messages", `${g}/messages`],
        ["A conversation", chat.ok ? `${g}/messages/${chat.conversationId}` : null],
        ["Group settings", `${g}/group/settings`],
        ["My profile", "/profile/my-profile"],
        ["Household", "/profile/household"],
        ["Church members", "/profile/admin/members"],
        ["A church member", `/profile/admin/members/${person.id}`],
        ["Church households", "/profile/admin/households"],
        ["Church groups", "/profile/admin/groups"],
      ]),
      ...list("edit", [
        ["Edit profile", "/profile/profile-edit"],
        ["Edit household", "/profile/household-edit"],
        ["Edit event", `${g}/calendar/edit/${event.id}`],
        ["Edit About", `${g}/group/about-edit`],
        ["Edit team", `${g}/group/serving/team-edit?teamId=${team.id}`],
        ["Edit a team's About", `${g}/group/serving/team-about?teamId=${team.id}`],
        ["Team settings", `${g}/group/serving/team-settings?teamId=${team.id}`],
        ["Group details", `${g}/group/settings/details`],
        ["Edit member", `/profile/admin/members/edit/${person.id}`],
      ]),
      ...list("add", [
        ["Add event", `${g}/calendar/new`],
        ["Share a request", `${g}/group/prayer/new`],
        ["Ask the team", `${g}/group/serving/email?teamId=${team.id}`],
        ["Add a person to a team", `${g}/group/serving/roster-add?teamId=${team.id}`],
        ["New message", `${g}/messages/new`],
        ["Add member", `${g}/directory/add-member`],
        ["Add lesson", `${g}/group/lessons/lesson-form`],
        ["Add fund", `${g}/group/give/fund`],
        ["Add household", "/profile/admin/households/form"],
        ["Send a message about an event", `/event-message?groupId=${group.groupId}&eventId=${event.id}`],
        ["Invite a person", "/profile/admin/invite"],
      ]),
    ],
    many: church.members.map((m) => `/profile/admin/members/${m.id}`),
  };
}

async function run(phone: Phone, leave: () => void, open: (href: string) => void, viewer: Viewer, group: GroupMembership): Promise<void> {
  measure.watchRequests(globalThis);
  let results: PageResult[] = [];
  try {
    const { pages, many } = await plan(viewer, group);
    // The script says when nothing else is driving the simulator.
    while (!new File(Paths.document, "measure-go").exists) await wait(500);
    // One set of tabs and nothing else, whatever the link found open. In a second set, never shown,
    // Messages would show its loading state for good.
    leave();
    await wait(BACK_MS);
    // The tabs open with their own pages, which would count in with the first page measured. Messages
    // shows its loading state until it is first opened.
    open(`/g/${group.groupId}/messages`);
    await wait(REST_FOR_MEMORY_MS);
    open(`/g/${group.groupId}/group`);
    await wait(REST_FOR_MEMORY_MS);
    // Every page would wait for it until the time ran out.
    if (measure.loading() > 0) throw new Error("Something is still loading before the first page is timed");
    save("start", [], 0);
    await wait(REST_FOR_MEMORY_MS);
    results = await measurePages(phone, pages);
    save("pages", results, 0);
    await wait(REST_FOR_MEMORY_MS);
    await openMany(phone, many, 200);
    save("many", results, 200);
    await wait(REST_FOR_MEMORY_MS);
    save("done", results, 200);
  } catch (error) {
    logError("Measuring stopped", error, { route: "/measure" });
    save("failed", results, 0, measure.stillLoading());
  }
}

// The run goes on while other pages cover this one, and there is only ever one.
let running = false;

/** Only a build made by scripts/measure-pages.sh opens this; nothing links to it. */
export default function MeasureScreen() {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const { viewer, groups } = useMember();
  const group = groups.find((g) => g.isLeader);

  useEffect(() => {
    if (!MEASURE || !viewer || !group || running) return;
    running = true;
    const base = `/g/${group.groupId}/group` as Href;
    const shown = () => (navigation.getCurrentRoute() as { key: string } | undefined)?.key;
    let baseKey: string | undefined;
    void run(
      {
        push: (href) => {
          baseKey = shown();
          router.push(href as Href);
        },
        // One step back from a page in another tab can end on that tab's own first page.
        back: async () => {
          router.back();
          await wait(BACK_MS);
          if (shown() === baseKey) return;
          router.navigate(base);
          await wait(BACK_MS);
        },
        shown,
        loading: measure.loading,
        requests: measure.requests,
        quiet: measure.quiet,
        now: () => performance.now(),
        frame,
        wait,
      },
      () =>
        navigation.dispatch({
          type: "RESET",
          target: stackOf(navigation.getRootState())?.key,
          payload: { index: 0, routes: [{ name: "g/[groupId]", params: { groupId: group.groupId } }] },
        }),
      (href) => router.navigate(href as Href),
      viewer,
      group,
    );
  }, [router, navigation, viewer, group]);

  if (!MEASURE) return <Redirect href="/" />;
  return (
    <Screen>
      <Text variant="heading">Measuring pages</Text>
    </Screen>
  );
}
