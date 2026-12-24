import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { messagesHref } from "@/lib/messages/links";
import { cn } from "@/lib/utils";

/**
 * A group's, team's or event's way into its chat. The chat itself is in the phone app,
 * so this names it and links to it; it shows nothing from the chat.
 */
export function ChatEntry({
  kind,
  id,
  teamName,
  className,
}: {
  kind: "group" | "team" | "event";
  id: string;
  /** Names the team where the page around it doesn't. */
  teamName?: string;
  className?: string;
}) {
  const { title, target, forWhom } = {
    group: { title: "Group chat", target: { group: id }, forWhom: "For everyone in this group." },
    team: { title: "Team chat", target: { team: id }, forWhom: `For everyone on ${teamName ?? "this team"}.` },
    event: { title: "Event chat", target: { event: id }, forWhom: "For the hosts and everyone going or maybe." },
  }[kind];
  return (
    <section
      aria-label={teamName ? `${title}: ${teamName}` : title}
      className={cn(
        "flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className={cn("flex gap-3", kind === "event" ? "items-start" : "items-center")}>
        <MessageCircle className="h-6 w-6 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div>
          <h2 className="font-sans text-lg font-semibold leading-snug text-foreground">{title}</h2>
          <p className="text-base text-muted-foreground">
            {forWhom} Messages are in the two42 app.
          </p>
        </div>
      </div>
      <Link href={messagesHref(target)} className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}>
        Open in the app
      </Link>
    </section>
  );
}
