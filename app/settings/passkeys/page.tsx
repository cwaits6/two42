import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { PASSKEY_COPY } from "@/lib/auth/passkeys";
import { pageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { PasskeyList } from "./PasskeyList";

export const generateMetadata = () => pageTitle("Passkeys");

export default async function PasskeysPage() {
  if (!(await getOptionalUser())) redirect("/login?redirect=/settings/passkeys");
  return (
    <PageContainer>
      {/* A plain link: this page's leave to make a passkey ends with its document. */}
      { }
      <a
        href="/settings"
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-base font-semibold text-brand-primary-text underline underline-offset-4 hover:text-foreground"
      >
        <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        Back to Settings
      </a>
      <PageHeader title={PASSKEY_COPY.title} subtitle={PASSKEY_COPY.about} />
      <PasskeyList />
    </PageContainer>
  );
}
