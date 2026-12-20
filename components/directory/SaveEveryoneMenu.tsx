"use client";

import { useRef, useState } from "react";
import { Contact, Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const SAVE_EVERYONE_LABEL = "Save everyone to my contacts";
export const DUPLICATE_NOTICE =
  "People already in your contacts will be added again. Your Contacts app can find and merge duplicates.";

export function groupContactsPath(groupId: string): string {
  return `/api/groups/${encodeURIComponent(groupId)}/contacts`;
}

/** The group directory's More menu: one contact file of everyone the viewer can see in the group. */
export function SaveEveryoneMenu({ groupId }: { groupId: string }) {
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button ref={trigger} variant="ghost" size="icon" aria-label="More" />}>
          <Ellipsis aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-64">
          <DropdownMenuItem className="min-h-12 gap-2.5 px-3" onClick={() => setConfirming(true)}>
            <Contact className="size-5" aria-hidden="true" />
            {SAVE_EVERYONE_LABEL}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={SAVE_EVERYONE_LABEL}
        description={DUPLICATE_NOTICE}
        confirmLabel="Save contacts"
        confirmVariant="default"
        finalFocus={trigger}
        onConfirm={async () => {
          // The route replies `Content-Disposition: attachment`, so the browser downloads the file
          // and stays on the page; router navigation can't start a download.
          window.location.href = groupContactsPath(groupId);
          setConfirming(false);
        }}
      />
    </>
  );
}
