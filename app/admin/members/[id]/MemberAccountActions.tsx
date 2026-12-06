"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { InviteToTwo42Dialog } from "@/components/directory/roster/InviteToTwo42Dialog";
import {
  LinkToAccountDialog,
  type LinkAccountCandidate,
} from "@/components/directory/roster/LinkToAccountDialog";

interface MemberAccountActionsProps {
  member: { id: string; name: string; email: string };
  /** The groups the member is in, or null when they could not be read. The invite and the request name one of them. */
  groups: { id: string; name: string }[] | null;
  /** The church's accounts, or null when they could not be read. */
  accounts: LinkAccountCandidate[] | null;
}

/** The church admin's Invite to two42 and Link to account for a member without an account. */
export function MemberAccountActions({ member, groups, accounts }: MemberAccountActionsProps) {
  const router = useRouter();
  const [groupId, setGroupId] = useState(groups?.[0]?.id ?? "");
  const [open, setOpen] = useState<"invite" | "link" | null>(null);

  if (groups === null) {
    return (
      <p role="alert" className="mt-3 text-base text-destructive">
        Couldn&apos;t load this member&apos;s groups. Reload the page to try again.
      </p>
    );
  }
  if (groups.length === 0) {
    return (
      <p className="mt-3 text-base text-muted-foreground">
        Add them to a group to invite them to two42 or link them to an account.
      </p>
    );
  }

  const items = groups.map((g) => ({ value: g.id, label: g.name }));

  return (
    <div className="mt-4 space-y-4">
      <p className="text-base text-muted-foreground">
        Invite them to set up an account, or link them to the account they already have. Either way they keep
        their groups, teams and serving dates.
      </p>
      {groups.length > 1 && (
        <div className="space-y-2">
          <Label htmlFor="member-account-group" className="text-base">
            Group named in the email
          </Label>
          <Select items={items} value={groupId} onValueChange={(v) => setGroupId(v as string)}>
            <SelectTrigger id="member-account-group" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setOpen("invite")}>
          Invite to two42
        </Button>
        <Button variant="outline" onClick={() => setOpen("link")} disabled={accounts === null}>
          Link to account
        </Button>
      </div>
      {accounts === null && (
        <p role="alert" className="text-base text-destructive">
          Couldn&apos;t load the church&apos;s accounts, so Link to account is off. Reload the page to try again.
        </p>
      )}

      {open === "invite" && (
        <InviteToTwo42Dialog
          open
          onOpenChange={(next) => !next && setOpen(null)}
          groupId={groupId}
          member={member}
          onSent={(email) => {
            toast.success(`Invite sent to ${email}.`);
            setOpen(null);
            router.refresh();
          }}
        />
      )}
      {open === "link" && accounts && (
        <LinkToAccountDialog
          open
          onOpenChange={(next) => !next && setOpen(null)}
          groupId={groupId}
          member={member}
          accounts={accounts}
          onSent={(account) => {
            toast.success(`Request sent. ${account.name} confirms by email before anything moves.`);
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}
