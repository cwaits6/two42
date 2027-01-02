// Church admin's Households, each read and write the one the web's Households page makes, as the
// signed-in church admin: family_units through the admin arm of its policies, and the people listed
// without an account through the web's own routes. A write the policies narrow to nothing reports
// success with no rows, so every write selects what it touched and treats none as a failure.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { fetchAll } from "@/shared/fetchAll";

import { ReadError, type WriteResult } from "./backend";
import type {
  ChurchHousehold,
  ChurchHouseholdDetail,
  ChurchHouseholdsBackend,
  HouseholdAccount,
  HouseholdPayload,
  HouseholdSaved,
  ListedPerson,
  ListedPersonInput,
  ListedPersonSaved,
} from "./churchHouseholdsBackend";
import { callWeb, field, text, type WebAnswer } from "./householdWrites";
import { removeHouseholdPhoto, uploadHouseholdPhoto } from "./photos";
import type { Viewer } from "./types";

const HOUSEHOLDS = "/profile/admin/households";
const HOUSEHOLD = "/profile/admin/households/[id]";

const HOUSEHOLD_COLUMNS =
  "id, family_name, address_line1, address_line2, city, state, postal_code, phone_home, phone_profile_id, anniversary_month, anniversary_day, anniversary_year, photo_url";
const PERSON_COLUMNS = "id, first_name, last_name, preferred_name, relationship, birth_month, birth_day, birth_year, claimed_profile_id, listed_as_adult";

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

type HouseholdRow = Omit<ChurchHousehold, "members">;
type MemberRow = HouseholdAccount & { family_id: string };

function withMembers(households: HouseholdRow[], members: MemberRow[]): ChurchHousehold[] {
  const byHousehold = new Map<string, HouseholdAccount[]>();
  for (const { family_id, ...member } of members) {
    byHousehold.set(family_id, [...(byHousehold.get(family_id) ?? []), member]);
  }
  return households.map((h) => ({ ...h, members: byHousehold.get(h.id) ?? [] }));
}

export async function readAdminHouseholds(client: SupabaseClient, viewer: Viewer): Promise<ChurchHousehold[]> {
  const [households, members] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("family_units")
        .select(HOUSEHOLD_COLUMNS)
        .eq("org_id", viewer.orgId)
        .order("family_name", { ascending: true })
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, family_id")
        .eq("org_id", viewer.orgId)
        .not("family_id", "is", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (households.error) fail("Households read failed", households.error, HOUSEHOLDS, "family_units");
  if (members.error) fail("Household members read failed", members.error, HOUSEHOLDS, "profiles");
  return withMembers((households.data ?? []) as HouseholdRow[], (members.data ?? []) as MemberRow[]);
}

export async function readAdminHousehold(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string,
): Promise<ChurchHouseholdDetail | null> {
  const [household, members, people] = await Promise.all([
    client.from("family_units").select(HOUSEHOLD_COLUMNS).eq("org_id", viewer.orgId).eq("id", householdId).maybeSingle(),
    client
      .from("profiles")
      .select("id, first_name, last_name, preferred_name, suffix, family_id")
      .eq("org_id", viewer.orgId)
      .eq("family_id", householdId)
      .order("last_name", { ascending: true })
      .order("first_name", { ascending: true }),
    client
      .from("family_members")
      .select(PERSON_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("family_id", householdId)
      .order("relationship")
      .order("first_name"),
  ]);
  if (household.error) fail("Household read failed", household.error, HOUSEHOLD, "family_units");
  if (members.error) fail("Household members read failed", members.error, HOUSEHOLD, "profiles");
  // Deleting the household counts these people, so the page never opens on a list it couldn't read.
  if (people.error) fail("Household people read failed", people.error, HOUSEHOLD, "family_members");
  if (!household.data) return null;
  const [withPeople] = withMembers([household.data as HouseholdRow], (members.data ?? []) as MemberRow[]);
  const listed = (people.data ?? []) as ListedPerson[];
  const tiedTo = listed.flatMap((p) => p.claimed_profile_id ?? []);
  if (tiedTo.length === 0) return { household: withPeople, people: listed };
  const withoutAccount = await client.from("profiles").select("id").eq("org_id", viewer.orgId).eq("has_login", false).in("id", tiedTo);
  if (withoutAccount.error) fail("Household people read failed", withoutAccount.error, HOUSEHOLD, "profiles");
  const ids = new Set((withoutAccount.data ?? []).map((p) => p.id as string));
  return {
    household: withPeople,
    people: listed.map((p) => ({ ...p, isMemberWithoutAccount: !!p.claimed_profile_id && ids.has(p.claimed_profile_id) })),
  };
}

export async function saveAdminHousehold(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string | null,
  payload: HouseholdPayload,
): Promise<HouseholdSaved> {
  const { data, error } = householdId
    ? await client.from("family_units").update(payload).eq("org_id", viewer.orgId).eq("id", householdId).select("id")
    : await client
        .from("family_units")
        .insert({ ...payload, org_id: viewer.orgId })
        .select("id");
  const id = (data as { id: string }[] | null)?.[0]?.id;
  if (error || !id) {
    logError("Household save failed", error ?? { code: "no_rows" }, { route: HOUSEHOLD, step: "family_units" });
    return { ok: false, message: failureMessage("save the household") };
  }
  return { ok: true, id };
}

export async function deleteAdminHousehold(client: SupabaseClient, viewer: Viewer, householdId: string): Promise<WriteResult> {
  const { data, error } = await client
    .from("family_units")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("id", householdId)
    .select("id");
  if (error || !data?.length) {
    logError("Household delete failed", error ?? { code: "no_rows" }, { route: HOUSEHOLD, step: "family_units" });
    return { ok: false, message: failureMessage("delete the household") };
  }
  return { ok: true };
}

const statusOf = (answer: WebAnswer) => (answer === "signedOut" ? 401 : answer.status);

/** The route's message for a name it refused, on that field. */
function refusedName(body: unknown): { message: string; field: "first_name" | "last_name" } | null {
  const errors = field(body, "fieldErrors");
  for (const key of ["first_name", "last_name"] as const) {
    const message = text(field(errors, key));
    if (message) return { message, field: key };
  }
  return null;
}

async function sendPerson(
  client: SupabaseClient,
  path: string,
  method: "POST" | "PATCH",
  body: object,
  action: string,
): Promise<ListedPersonSaved> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, path, { method, body: JSON.stringify(body) });
  } catch (error) {
    logError("Household person save failed", error, { route: HOUSEHOLD, step: "family_members" });
    return { ok: false, message: failureMessage(action, "network") };
  }
  const status = statusOf(answer);
  const saved = answer === "signedOut" ? null : field(field(answer.body, "data"), "id");
  if ((status === 200 || status === 201) && typeof saved === "string") return { ok: true };
  const refused = answer === "signedOut" ? null : refusedName(answer.body);
  if (status === 400 && refused) return { ok: false, ...refused };
  logError("Household person save refused", { status }, { route: HOUSEHOLD, step: "family_members" });
  // A 200 without the row is the sign-in page a refused request is redirected to.
  return { ok: false, message: failureMessage(action, status === 200 ? 401 : status) };
}

export function addListedPerson(client: SupabaseClient, householdId: string, person: ListedPersonInput): Promise<ListedPersonSaved> {
  return sendPerson(client, "/api/admin/family-members", "POST", { family_id: householdId, ...person }, `add ${person.first_name}`);
}

export function saveListedPerson(client: SupabaseClient, personId: string, person: ListedPersonInput): Promise<ListedPersonSaved> {
  return sendPerson(
    client,
    `/api/admin/family-members/${encodeURIComponent(personId)}`,
    "PATCH",
    person,
    `save ${person.first_name}`,
  );
}

export async function removeListedPerson(
  client: SupabaseClient,
  person: Pick<ListedPerson, "id" | "first_name">,
): Promise<WriteResult> {
  const action = `remove ${person.first_name}`;
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/admin/family-members/${encodeURIComponent(person.id)}`, { method: "DELETE" });
  } catch (error) {
    logError("Household person remove failed", error, { route: HOUSEHOLD, step: "family_members" });
    // The request may have landed before the connection dropped, so the page reads again.
    return { ok: false, message: failureMessage(action, "network"), changed: true };
  }
  const status = statusOf(answer);
  if (status === 200 && answer !== "signedOut" && field(answer.body, "success") === true) return { ok: true };
  logError("Household person remove refused", { status }, { route: HOUSEHOLD, step: "family_members" });
  const message = failureMessage(action, status === 200 ? 401 : status);
  // Someone else removed them first: the page reads again rather than keep showing them.
  return status === 404 ? { ok: false, message, changed: true } : { ok: false, message };
}

export function createSupabaseChurchHouseholds(client: SupabaseClient): ChurchHouseholdsBackend {
  return {
    adminHouseholds: (viewer) => readAdminHouseholds(client, viewer),
    adminHousehold: (viewer, householdId) => readAdminHousehold(client, viewer, householdId),
    saveAdminHousehold: (viewer, householdId, payload) => saveAdminHousehold(client, viewer, householdId, payload),
    deleteAdminHousehold: (viewer, householdId) => deleteAdminHousehold(client, viewer, householdId),
    uploadHouseholdPhoto: (householdId, jpeg) => uploadHouseholdPhoto(client, householdId, jpeg),
    removeHouseholdPhoto: (householdId) => removeHouseholdPhoto(client, householdId),
    addListedPerson: (householdId, person) => addListedPerson(client, householdId, person),
    saveListedPerson: (personId, person) => saveListedPerson(client, personId, person),
    removeListedPerson: (person) => removeListedPerson(client, person),
  };
}
