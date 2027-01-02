import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const SRC = join(__dirname, "..");
const HOOKS = ["shared/useLoad.ts", "shared/useKeptLoad.ts", "shared/useReads.ts"];

/**
 * Every read that starts from a loading state each time, and why. Add a file here only for an edit form,
 * or an Add or Send page: an ordinary page uses useKeptLoad, so it shows at once when it is opened again.
 */
const FRESH: Record<string, string> = {
  "app/(member)/g/[groupId]/group/about-edit/_layout.tsx": "Edit About",
  "app/(member)/g/[groupId]/group/prayer/new.tsx": "Share a request",
  "app/(member)/profile/household-edit.tsx": "Edit household",
  "app/(member)/profile/household-member/[id].tsx": "Edit a household member",
  "app/(member)/profile/profile-edit.tsx": "Edit profile",
  "app/(member)/setup/_layout.tsx": "The forms that set up a profile",
  "member/MemberContext.tsx": "Who is signed in, read once as the app opens",
  "screens/about/AddLeader.tsx": "Add a leader to About",
  "screens/account/SignOut.tsx": "Says what signing out does to messages before it is done, so never from an earlier answer",
  "screens/announcements/EditAnnouncementScreen.tsx": "Edit announcement",
  "screens/calendar/AssignSomeone.tsx": "Choose who brings an item",
  "screens/calendar/CoHosts.tsx": "Add and change co-hosts",
  "screens/calendar/EventForm.tsx": "Add and Edit event",
  "screens/calendar/ItemForm.tsx": "Add and Edit an event's item",
  "screens/calendar/SendMessageForm.tsx": "Send a message to an event",
  "screens/churchAdmin/EditMember.tsx": "Edit member",
  "screens/churchAdmin/GroupLeaders.tsx": "Add leader; the list of leaders is kept",
  "screens/churchAdmin/HouseholdForm.tsx": "Edit household as a church admin",
  "screens/churchAdmin/HouseholdPersonForm.tsx": "Add and Edit a person in a household",
  "screens/churchAdmin/InvitePerson.tsx": "Invite a person",
  "screens/churchAdmin/Reports.tsx": "Nothing of a report is kept once the page closes",
  "screens/churchAdmin/RoleChanges.tsx": "A list read a page at a time, which each new read starts again",
  "screens/give/FundForm.tsx": "Add and Edit fund",
  "screens/groupSettings/AddMember.tsx": "Add member",
  "screens/groupSettings/Details.tsx": "Edit the group's details",
  "screens/groupSettings/EditMember.tsx": "Edit a member's group profile",
  "screens/groupSettings/LabelChoices.tsx": "Apply and remove labels for the people chosen",
  "screens/groupSettings/LabelForm.tsx": "Add and Edit label",
  "screens/groupSettings/LabelMembers.tsx": "Choose people to label",
  "screens/groupSettings/PermissionsEditor.tsx": "Give and change permissions",
  "screens/groupSettings/PrayerTeamSection.tsx": "Part of the group's details form",
  "screens/groups/GroupForm.tsx": "Add a group",
  "screens/lessons/LessonForm.tsx": "Add and Edit lesson",
  "screens/lessons/SeriesForm.tsx": "Add and Edit series",
  "screens/links/JoinGroup.tsx": "Join a group from a link",
  "screens/links/JoinHousehold.tsx": "Join a household from a link",
  "screens/links/SetupAccount.tsx": "Set up an account from a link",
  "screens/memberAccount/AdminMemberForm.tsx": "Invite to two42 and Link to account as a church admin",
  "screens/memberAccount/GroupMemberForm.tsx": "Invite to two42 and Link to account from a group",
  "screens/messages/NewMessage.tsx": "New message",
  "screens/messages/useConversation.ts": "Opens a conversation, which keptConversations.ts keeps",
  "screens/serving/AssignSheet.tsx": "Put someone on a date",
  "screens/serving/EmailTeamForm.tsx": "Email the team",
  "screens/serving/RosterAdd.tsx": "Add a person to a team",
  "screens/serving/SignupSheet.tsx": "Sign up for a date",
  "screens/serving/TeamAboutForm.tsx": "Edit a team's About",
  "screens/serving/TeamForm.tsx": "Add and Edit team",
  "screens/serving/TeamItemForm.tsx": "Add a link or a PDF, and Edit title",
  "screens/serving/TeamPermissionsForm.tsx": "Change what a team gives its members",
  "screens/serving/TeamSettingsForm.tsx": "Edit a team's settings",
  "screens/supperClub/HostScreens.tsx": "The host's forms",
  "screens/supperClub/SignUpScreen.tsx": "Sign up for Supper club",
  "screens/supperClub/leader/LeaderForms.tsx": "The leader's forms",
  "screens/supperClub/leader/RotationFormScreen.tsx": "Add and Edit rotation",
  "screens/useOwnProfile.ts": "The four forms that edit the viewer's own details",
};

/** Files that hold a form and an ordinary page, or a read for each. */
const BOTH = ["screens/churchAdmin/GroupLeaders.tsx", "screens/useOwnProfile.ts"];

type Call = { path: string; hook: string; name: string; read: string; deps: string };

function calls(path: string, text: string): Call[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Call[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^use(Kept)?Load$/.test(node.expression.text)) {
      const [name, read, deps] = node.arguments.map((argument) => argument.getText().replace(/\s+/g, " "));
      found.push({ path, hook: node.expression.text, name, read, deps });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const all = sources(SRC)
  .map((path) => relative(SRC, path))
  .filter((path) => !HOOKS.includes(path))
  .flatMap((path) => calls(path, readFileSync(join(SRC, path), "utf8")));
const kept = all.filter((call) => call.hook === "useKeptLoad");
const fresh = new Set(all.filter((call) => call.hook === "useLoad").map((call) => call.path));

it("starts from a loading state only on a form, or an Add or Send page", () => {
  expect([...fresh].filter((path) => !FRESH[path])).toEqual([]);
});

it("lists no page that has stopped reading that way", () => {
  expect(Object.keys(FRESH).filter((path) => !fresh.has(path))).toEqual([]);
});

it("never shows a form what an earlier opening left", () => {
  expect(kept.filter((call) => FRESH[call.path] && !BOTH.includes(call.path)).map((call) => call.path)).toEqual([]);
});

it("gives each kept read a name of its own, written out, and one read the same name everywhere", () => {
  expect(kept.filter((call) => !/^"[A-Za-z]+"$/.test(call.name)).map((call) => `${call.path} ${call.name}`)).toEqual([]);
  const byName = new Map<string, Call>();
  const clashes = kept.filter((call) => {
    const first = byName.get(call.name) ?? call;
    byName.set(call.name, first);
    return first.read !== call.read || first.deps !== call.deps;
  });
  expect(clashes.map((call) => `${call.path} ${call.name}`)).toEqual([]);
});

it("finds each call, with and without a type", () => {
  const page = `
    const a = useLoad(() => read(), [id], ROUTE);
    const b = useKeptLoad<Thing>("thing", () => read(), [id], ROUTE);
    const c = usePageLoad(() => read());
  `;
  expect(calls("page.tsx", page).map(({ hook, name, deps }) => [hook, name, deps])).toEqual([
    ["useLoad", "() => read()", "ROUTE"],
    ["useKeptLoad", '"thing"', "[id]"],
  ]);
});
