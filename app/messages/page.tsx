import { notFound, redirect } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import { siteConfig } from "@/lib/config";
import { configuredAppStoreLink, MESSAGES_PATH } from "@/lib/messages/links";
import { getMessagesOn, getUnreadConversations } from "@/lib/messages/web";
import { pageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";

export const generateMetadata = () => pageTitle("Messages");

function unreadLine(count: number | null): string {
  if (count === null) return "Couldn't check for new messages. Open the app to see them.";
  if (count === 0) return "No new messages.";
  return count === 1 ? "1 conversation has new messages." : `${count} conversations have new messages.`;
}

/**
 * Where the web sends people for Messages: the phone app. Rendered only when
 * the church has Messages on. A link here may name a person, group or team in
 * its query for the app to open; this page reads none of it.
 */
export default async function MessagesPage() {
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!profile || profile.role === "pending") redirect("/dashboard");
  if (!(await getMessagesOn())) notFound();

  const unread = await getUnreadConversations();
  const appStore = configuredAppStoreLink();
  const pageUrl = `${siteConfig.url}${MESSAGES_PATH}`;

  return (
    <PageContainer size="reading">
      <PageHeader title="Messages" />
      <div className="space-y-8">
        <div className="space-y-4 text-lg text-foreground">
          <p>
            Messages is in the two42 iPhone app. Your messages are end-to-end encrypted: only the people in each chat can
            read them, not your church and not two42.
          </p>
          <p className="text-base text-muted-foreground">
            two42 does store who is in each conversation and when each message was sent. If you report a message, your
            phone sends a readable copy of it with the report. A web page can&apos;t keep messages private in that way,
            so they are read and sent in the app.
          </p>
        </div>

        <p role="status" className="rounded-2xl border border-border bg-card p-5 text-lg font-semibold text-foreground">
          {unreadLine(unread)}
        </p>

        <section aria-labelledby="get-the-app" className="space-y-4">
          <h2 id="get-the-app" className="font-serif text-2xl font-medium text-foreground">
            Get the app
          </h2>
          {appStore ? (
            <div>
              <a href={appStore} className={buttonVariants({ size: "lg" })}>
                App Store
              </a>
            </div>
          ) : (
            <p className="text-base text-muted-foreground">
              There&apos;s no App Store link here yet. Ask a church admin how to get the app.
            </p>
          )}
          <p className="text-base text-muted-foreground">The Android app is coming soon.</p>

          {appStore && (
            <div className="hidden items-center gap-6 rounded-2xl border border-border bg-card p-5 lg:flex">
              {/* Literal black on white, not theme colors: a dark theme must not invert the code. */}
              <QRCodeSVG
                value={pageUrl}
                level="M"
                marginSize={4}
                size={160}
                fgColor="#000000"
                bgColor="#FFFFFF"
                role="img"
                aria-label="QR code for this page"
                className="shrink-0 rounded-lg"
              />
              <p className="text-base text-foreground">
                Scan with your iPhone&apos;s camera to open this page on it, then get the app from there.
              </p>
            </div>
          )}
        </section>
      </div>
    </PageContainer>
  );
}
