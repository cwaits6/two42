import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { InvitePersonForm } from "./InvitePersonForm";
import { pageTitle } from "@/lib/pageTitle";
import { logError } from "@/lib/log";

export const generateMetadata = () => pageTitle("Invite member");

export default async function InvitePersonPage() {
  const supabase = await createClient();
  const { data, error } = await fetchAll((from, to) =>
    supabase
      .from("family_units")
      .select("id, family_name")
      .order("family_name", { ascending: true })
      .order("id")
      .range(from, to),
  );
  if (error) {
    logError("Invite person: failed to load households", error, { route: "/admin/members/invite" });
  }

  return (
    <PageContainer size="reading">
      <PageHeader
        title="Invite member"
        subtitle="Send an email invite to set up an account."
        backHref="/admin/members"
        backLabel="Back to Members"
      />
      <InvitePersonForm
        households={
          error
            ? null
            : (data ?? []).map((h) => ({ value: h.id, label: h.family_name }))
        }
      />
    </PageContainer>
  );
}
