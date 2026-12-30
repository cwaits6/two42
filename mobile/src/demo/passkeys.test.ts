import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

async function signedIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

it("offers a passkey to Ivy alone, once, and signs in with it until it is deleted", async () => {
  const { backend, viewer } = await signedIn("ivy.stubbins@example.test");
  await expect(backend.passkeys.claimOffer(viewer)).resolves.toBe(true);
  await expect(backend.passkeys.claimOffer(viewer)).resolves.toBe(false);
  await expect(backend.passkeys.add(viewer)).resolves.toEqual({ ok: true, opensBackup: null });
  await backend.auth.signOut();
  await expect(backend.passkeys.signIn()).resolves.toEqual({ ok: true });
  expect((await backend.viewer())!.userId).toBe(viewer.userId);
  const { passkeys } = await backend.passkeys.state();
  expect(passkeys).toMatchObject([{ lastUsedAt: expect.any(String), opensBackup: false }]);
  await backend.passkeys.delete([passkeys[0].id]);
  await backend.auth.signOut();
  await expect(backend.passkeys.signIn()).resolves.toEqual({ ok: false, why: "cancelled" });
});

it("offers nobody else one, and a passkey added while backup is on opens it", async () => {
  const { backend, viewer } = await signedIn("ava.sampleton@example.test");
  await expect(backend.passkeys.claimOffer(viewer)).resolves.toBe(false);
  await backend.turnOnBackup(viewer, "passkey");
  await expect(backend.passkeys.add(viewer)).resolves.toEqual({ ok: true, opensBackup: true });
});
