"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGroupCreation } from "@/components/groups/GroupProvider";
import {
  CreateGroupDialog,
  type CreatedGroup,
  type RequestedGroup,
} from "@/components/groups/CreateGroupDialog";
import { createClient } from "@/lib/supabase/client";
import { groupPath } from "@/lib/groups/active";
import { creationActionFor } from "@/lib/groups/creation";
import { cn } from "@/lib/utils";
import { logError } from "@/lib/log";

/**
 * The member-facing "Add a group" / "Request a group" button with its
 * dialog, and the viewer's own pending group requests. The button follows
 * the org's setting; the requests are listed whatever it is now, so a request
 * sent before the setting changed stays in view.
 */
export function CreateGroupAction({ className }: { className?: string }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { policy, isOrgAdmin } = useGroupCreation();
  const action = creationActionFor(policy, isOrgAdmin);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<RequestedGroup[]>([]);

  // RLS narrows group_requests to the viewer's own rows for a non-admin. A
  // church admin's read returns the whole church's, which belong on Requests.
  useEffect(() => {
    if (isOrgAdmin) return;
    let cancelled = false;
    supabase
      .from("group_requests")
      .select("id, name")
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          logError("Failed to load the viewer's group requests", error);
          return;
        }
        setPending(data ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [isOrgAdmin, supabase]);

  // A church admin's requests are on Requests. Client state survives a
  // refresh after a promotion, so the list is hidden here, not only unloaded.
  const waiting = isOrgAdmin ? [] : pending;

  if (!action && waiting.length === 0) return null;

  function handleCreated({ id, viewerIsLeader }: CreatedGroup) {
    if (viewerIsLeader) router.push(groupPath(id, "/dashboard"));
    router.refresh();
  }

  function handleRequested(request: RequestedGroup) {
    setPending((prev) => [...prev, request]);
  }

  return (
    <div className={cn("space-y-3", className)}>
      {action && (
        <Button
          size="lg"
          onClick={() => setOpen(true)}
        >
          <Plus aria-hidden="true" />
          {action.label}
        </Button>
      )}
      {waiting.length > 0 && (
        <ul className="space-y-1 text-base text-muted-foreground">
          {waiting.map((request) => (
            <li key={request.id}>Waiting for approval: {request.name}</li>
          ))}
        </ul>
      )}
      {action && (
        <CreateGroupDialog
          mode={action.kind}
          isOrgAdmin={isOrgAdmin}
          open={open}
          onOpenChange={setOpen}
          onCreated={handleCreated}
          onRequested={handleRequested}
        />
      )}
    </div>
  );
}
