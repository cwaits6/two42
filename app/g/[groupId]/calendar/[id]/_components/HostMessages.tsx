import { ErrorState } from "@/components/states/ErrorState";
import { forLine, RECEIVED_HEADING, receivedLine, SENT_HEADING, sentLine } from "@/lib/events/hostMessages";
import type { EventMessages } from "@/lib/events/hostMessagesRead";

/** "Sent messages" for a host, or "Messages from hosts" for someone they were sent to; nothing without any. */
export function HostMessages({ messages, timeZone }: { messages: EventMessages; timeZone: string }) {
  const isHost = messages.view === "sent";
  if (messages.failed) {
    return <ErrorState thing={isHost ? "sent messages" : "messages from hosts"} className="py-8" />;
  }
  const now = new Date();
  const rows =
    messages.view === "sent"
      ? messages.rows.map((row) => ({ id: row.id, body: row.body, line: sentLine(row, timeZone, now), about: null }))
      : messages.rows.map((row) => ({
          id: row.id,
          body: row.body,
          line: receivedLine(row, timeZone, now),
          about: forLine(row.is_own, row.about_names),
        }));
  if (rows.length === 0) return null;
  return (
    <section
      aria-labelledby="host-messages"
      className="rounded-2xl border border-border bg-card p-6 font-sans text-base text-foreground"
    >
      <h2 id="host-messages" className="font-serif text-xl font-medium tracking-tight">
        {isHost ? SENT_HEADING : RECEIVED_HEADING}
      </h2>
      <ul className="mt-4 divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id} className="py-4 first:pt-0 last:pb-0">
            <p className="break-words text-muted-foreground">{row.line}</p>
            {row.about && <p className="mt-1 break-words font-semibold">{row.about}</p>}
            <p className="mt-1 max-w-[620px] break-words whitespace-pre-line text-lg leading-relaxed">{row.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
