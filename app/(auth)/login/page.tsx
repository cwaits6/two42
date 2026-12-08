import { headers } from "next/headers";
import { pageTitle } from "@/lib/pageTitle";
import { AppSignIn } from "./AppSignIn";
import { LoginForm } from "./LoginForm";

export const generateMetadata = () => pageTitle("Sign in");

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if ((await searchParams).from === "app") {
    // The app opens this address directly ("none"); a link on a page, ours or
    // another site's, is refused so a code cannot be fired from one.
    const site = (await headers()).get("sec-fetch-site");
    return <AppSignIn opened={site === null || site === "none"} />;
  }
  return <LoginForm />;
}
