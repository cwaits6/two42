import { pageTitle } from "@/lib/pageTitle";
import { safeNext } from "@/lib/auth/safeNext";
import { AddPasskeyOffer } from "./AddPasskeyOffer";

export const generateMetadata = () => pageTitle("Add a passkey");

/** Shown once after signing in with a password, then on to `next`. */
export default async function AddPasskeyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { next } = await searchParams;
  return <AddPasskeyOffer next={safeNext(typeof next === "string" ? next : null)} />;
}
