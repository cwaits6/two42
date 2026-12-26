"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Contact, Ellipsis, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PRINT_LABEL } from "@/components/directory/print/printFlow";
import { groupPath } from "@/lib/groups/active";

export const SAVE_EVERYONE_LABEL = "Save everyone to my contacts";
export const DUPLICATE_NOTICE =
  "People already in your contacts will be added again. Your Contacts app can find and merge duplicates.";

export const SAVE_EVERYONE_FAILED = "Couldn't save everyone. Try again.";

export function groupContactsPath(groupId: string): string {
  return `/api/groups/${encodeURIComponent(groupId)}/contacts`;
}

/** The file name the route gives, or a plain one when it gives none. */
export function contactsFilename(disposition: string | null): string {
  const named = disposition ? /filename="([^"]+)"/.exec(disposition)?.[1] : undefined;
  return named || "contacts.vcf";
}

/** Fetched rather than navigated to, so a failure is a message here and not an error page in place of the directory. */
async function downloadGroupContacts(groupId: string): Promise<boolean> {
  try {
    const res = await fetch(groupContactsPath(groupId));
    if (!res.ok) return false;
    const blob = await res.blob();
    // Typed as a contact file, so iPhone Safari offers to add the contacts when the download is opened.
    const url = URL.createObjectURL(new Blob([blob], { type: "text/vcard" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = contactsFilename(res.headers.get("content-disposition"));
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Browsers start the download asynchronously; revoking too soon can cancel it or leave an empty file.
    setTimeout(() => URL.revokeObjectURL(url), 40_000);
    return true;
  } catch {
    return false;
  }
}

/** The group directory's More menu: one contact file of everyone the viewer can see in the group, and the print screen. */
export function SaveEveryoneMenu({ groupId }: { groupId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button ref={trigger} variant="ghost" size="icon" aria-label="More" />}>
          <Ellipsis aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-64">
          <DropdownMenuItem
            className="min-h-12 gap-2.5 px-3"
            onClick={() => {
              setFailed(false);
              setConfirming(true);
            }}
          >
            <Contact className="size-5" aria-hidden="true" />
            {SAVE_EVERYONE_LABEL}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-12 gap-2.5 px-3" render={<Link href={groupPath(groupId, "/print")} />}>
            <Printer className="size-5" aria-hidden="true" />
            {PRINT_LABEL}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={SAVE_EVERYONE_LABEL}
        description={DUPLICATE_NOTICE}
        confirmLabel="Save contacts"
        pendingLabel="Saving…"
        confirmVariant="default"
        finalFocus={trigger}
        onConfirm={async () => {
          setFailed(false);
          if (await downloadGroupContacts(groupId)) setConfirming(false);
          else setFailed(true);
        }}
      >
        {failed && (
          <p role="alert" className="text-base text-destructive">
            {SAVE_EVERYONE_FAILED}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
