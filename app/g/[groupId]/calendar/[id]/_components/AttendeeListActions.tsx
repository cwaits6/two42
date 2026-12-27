"use client";

import { Download, Printer } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { PrintRoot } from "@/components/print/PrintRoot";
import { Button } from "@/components/ui/button";
import { paperHtml } from "@/lib/events/attendeeList/paper";
import {
  DOWNLOAD_LIST,
  LIST_FAILED,
  MAKING_LIST,
  PRINT_LIST,
  readAttendeeFile,
  readAttendeePaper,
  saveFile,
  type ListedDate,
} from "./attendeeListFlow";

type Action = "download" | "print";

/** A host's two copies of the date's list, each made from the answers as they are when it is chosen. */
export function AttendeeListActions({ groupId, eventId, date }: ListedDate) {
  const [making, setMaking] = useState<Record<Action, boolean>>({ download: false, print: false });
  const [message, setMessage] = useState<string | null>(null);
  const [printing, setPrinting] = useState<{ css: string; body: string } | null>(null);
  // Held apart from the state, which a second tap can come before.
  const running = useRef<Record<Action, boolean>>({ download: false, print: false });
  const donePrinting = useCallback(() => setPrinting(null), []);

  /** `make` returns the line to show, or null when the list was made. */
  async function run(action: Action, make: () => Promise<string | null>) {
    if (running.current[action]) return;
    running.current[action] = true;
    setMaking((held) => ({ ...held, [action]: true }));
    setMessage(null);
    let line: string | null;
    try {
      line = await make();
    } catch {
      line = LIST_FAILED;
    }
    running.current[action] = false;
    setMaking((held) => ({ ...held, [action]: false }));
    // The other action may have failed meanwhile, and its line stays.
    if (line) setMessage(line);
  }

  const download = () =>
    run("download", async () => {
      const answer = await readAttendeeFile({ groupId, eventId, date });
      if (!answer.ok) return answer.message;
      saveFile(answer.value.file, answer.value.name);
      return null;
    });

  const print = () =>
    run("print", async () => {
      setPrinting(null);
      const answer = await readAttendeePaper({ groupId, eventId, date });
      if (!answer.ok) return answer.message;
      setPrinting(paperHtml(answer.value));
      return null;
    });

  return (
    <>
      <Button variant="outline" className="w-full sm:w-auto" disabled={making.download} onClick={() => void download()}>
        <Download aria-hidden="true" />
        {making.download ? MAKING_LIST : DOWNLOAD_LIST}
      </Button>
      <Button variant="outline" className="w-full sm:w-auto" disabled={making.print} onClick={() => void print()}>
        <Printer aria-hidden="true" />
        {making.print ? MAKING_LIST : PRINT_LIST}
      </Button>
      <div role="alert" className="basis-full empty:hidden">
        {message && <p className="text-base font-semibold text-destructive">{message}</p>}
      </div>
      {printing && <PrintRoot css={printing.css} body={printing.body} onDone={donePrinting} />}
    </>
  );
}
