import { Flag, Lock, MessageCircle, Server, Smartphone, type LucideIcon } from "lucide-react";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import { configuredAppStoreLink } from "@/lib/messages/links";
import { configuredTestFlightLink } from "@/lib/messages/testFlight";
import { getMessagesOn, getUnreadConversations } from "@/lib/messages/web";
import { pageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";

export const generateMetadata = () => pageTitle("Messages");

const TESTFLIGHT_APP = "https://apps.apple.com/app/testflight/id899247664";

const PRIVACY: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: Lock,
    title: "End-to-end encrypted",
    text: "Only the people in each chat can read your messages, not your church and not two42.",
  },
  {
    icon: Server,
    title: "What two42 stores",
    text: "Who is in each conversation and when each message was sent.",
  },
  {
    icon: Flag,
    title: "If you report a message",
    text: "Your phone sends a readable copy of it with the report.",
  },
  {
    icon: Smartphone,
    title: "Why it's only in the app",
    text: "A web page can't keep messages private in this way.",
  },
];

function Step({ number, children }: { number: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-base font-semibold text-secondary-foreground"
      >
        {number}
      </span>
      <div className="space-y-3 pt-0.5">{children}</div>
    </li>
  );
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
  const testFlight = appStore ? null : configuredTestFlightLink();
  const getApp = appStore ?? testFlight;

  return (
    <PageContainer size="reading">
      <PageHeader title="Messages" />
      <div className="space-y-10">
        <p className="text-lg text-foreground">Read and send messages in the two42 iPhone app.</p>

        {!!unread && (
          <p
            role="status"
            className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-lg font-semibold text-foreground"
          >
            <MessageCircle aria-hidden="true" className="size-6 shrink-0 text-brand-primary-text" />
            {unread === 1 ? "1 conversation has new messages." : `${unread} conversations have new messages.`}
          </p>
        )}

        <section aria-labelledby="get-the-app" className="space-y-4">
          <h2 id="get-the-app" className="font-serif text-2xl font-medium text-foreground">
            Get the app
          </h2>
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-4">
              <Image src="/apple-icon.png" alt="" width={64} height={64} className="size-16 shrink-0 rounded-2xl" />
              <div>
                <h3 className="text-lg font-semibold text-foreground">two42 for iPhone</h3>
                <p className="text-base text-muted-foreground">
                  {appStore && "Free in the App Store."}
                  {testFlight &&
                    "In testing. You install it with TestFlight, Apple's free app for trying apps early."}
                  {!getApp && "The two42 iPhone app is coming soon."}
                </p>
              </div>
            </div>

            {appStore && (
              <a href={appStore} className={`${buttonVariants({ size: "lg" })} mt-6`}>
                App Store
              </a>
            )}

            {testFlight && (
              <ol className="mt-6 space-y-6 border-t border-border pt-6 text-base text-foreground">
                <Step number={1}>
                  <p>Install TestFlight from the App Store.</p>
                  <a href={TESTFLIGHT_APP} className={buttonVariants({ size: "lg", variant: "outline" })}>
                    Get TestFlight
                  </a>
                </Step>
                <Step number={2}>
                  <p>
                    Open the two42 invitation, then tap <strong>Accept</strong> and <strong>Install</strong>.
                  </p>
                  <a href={testFlight} className={buttonVariants({ size: "lg" })}>
                    Get two42
                  </a>
                </Step>
                <Step number={3}>
                  <p>Open two42 and sign in with the email and password you use here.</p>
                </Step>
              </ol>
            )}

            {getApp && (
              <div className="mt-6 hidden items-center gap-6 border-t border-border pt-6 lg:flex">
                {/* Literal black on white, not theme colors: a dark theme must not invert the code. */}
                <QRCodeSVG
                  value={getApp}
                  level="M"
                  marginSize={4}
                  size={144}
                  fgColor="#000000"
                  bgColor="#FFFFFF"
                  role="img"
                  aria-label="QR code to get the two42 iPhone app"
                  className="shrink-0 rounded-lg"
                />
                <p className="text-base text-foreground">On a computer? Scan this with your iPhone&apos;s camera.</p>
              </div>
            )}
          </div>
          <p className="text-base text-muted-foreground">The Android app is coming soon.</p>
        </section>

        <section aria-labelledby="message-privacy" className="space-y-4">
          <h2 id="message-privacy" className="font-serif text-2xl font-medium text-foreground">
            How your messages stay private
          </h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-5 sm:px-6">
            {PRIVACY.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4 py-5">
                <Icon aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-brand-primary-text" />
                <div>
                  <h3 className="text-base font-semibold text-foreground">{title}</h3>
                  <p className="text-base text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </PageContainer>
  );
}
