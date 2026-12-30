import type { Passkey, PasskeyBackend } from "@/auth/passkeys";

/**
 * Ivy Stubbins, the one member the demo offers a passkey to, so every other
 * simulator flow signs in with a password and goes straight on.
 */
export const DEMO_OFFERED = "a0000000-0000-0000-0000-000000000126";

/** What the demo's server and phone do, for tests. */
export const demoPasskeys: { on: boolean; can: boolean } = { on: true, can: true };

/** Passkeys for the demo build, in memory. No system sheet shows: a simulator has no password app to make a real one in. */
export function createDemoPasskeys(world: {
  me: () => string | null;
  signInAs: (id: string) => boolean;
  backupOnHere: () => Promise<boolean | "locked">;
  now?: () => number;
}): PasskeyBackend {
  const now = world.now ?? Date.now;
  const kept: (Passkey & { of: string })[] = [];
  const offered = new Set<string>();
  let made = 0;

  const mine = () => kept.filter((p) => p.of === world.me());

  return {
    ready: async () => ({ ...demoPasskeys }),
    async signIn() {
      const newest = kept.at(-1);
      if (!newest) return { ok: false, why: "cancelled" };
      if (!world.signInAs(newest.of)) return { ok: false, why: "failed" };
      newest.lastUsedAt = new Date(now()).toISOString();
      return { ok: true };
    },
    forgetSignIn() {},
    async state() {
      const passkeys = mine().map(({ of: _of, ...passkey }) => passkey);
      return { passkeys, deletedOpensBackup: false, offerDue: world.me() === DEMO_OFFERED && passkeys.length === 0 && !offered.has(DEMO_OFFERED) };
    },
    async claimOffer() {
      const me = world.me();
      if (me !== DEMO_OFFERED || offered.has(me) || mine().length > 0) return false;
      offered.add(me);
      return true;
    },
    async add() {
      const me = world.me();
      if (!me) return { ok: false, why: "failed" };
      const here = await world.backupOnHere();
      const opensBackup = here === true;
      made += 1;
      kept.push({ of: me, id: `demo-passkey-${made}`, name: "Password app", createdAt: new Date(now()).toISOString(), lastUsedAt: null, opensBackup });
      return { ok: true, opensBackup: here === false ? null : opensBackup };
    },
    async delete(ids) {
      for (const passkey of mine().filter((p) => ids.includes(p.id))) kept.splice(kept.indexOf(passkey), 1);
      return true;
    },
  };
}
