// Family links for the demo backend, held in memory by the same rules as the database's functions,
// so the simulator flow can ask, accept, decline and remove, and read each back.
import type { FamilyBackend, FamilyWrite } from "@/data/familyBackend";
import type { SetupFamily } from "@/data/setupWrites";
import type { FamilyCandidate, FamilyGender, FamilyRow, FamilySide, WaitingFamilyRequest } from "@/shared/familyLinks";
import { shownFirstName } from "@/shared/familyLinks";
import { displayName, type NameParts } from "@/shared/names";

import type { DemoDeletions } from "./deletion";

export type DemoFamilyPerson = NameParts & {
  id: string;
  avatar_url: string | null;
  gender: FamilyGender;
  family_id: string | null;
  hidden: boolean;
  pending: boolean;
  has_login: boolean;
};

type Link = { id: string; parent: string; child: string };
/** `held` never reaches the person asked, who blocked the asker or declined them before. */
type Request = { id: string; asker: string; asked: string; is: FamilySide; reach: "shown" | "declined" | "held"; created_at: string };

export type DemoFamilySeed = { links: Link[]; requests: Request[] };

export type DemoFamilyHooks = {
  me: () => string;
  isAdmin: () => boolean;
  /** Everyone with a profile, deleted accounts left out. */
  people: () => DemoFamilyPerson[];
  /** Whether the member can see this person in the directory, by name alone included. */
  sees: (personId: string) => boolean;
  blocks: (blockerId: string, personId: string) => boolean;
  deletions?: DemoDeletions;
};

const RESULTS = 8;
const SUGGESTED = 5;
const opposite = (side: FamilySide): FamilySide => (side === "parent" ? "child" : "parent");
const byFirstName = (a: NameParts, b: NameParts) => shownFirstName(a).localeCompare(shownFirstName(b));

export function createDemoFamily(hooks: DemoFamilyHooks, seed: DemoFamilySeed) {
  let links = [...seed.links];
  let requests = seed.requests.map((r) => ({ ...r }));
  /** `asker:decliner`, kept after the asker cancels. */
  const declines = new Set<string>();
  let serial = 0;
  hooks.deletions?.onDelete((id) => {
    links = links.filter((l) => l.parent !== id && l.child !== id);
    requests = requests.filter((r) => r.asker !== id && r.asked !== id);
    for (const key of [...declines]) if (key.includes(id)) declines.delete(key);
  });

  const newId = () => `fa000000-0000-0000-0000-${String((serial += 1)).padStart(12, "0")}`;
  const person = (id: string) => hooks.people().find((p) => p.id === id);
  const refused = (code: string): FamilyWrite => ({ ok: false, code });
  const linkOf = (a: string, b: string) => links.find((l) => (l.parent === a && l.child === b) || (l.parent === b && l.child === a));
  const requestOf = (asker: string, asked: string) => requests.find((r) => r.asker === asker && r.asked === asked);
  const sameHousehold = (a: DemoFamilyPerson, b: DemoFamilyPerson) => !!a.family_id && a.family_id === b.family_id;

  function link(asker: string, asked: string, is: FamilySide) {
    links.push({ id: newId(), parent: is === "parent" ? asked : asker, child: is === "parent" ? asker : asked });
    requests = requests.filter((r) => !(r.asker === asker && r.asked === asked) && !(r.asker === asked && r.asked === asker));
    declines.delete(`${asker}:${asked}`);
    declines.delete(`${asked}:${asker}`);
  }

  /** What the search says about someone, from what the member already knows. */
  function refusal(from: DemoFamilyPerson, to: DemoFamilyPerson): string | null {
    if (linkOf(from.id, to.id)) return "family";
    if (sameHousehold(from, to)) return "household";
    if (requestOf(from.id, to.id)) return "asked";
    return hooks.blocks(from.id, to.id) ? "blocked" : null;
  }

  const CODES: Record<string, string> = { family: "FL002", household: "FL003", asked: "FL004", blocked: "FL005" };

  function ask(fromId: string, toId: string, is: FamilySide): FamilyWrite {
    const [from, to] = [person(fromId), person(toId)];
    if (!from || !to || from.id === to.id || from.pending || to.pending) return refused("FL001");
    const reason = refusal(from, to);
    if (reason) return refused(CODES[reason]);
    if (!from.has_login && !to.has_login) {
      link(from.id, to.id, is);
      return { ok: true };
    }
    const theirs = requestOf(to.id, from.id);
    // "You are my parent" and "you are my child" name the same direction.
    if (theirs && theirs.is === opposite(is)) {
      link(from.id, to.id, is);
      return { ok: true };
    }
    const held = declines.has(`${from.id}:${to.id}`) || hooks.blocks(to.id, from.id);
    if (theirs) {
      if (held) theirs.reach = "held";
      else requests = requests.filter((r) => r !== theirs);
    }
    requests.push({ id: newId(), asker: from.id, asked: to.id, is, reach: held ? "held" : "shown", created_at: new Date().toISOString() });
    return { ok: true };
  }

  /** The member answers for themselves; a church admin for someone without an account. */
  const actsFor = (id: string) => id === hooks.me() || (hooks.isAdmin() && person(id)?.has_login === false);

  function settle(requestId: string, accept: boolean): FamilyWrite {
    const found = requests.find((r) => r.id === requestId && r.reach === "shown" && actsFor(r.asked) && !person(r.asker)?.pending);
    if (!found) return { ok: false, gone: true };
    if (accept) link(found.asker, found.asked, found.is);
    else {
      found.reach = "declined";
      declines.add(`${found.asker}:${found.asked}`);
    }
    return { ok: true };
  }

  const nameOf = ({ first_name, last_name, preferred_name, suffix }: NameParts): NameParts => ({
    first_name,
    last_name,
    preferred_name: preferred_name ?? null,
    suffix: suffix ?? null,
  });

  function rowsOf(id: string): FamilyRow[] {
    const self = person(id);
    if (!self) return [];
    const row = (kind: FamilyRow["kind"], rowId: string, other: DemoFamilyPerson, is: FamilySide): FamilyRow => ({
      kind,
      id: rowId,
      person_id: other.id,
      person_is: is,
      ...nameOf(other),
      avatar_url: other.avatar_url,
      gender: other.gender,
      has_login: other.has_login,
      person_hidden: other.hidden,
      viewer_hidden: self.hidden,
    });
    return [
      ...links.flatMap((l) => {
        if (l.parent !== id && l.child !== id) return [];
        const other = person(l.parent === id ? l.child : l.parent);
        return other && !other.pending ? [row("link", l.id, other, l.parent === id ? "child" : "parent")] : [];
      }),
      ...(self.pending
        ? []
        : requests.flatMap((r) => {
            if (r.asker === id) {
              const other = person(r.asked);
              return other ? [row("sent", r.id, other, r.is)] : [];
            }
            const other = r.asked === id && r.reach === "shown" ? person(r.asker) : undefined;
            return other && !other.pending ? [row("got", r.id, other, opposite(r.is))] : [];
          })),
    ];
  }

  const candidate = (p: DemoFamilyPerson): FamilyCandidate => ({ id: p.id, ...nameOf(p), avatar_url: p.avatar_url, has_login: p.has_login });
  const matching = (query: string) => {
    const words = query.trim().toLowerCase();
    return (p: DemoFamilyPerson) =>
      words.length > 1 && !p.pending && [displayName(p), `${p.first_name} ${p.last_name}`].some((name) => name.toLowerCase().includes(words));
  };

  const waiting = (): WaitingFamilyRequest[] =>
    requests.flatMap((r) => {
      const [asker, asked] = [person(r.asker), person(r.asked)];
      if (r.reach !== "shown" || !asker || !asked || asker.pending || asked.pending || asked.has_login) return [];
      return [{ id: r.id, created_at: r.created_at, asked_is: r.is, asker: nameOf(asker), asked: nameOf(asked) }];
    });

  const backend: FamilyBackend = {
    async visibleFamilyLinks() {
      const me = person(hooks.me());
      if (!me || me.pending) return [];
      const shows = (p: DemoFamilyPerson) =>
        !p.pending &&
        (p.id === me.id || hooks.isAdmin() || sameHousehold(p, me) || (hooks.sees(p.id) && !p.hidden));
      return links.flatMap((l) => {
        const [parent, child] = [person(l.parent), person(l.child)];
        if (!parent || !child || sameHousehold(parent, child) || !shows(parent) || !shows(child)) return [];
        return [
          {
            parent_id: parent.id,
            parent_first_name: parent.first_name,
            parent_last_name: parent.last_name,
            parent_preferred_name: parent.preferred_name ?? null,
            parent_suffix: parent.suffix ?? null,
            child_id: child.id,
            child_first_name: child.first_name,
            child_last_name: child.last_name,
            child_preferred_name: child.preferred_name ?? null,
            child_suffix: child.suffix ?? null,
            child_gender: child.gender,
          },
        ];
      });
    },

    myFamily: async () => rowsOf(hooks.me()),

    async searchFamily(query) {
      const me = person(hooks.me());
      if (!me || me.pending) return [];
      return hooks
        .people()
        .filter((p) => p.id !== me.id && hooks.sees(p.id))
        .filter(matching(query))
        .slice(0, RESULTS)
        .map((p) => ({ ...candidate(p), refusal: refusal(me, p) }));
    },

    async suggestFamily() {
      const me = person(hooks.me());
      const lastName = me?.last_name?.trim().toLowerCase();
      if (!me || me.pending || !lastName) return [];
      return hooks
        .people()
        .filter((p) => p.id !== me.id && !p.pending && hooks.sees(p.id) && p.last_name?.trim().toLowerCase() === lastName)
        .filter((p) => refusal(me, p) === null)
        .sort(byFirstName)
        .slice(0, SUGGESTED)
        .map(candidate);
    },

    askFamily: async (personId, askedIs) => (hooks.sees(personId) ? ask(hooks.me(), personId, askedIs) : refused("FL001")),
    acceptFamily: async (requestId) => settle(requestId, true),
    declineFamily: async (requestId) => settle(requestId, false),

    async cancelFamily(requestId) {
      requests = requests.filter((r) => r.id !== requestId || !actsFor(r.asker));
      return { ok: true };
    },

    async removeFamily(linkId) {
      links = links.filter((l) => l.id !== linkId || !(hooks.isAdmin() || l.parent === hooks.me() || l.child === hooks.me()));
      return { ok: true };
    },

    memberFamily: async (memberId) => (hooks.isAdmin() ? rowsOf(memberId) : []),

    async searchMemberFamily(memberId, query) {
      const member = person(memberId);
      if (!hooks.isAdmin() || !member || member.has_login) return [];
      return hooks
        .people()
        .filter((p) => p.id !== memberId && refusal(member, p) === null)
        .filter(matching(query))
        .slice(0, RESULTS)
        .map(candidate);
    },

    addMemberFamily: async (memberId, personId, askedIs) =>
      hooks.isAdmin() && person(memberId)?.has_login === false ? ask(memberId, personId, askedIs) : refused("FL001"),
  };

  return {
    backend,
    /** Family requests on the church admin's Requests. */
    waiting,
    isLinked: (a: string, b: string) => !!linkOf(a, b),
    /** What finishing setup sends; true when one couldn't be sent. */
    askInSetup(fromId: string, family: SetupFamily | undefined): boolean {
      return (family?.asks ?? []).map(({ personId, is }) => ask(fromId, personId, is)).some((result) => !result.ok);
    },
  };
}
