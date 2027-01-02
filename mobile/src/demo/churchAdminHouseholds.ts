// Church admin's Households for the demo backend. The households, their members and the people
// listed without an account are the backend's, so a change here shows in its other reads too.
import type {
  ChurchHousehold,
  ChurchHouseholdsBackend,
  HouseholdAccount,
  HouseholdPayload,
  ListedPerson,
  ListedPersonInput,
} from "@/data/churchHouseholdsBackend";
import type { Viewer } from "@/data/types";
import { failureMessage } from "@/shared/errorCopy";

export type DemoHouseholdRow = Omit<ChurchHousehold, "members">;

export type DemoChurchHouseholdHooks = {
  /** Every household in the church as a read returns it, edits included. */
  households: () => DemoHouseholdRow[];
  membersIn: (householdId: string) => HouseholdAccount[];
  listedIn: (householdId: string) => ListedPerson[];
  /** Adds a household and returns its id. */
  add: (payload: HouseholdPayload) => string;
  save: (householdId: string, payload: HouseholdPayload) => void;
  /** Deletes the household: its members are left without one and the people listed in it go. */
  remove: (householdId: string) => void;
  /** Returns the stored value the household holds afterwards. */
  setPhoto: (householdId: string, photo: "picked" | null) => string | null;
  addPerson: (householdId: string, person: ListedPersonInput) => void;
  savePerson: (householdId: string, personId: string, person: ListedPersonInput) => void;
  removePerson: (personId: string) => void;
};

const byName = (a: { family_name: string }, b: { family_name: string }) => a.family_name.localeCompare(b.family_name);

export function createDemoChurchHouseholds(hooks: DemoChurchHouseholdHooks, isAdmin: () => boolean): ChurchHouseholdsBackend {
  const admin = (viewer: Viewer) => viewer.role === "admin" && isAdmin();
  const exists = (id: string) => hooks.households().some((h) => h.id === id);
  /** The household a listed person is in, or undefined when they are gone. */
  const householdOf = (personId: string) => hooks.households().find((h) => hooks.listedIn(h.id).some((p) => p.id === personId));
  const nameRefused = (person: ListedPersonInput) =>
    person.first_name.trim() ? null : { ok: false as const, message: "Enter a first name.", field: "first_name" as const };

  return {
    async adminHouseholds(viewer) {
      if (!admin(viewer)) return [];
      return hooks
        .households()
        .map((h) => ({ ...h, members: hooks.membersIn(h.id) }))
        .sort(byName);
    },

    async adminHousehold(viewer, householdId) {
      const found = admin(viewer) ? hooks.households().find((h) => h.id === householdId) : undefined;
      if (!found) return null;
      return { household: { ...found, members: hooks.membersIn(found.id) }, people: hooks.listedIn(found.id) };
    },

    async saveAdminHousehold(viewer, householdId, payload) {
      if (!admin(viewer) || (householdId && !exists(householdId))) {
        return { ok: false, message: failureMessage("save the household") };
      }
      if (!householdId) return { ok: true, id: hooks.add(payload) };
      hooks.save(householdId, payload);
      return { ok: true, id: householdId };
    },

    async deleteAdminHousehold(viewer, householdId) {
      if (!admin(viewer) || !exists(householdId)) return { ok: false, message: failureMessage("delete the household") };
      hooks.remove(householdId);
      return { ok: true };
    },

    async uploadHouseholdPhoto(householdId) {
      if (!isAdmin() || !exists(householdId)) return { ok: false, message: failureMessage("upload the household photo") };
      return { ok: true, stored: hooks.setPhoto(householdId, "picked") ?? "" };
    },

    async removeHouseholdPhoto(householdId) {
      if (!isAdmin() || !exists(householdId)) return { ok: false, message: failureMessage("remove the household photo") };
      hooks.setPhoto(householdId, null);
      return { ok: true };
    },

    async addListedPerson(householdId, person) {
      if (!isAdmin() || !exists(householdId)) return { ok: false, message: failureMessage(`add ${person.first_name}`, 403) };
      const refused = nameRefused(person);
      if (refused) return refused;
      hooks.addPerson(householdId, person);
      return { ok: true };
    },

    async saveListedPerson(personId, person) {
      const household = householdOf(personId);
      if (!isAdmin() || !household) return { ok: false, message: failureMessage(`save ${person.first_name}`, household ? 403 : 404) };
      const refused = nameRefused(person);
      if (refused) return refused;
      hooks.savePerson(household.id, personId, person);
      return { ok: true };
    },

    async removeListedPerson(person) {
      if (!isAdmin()) return { ok: false, message: failureMessage(`remove ${person.first_name}`, 403) };
      if (!householdOf(person.id)) return { ok: false, message: failureMessage(`remove ${person.first_name}`, 404), changed: true };
      hooks.removePerson(person.id);
      return { ok: true };
    },
  };
}
