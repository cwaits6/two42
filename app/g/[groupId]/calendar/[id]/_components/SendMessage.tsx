"use client";

import { MessageSquareText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import {
  cleanMessage,
  CLOSE_BODY,
  CLOSE_KEEP,
  CLOSE_LEAVE,
  CLOSE_TITLE,
  COUNT_FAILED,
  countLines,
  formTitle,
  MESSAGE_CHOICES,
  MESSAGE_HELP,
  MESSAGE_LABEL,
  MESSAGE_MAX,
  NO_ADDRESS,
  replyLine,
  resultLines,
  SEND_FAILED,
  SEND_MESSAGE,
  SENDING,
  sendLabel,
  WAITING_LIST_HELP,
  WHO_GETS_IT,
  type MessageChoice,
  type MessageCount,
  type MessageResult,
} from "@/lib/events/hostMessages";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/client";

interface SendMessageProps {
  /** The event the page shows: a date's own row, or the series with `date`. */
  eventId: string;
  date: string;
  title: string;
  dateLabel: string;
  hasWaitingList: boolean;
}

/** "reading" until the host's own address is known; null when their account has none. */
type Address = string | null | "reading";

async function readAddress(): Promise<string | null> {
  const { data, error } = await createClient().rpc("get_own_email");
  if (error) throw error;
  return (data as string | null)?.trim() || null;
}

/** The button hosts write to the people of one date with, and its form. */
export function SendMessage({ eventId, date, title, dateLabel, hasWaitingList }: SendMessageProps) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [address, setAddress] = useState<Address>("reading");
  const [choice, setChoice] = useState<MessageChoice | null>(null);
  const [count, setCount] = useState<MessageCount | null>(null);
  const [countFailed, setCountFailed] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  // The newest count asked for: a late answer to an earlier choice is dropped.
  const asked = useRef(0);
  // One id for each message written, kept while the same one is tried again.
  const request = useRef({ for: "", id: "" });

  const message = cleanMessage(text);
  const canSend = !sending && !!address && address !== "reading" && !!choice && message !== "" && !!count && count.people > 0;

  const countFor = async (picked: MessageChoice) => {
    const turn = ++asked.current;
    setCount(null);
    setCountFailed(false);
    try {
      const [own, counted] = await Promise.all([
        address === "reading" ? readAddress() : address,
        createClient().rpc("event_message_count", { _event_id: eventId, _date: date, _choice: picked }),
      ]);
      if (counted.error) throw counted.error;
      const row = (counted.data as MessageCount[] | null)?.[0];
      if (!row) throw { code: "no_rows" };
      if (turn !== asked.current) return;
      setAddress(own);
      setCount(row);
    } catch (error) {
      logError("Failed to count who gets a message", error, { ids: { event: eventId } });
      if (turn === asked.current) setCountFailed(true);
    }
  };

  const start = () => {
    setOpen(true);
    if (address !== "reading") return;
    // A choice reads it again if this fails, and says so.
    readAddress().then(setAddress, (error: unknown) => logError("Failed to load the host's own address", error));
  };

  const reset = () => {
    asked.current += 1;
    setOpen(false);
    setAsking(false);
    setChoice(null);
    setCount(null);
    setCountFailed(false);
    setText("");
    setSendFailed(false);
    request.current = { for: "", id: "" };
  };

  const close = () => {
    if (sending) return;
    if (text.trim()) setAsking(true);
    else reset();
  };

  const send = async () => {
    if (!canSend) return;
    const written = `${choice} ${message}`;
    if (request.current.for !== written) request.current = { for: written, id: crypto.randomUUID() };
    setSending(true);
    setSendFailed(false);
    try {
      const response = await fetch(`/api/events/${eventId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, choice, message, requestId: request.current.id }),
      });
      if (!response.ok) {
        setSendFailed(true);
        return;
      }
      const answer = (await response.json()) as MessageResult | { nobody: true; unreachable: number };
      if ("nobody" in answer) {
        asked.current += 1;
        setCount({ people: 0, unreachable: answer.unreachable });
        return;
      }
      const lines = resultLines(answer).join(" ");
      if (answer.missed > 0) toast.warning(lines);
      else toast.success(lines);
      reset();
      router.refresh();
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Button variant="outline" className="w-full sm:w-auto" onClick={start}>
        <MessageSquareText aria-hidden="true" />
        {SEND_MESSAGE}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="break-words leading-snug">{formTitle(title)}</DialogTitle>
            <DialogDescription>{dateLabel}</DialogDescription>
          </DialogHeader>

          {address === null && (
            <p role="alert" className="rounded-lg border border-border bg-muted px-3 py-2 text-foreground">
              {NO_ADDRESS}
            </p>
          )}

          <div className="space-y-2">
            <p className="font-medium text-foreground">{WHO_GETS_IT}</p>
            <Segmented<MessageChoice | "">
              label={WHO_GETS_IT}
              options={MESSAGE_CHOICES}
              value={choice ?? ""}
              onChange={(picked) => {
                if (!picked || sending) return;
                setChoice(picked);
                void countFor(picked);
              }}
              className="flex *:min-h-12 *:grow"
            />
            {choice === "everyone" && hasWaitingList && <p className="text-muted-foreground">{WAITING_LIST_HELP}</p>}
            <div aria-live="polite" className="text-foreground">
              {count && countLines(count).map((line, i) => <p key={line} className={i === 0 ? "font-semibold" : ""}>{line}</p>)}
            </div>
            {countFailed && choice && (
              <div role="alert" className="flex flex-wrap items-center gap-3">
                <p className="font-semibold text-destructive">{COUNT_FAILED}</p>
                <Button variant="outline" onClick={() => countFor(choice)}>
                  Try again
                </Button>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={id}>{MESSAGE_LABEL}</Label>
            <Textarea
              id={id}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MESSAGE_MAX}
              disabled={sending}
              aria-describedby={`${id}-help`}
              className="max-h-72 min-h-32"
            />
            <p id={`${id}-help`} className="text-muted-foreground">
              {MESSAGE_HELP}
            </p>
          </div>

          {address && address !== "reading" && <p className="break-words text-foreground">{replyLine(address)}</p>}
          <div role="alert">{sendFailed && <p className="font-semibold text-destructive">{SEND_FAILED}</p>}</div>

          <DialogFooter>
            <Button disabled={!canSend} onClick={send}>
              {sending ? SENDING : sendLabel(count)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={CLOSE_TITLE}
        description={CLOSE_BODY}
        confirmLabel={CLOSE_LEAVE}
        cancelLabel={CLOSE_KEEP}
        onConfirm={async () => reset()}
      />
    </>
  );
}
