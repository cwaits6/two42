import { createElement, type ComponentType, type ReactElement } from "react";

import LessonsRoute from "@/app/(member)/g/[groupId]/group/lessons/index";
import LessonRoute from "@/app/(member)/g/[groupId]/group/lessons/[id]";
import SeriesRoute from "@/app/(member)/g/[groupId]/group/lessons/series/[id]";
import GiveRoute from "@/app/(member)/g/[groupId]/group/give/index";
import GroupRoute from "@/app/(member)/g/[groupId]/group/index";
import PrayerRoute from "@/app/(member)/g/[groupId]/group/prayer/index";
import RequestRoute from "@/app/(member)/g/[groupId]/group/prayer/[requestId]";
import AddRequestRoute from "@/app/(member)/g/[groupId]/group/prayer/new";
import ServingRoute from "@/app/(member)/g/[groupId]/group/serving/index";
import TeamRoute from "@/app/(member)/g/[groupId]/group/serving/[teamId]";
import AddPartyRoute from "@/app/(member)/g/[groupId]/group/supper-club/add-party";
import BringListRoute from "@/app/(member)/g/[groupId]/group/supper-club/bring-list";
import DateRoute from "@/app/(member)/g/[groupId]/group/supper-club/date";
import HostingDetailsRoute from "@/app/(member)/g/[groupId]/group/supper-club/hosting-details";
import SupperClubRoute from "@/app/(member)/g/[groupId]/group/supper-club/index";
import LengthRoute from "@/app/(member)/g/[groupId]/group/supper-club/length";
import MoveRoute from "@/app/(member)/g/[groupId]/group/supper-club/move";
import RotationRoute from "@/app/(member)/g/[groupId]/group/supper-club/rotation/[rotationId]/index";
import TablesRoute from "@/app/(member)/g/[groupId]/group/supper-club/rotation/[rotationId]/tables";
import RotationFormRoute from "@/app/(member)/g/[groupId]/group/supper-club/rotation-form";
import SignUpRoute from "@/app/(member)/g/[groupId]/group/supper-club/sign-up";
import SwitchGroup from "@/app/(member)/switch-group";
import { ReadError, type Backend } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { DEMO_GROUPS, SEED_PASSWORD } from "@/demo/seedPeople";
import { DEMO_SERVING_TEAM, DEMO_WELCOME_TEAM } from "@/demo/serving";
import { DEMO_SUPPER } from "@/demo/supperClub";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { AboutPage } from "./about/AboutPage";
import { FundForm } from "./give/FundForm";
import { PersonPicker } from "./give/PersonPicker";
import { personPicker } from "./give/pickPersonStore";
import { shell } from "./groupPages.mocks";
import { FindAGroup } from "./groups/FindAGroup";
import { GroupForm } from "./groups/GroupForm";
import { NextSupperCard } from "./homeCards/NextSupperCard";
import { ServingCards } from "./homeCards/ServingCards";
import { LessonForm } from "./lessons/LessonForm";
import { ManageSeries } from "./lessons/ManageSeries";
import { SeriesForm } from "./lessons/SeriesForm";
import { EmailTeamForm } from "./serving/EmailTeamForm";
import { RosterAdd } from "./serving/RosterAdd";
import { ServingStatsScreen } from "./serving/ServingStatsScreen";
import { sheetRequest } from "./serving/sheet";
import { SignupSheet } from "./serving/SignupSheet";
import { TeamAboutForm } from "./serving/TeamAboutForm";
import { TeamForm } from "./serving/TeamForm";
import { TeamItemForm } from "./serving/TeamItemForm";
import { TeamMembers } from "./serving/TeamMembers";
import { TeamSettingsForm } from "./serving/TeamSettingsForm";

/** Who opens a page: the church admin leads Group A, Zoe leads Group B, Ava leads a team, and Henry holds no permission. */
const PEOPLE = {
  admin: "admin@local.dev",
  zoe: "zoe.dummyfield@example.test",
  ava: "ava.sampleton@example.test",
  henry: "henry.mockingham@example.test",
};
export type Person = keyof typeof PEOPLE;

export const LESSON = "1e000000-0000-0000-0000-000000000003";
/** In Group B, added by Henry. */
export const HENRYS_LESSON = "1e000000-0000-0000-0000-000000000007";
export const SERIES = "5e000000-0000-0000-0000-000000000001";
export const FUND = "91000000-0000-0000-0000-000000000003";
export const FUND_TO_REVIEW = "91000000-0000-0000-0000-000000000004";

export const signedIn = {} as { viewer: Viewer; group: GroupMembership };

/** Signs the person in and puts them in the group. */
export async function signIn(person: Person, groupIndex: 0 | 1) {
  await backend.auth.signInWithPassword({ email: PEOPLE[person], password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  const groups = await backend.memberships(viewer);
  const group = groups.find((g) => g.groupId === DEMO_GROUPS[groupIndex].id)!;
  shell.member = { ...shell.member, viewer, groups };
  Object.assign(signedIn, { viewer, group });
}

export type GroupPage = {
  page: () => ReactElement;
  as: Person;
  /** 0 for Group A, 1 for Group B. */
  in: 0 | 1;
  params?: () => Promise<Record<string, string>> | Record<string, string>;
  before?: () => void;
  /** The read the page stands on: it fails to show the failed state, and never answers to show the loading one. */
  read?: keyof Backend;
  /** What that read answers when there is nothing to list. */
  empty?: unknown;
  /** Part of Home, which another ticket lays out, so it takes that page's colors. */
  part?: boolean;
};

const at = (Page: ComponentType) =>
  function page() {
    return createElement(Page);
  };
const team = (teamId = DEMO_SERVING_TEAM) => () => ({ teamId });
const supper = () => ({ supperId: DEMO_SUPPER.nextSupper });
const rotation = (rotationId = DEMO_SUPPER.rotationA) => () => ({ rotationId });
const firstRequest = async () => ({ requestId: (await backend.prayerBoard(signedIn.viewer, signedIn.group.groupId)).requests[0].id });
const signUpSheet = (kind: "signUp" | "change") => () => {
  const shared = { teamId: DEMO_SERVING_TEAM, date: "2026-12-27", today: "2026-12-17", userId: signedIn.viewer.userId };
  const spouse = { id: "spouse", name: "Noah" };
  sheetRequest.set(
    kind === "signUp"
      ? { ...shared, kind, spouse, extraDates: ["2027-01-03", "2027-01-10"] }
      : { ...shared, kind, spouse, signupId: "signup", attendeeIds: [shared.userId] },
  );
};
const choosePerson = () =>
  personPicker.set({
    title: "Who receives it",
    chosen: "1",
    nobody: true,
    members: [
      { id: "1", name: "Ava Sampleton", initials: "AS", photo: null },
      { id: "2", name: "Noah Sampleton", initials: "NS", photo: null },
    ],
    choose: jest.fn(),
  });
const NO_TEAMS = { today: "2026-12-17", teams: [], access: {}, settings: {}, rosters: {}, memberships: {}, covered: {} };
const NO_ROTATION = { rotation: null, data: null, partyPeople: [], groupPeople: [] };

/** Every page of the Group tab but Group settings and Edit About, with the sheets and Home's cards that open them. */
export const GROUP_PAGES: [name: string, page: GroupPage][] = [
  ["Group tab", { page: at(GroupRoute), as: "admin", in: 0 }],
  ["Switch group", { page: at(SwitchGroup), as: "henry", in: 0 }],
  ["About", { page: at(AboutPage), as: "henry", in: 0, read: "groupAbout", empty: { summary: "", meeting: null, leaders: [] } }],
  ["Find a group", { page: () => <FindAGroup closable addHref={() => "/find-a-group/add" as never} />, as: "henry", in: 0, read: "findAGroup", empty: { discoveryOn: true, creation: null, groups: [], pendingRequests: [] } }],
  ["Request a group", { page: () => <GroupForm kind="request" />, as: "henry", in: 0 }],
  ["Add a group", { page: () => <GroupForm kind="create" />, as: "admin", in: 0, read: "leaderChoices", empty: [] }],
  ["Prayer", { page: at(PrayerRoute), as: "henry", in: 0, read: "prayerBoard", empty: { requests: [], comments: {} } }],
  ["Request", { page: at(RequestRoute), as: "admin", in: 0, params: firstRequest, read: "prayerBoard", empty: { requests: [], comments: {} } }],
  ["Add request", { page: at(AddRequestRoute), as: "henry", in: 0 }],
  ["Serving", { page: at(ServingRoute), as: "admin", in: 0, read: "servingTeams", empty: NO_TEAMS }],
  ["a team as its lead", { page: at(TeamRoute), as: "ava", in: 0, params: team(), read: "servingTeam", empty: null }],
  ["a team as a member", { page: at(TeamRoute), as: "henry", in: 0, params: team() }],
  ["a team to join", { page: at(TeamRoute), as: "henry", in: 0, params: team(DEMO_WELCOME_TEAM) }],
  ["a team with requests", { page: at(TeamRoute), as: "admin", in: 0, params: team(DEMO_WELCOME_TEAM) }],
  ["Sign up sheet", { page: at(SignupSheet), as: "ava", in: 0, before: signUpSheet("signUp") }],
  ["Change sheet", { page: at(SignupSheet), as: "ava", in: 0, before: signUpSheet("change") }],
  ["Sign up sheet with no date", { page: at(SignupSheet), as: "ava", in: 0, before: () => sheetRequest.set(null) }],
  ["Team settings", { page: at(TeamSettingsForm), as: "ava", in: 0, params: team(), read: "servingTeamSettings", empty: null }],
  ["Ask the team", { page: at(EmailTeamForm), as: "ava", in: 0, params: team(), read: "servingTeam", empty: null }],
  ["Team About form", { page: at(TeamAboutForm), as: "admin", in: 0, params: team(DEMO_WELCOME_TEAM), read: "teamReading" }],
  ["Add link", { page: at(TeamItemForm), as: "admin", in: 0, params: () => ({ teamId: DEMO_WELCOME_TEAM, kind: "link" }) }],
  ["Add PDF", { page: at(TeamItemForm), as: "admin", in: 0, params: () => ({ teamId: DEMO_WELCOME_TEAM, kind: "pdf" }) }],
  ["Edit title", { page: at(TeamItemForm), as: "admin", in: 0, params: () => ({ teamId: DEMO_WELCOME_TEAM, kind: "title", itemId: "7b000000-0000-0000-0000-000000000001", title: "Welcome slides" }) }],
  ["Add team", { page: at(TeamForm), as: "admin", in: 0, read: "servingTeamsAdmin" }],
  ["Edit team", { page: at(TeamForm), as: "admin", in: 0, params: team() }],
  ["Team members", { page: at(TeamMembers), as: "admin", in: 0, params: team(), read: "servingTeamsAdmin" }],
  ["Add person", { page: at(RosterAdd), as: "admin", in: 0, params: () => ({ teamId: DEMO_SERVING_TEAM, name: "Serving Team" }), read: "servingTeamRoster", empty: { members: [], candidates: [], coupleHouseholds: [], hiddenCount: 0 } }],
  ["Serving stats", { page: at(ServingStatsScreen), as: "admin", in: 0, read: "servingStats", empty: { teams: [], rows: [] } }],
  ["Supper club as a member", { page: at(SupperClubRoute), as: "henry", in: 0, read: "supperClub" }],
  ["Supper club as its leader", { page: at(SupperClubRoute), as: "admin", in: 0 }],
  ["Supper club taking sign-ups", { page: at(SupperClubRoute), as: "henry", in: 1 }],
  ["Supper club sign-up", { page: at(SignUpRoute), as: "henry", in: 1, read: "supperClub" }],
  ["Supper club waitlist", { page: at(SignUpRoute), as: "admin", in: 0, params: () => ({ mode: "waitlist" }) }],
  ["What guests bring", { page: at(BringListRoute), as: "henry", in: 0, params: supper, read: "supperClub" }],
  ["Move supper", { page: at(MoveRoute), as: "henry", in: 0, params: supper, read: "supperClub" }],
  ["Change length", { page: at(LengthRoute), as: "henry", in: 0, params: supper, read: "supperClub" }],
  ["Rotation", { page: at(RotationRoute), as: "admin", in: 0, params: rotation(), read: "supperRotation", empty: NO_ROTATION }],
  ["Rotation taking sign-ups", { page: at(RotationRoute), as: "zoe", in: 1, params: rotation(DEMO_SUPPER.rotationB) }],
  ["Tables", { page: at(TablesRoute), as: "admin", in: 0, params: rotation(), read: "supperTables", empty: { ...NO_ROTATION, draft: null, pastTables: [] } }],
  ["Add rotation", { page: at(RotationFormRoute), as: "zoe", in: 1, read: "supperRotationForm" }],
  ["Edit rotation", { page: at(RotationFormRoute), as: "zoe", in: 1, params: rotation(DEMO_SUPPER.rotationB) }],
  ["Add date", { page: at(DateRoute), as: "zoe", in: 1, params: rotation(DEMO_SUPPER.rotationB), read: "supperRotation", empty: NO_ROTATION }],
  ["Sign someone up", { page: at(AddPartyRoute), as: "zoe", in: 1, params: rotation(DEMO_SUPPER.rotationB), read: "supperRotation", empty: NO_ROTATION }],
  ["Hosting details", { page: at(HostingDetailsRoute), as: "admin", in: 0, params: () => ({ rotationId: DEMO_SUPPER.rotationA, partyId: DEMO_SUPPER.hostParty }), read: "supperRotation", empty: NO_ROTATION }],
  ["Lessons", { page: at(LessonsRoute), as: "admin", in: 0, read: "lessons", empty: { lessons: [], series: [] } }],
  ["a lesson", { page: at(LessonRoute), as: "admin", in: 0, params: () => ({ id: LESSON }), read: "lesson", empty: null }],
  ["a series", { page: at(SeriesRoute), as: "admin", in: 0, params: () => ({ id: SERIES }), read: "lessonSeries", empty: null }],
  ["Series", { page: at(ManageSeries), as: "admin", in: 0, read: "manageSeries", empty: [] }],
  ["Add lesson", { page: () => <LessonForm />, as: "admin", in: 0, read: "lessonForm", empty: { series: [], lesson: null } }],
  ["Edit lesson", { page: () => <LessonForm id={HENRYS_LESSON} />, as: "henry", in: 1 }],
  ["Add series", { page: () => <SeriesForm />, as: "admin", in: 0 }],
  ["Edit series", { page: () => <SeriesForm id={SERIES} />, as: "admin", in: 0, read: "seriesForEdit", empty: null }],
  ["Give", { page: at(GiveRoute), as: "henry", in: 0, read: "give", empty: { funds: [], canAdd: true, canManageGiving: false, stewardsCanManage: true, today: "2026-12-17", hidden: [], hiddenReference: null } }],
  ["Give as its leader", { page: at(GiveRoute), as: "zoe", in: 1 }],
  ["Add fund", { page: () => <FundForm />, as: "zoe", in: 1, read: "fundForm" }],
  ["Review fund", { page: () => <FundForm id={FUND_TO_REVIEW} />, as: "zoe", in: 1 }],
  ["Edit fund as its recipient", { page: () => <FundForm id={FUND} />, as: "henry", in: 1 }],
  ["a person to receive a fund", { page: at(PersonPicker), as: "zoe", in: 1, before: choosePerson }],
  ["serving cards", { page: at(ServingCards), as: "henry", in: 0, read: "servingHome", part: true }],
  ["supper card", { page: at(NextSupperCard), as: "henry", in: 0, read: "nextSupper", part: true }],
];

export function groupPage(name: string): GroupPage {
  return GROUP_PAGES.find(([known]) => known === name)![1];
}

/** The page as its person opens it. */
export async function opened(page: GroupPage): Promise<ReactElement> {
  await signIn(page.as, page.in);
  shell.params = (await page.params?.()) ?? {};
  shell.options = {};
  page.before?.();
  return <GroupContext.Provider value={{ ...signedIn }}>{page.page()}</GroupContext.Provider>;
}

const spied = (read: keyof Backend) => jest.spyOn(backend as unknown as Record<string, () => Promise<unknown>>, read);

/** Each makes the next reads of the page answer that way, until the mocks are restored. */
export const failing = (read: keyof Backend) => spied(read).mockRejectedValue(new ReadError("ABCD2345"));
export const waiting = (read: keyof Backend) => spied(read).mockReturnValue(new Promise(() => {}));
export const answering = (read: keyof Backend, answer: unknown) => spied(read).mockResolvedValue(answer);
