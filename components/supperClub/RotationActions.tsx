"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { rotationDeletedNotice, type EmailOutcome } from "@/lib/supperClub/emailOutcome";
import type { RotationStatus } from "@/lib/supperClub/labels";
import { rotationDeleteText, type RotationDeleteRows } from "@/lib/supperClub/rotationDelete";
import { failureMessage } from "@/lib/errorCopy";
import { groupPath } from "@/lib/groups/active";
import { createClient } from "@/lib/supabase/client";

type Deleted =
  | { ok: true; outcome: EmailOutcome }
  /** `answered`: the server replied, so the page can be read again. */
  | { ok: false; answered: boolean; changed?: string };

/** Deletes the rotation through its route, which tells the people; `status` is the stage the leader confirmed. */
async function deleteRotation(rotationId: string, status: RotationStatus): Promise<Deleted> {
  try {
    const res = await fetch(`/api/supper-club/rotations/${rotationId}?status=${status}`, { method: "DELETE" });
    const body = (await res.json().catch(() => null)) as (Partial<EmailOutcome> & { error?: string }) | null;
    // A signed-out request is redirected to the sign-in page, a 200 with no outcome in it.
    if (res.ok && typeof body?.unsent === "boolean") return { ok: true, outcome: body as EmailOutcome };
    return { ok: false, answered: true, changed: res.status === 409 ? body?.error : undefined };
  } catch {
    return { ok: false, answered: false };
  }
}

export function RotationActions({
  groupId,
  rotationId,
  viewerId,
  rows,
}: {
  groupId: string;
  rotationId: string;
  viewerId: string;
  rows: RotationDeleteRows;
}) {
  const { status } = rows;
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  // Set when the dialog opens, so a refresh behind it changes neither what it says nor the stage it confirms.
  const [asked, setAsked] = useState<{ status: RotationStatus; text: string }>({ status, text: "" });
  const [opening, setOpening] = useState(false);
  const [ending, setEnding] = useState(false);
  const base = groupPath(groupId, `/supper-club/rotations/${rotationId}`);

  async function openSignUps() {
    setOpening(true);
    const { data, error } = await createClient()
      .from("supper_rotations")
      .update({ status: "open" })
      .eq("id", rotationId)
      .select("id");
    setOpening(false);
    if (error?.code === "23505") return toast.error("Another rotation in this group is taking sign-ups or running.");
    if (error || !data?.length) return toast.error(failureMessage("open sign-ups"));
    toast.success("Sign-ups are open.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      {status === "draft" && (
        <Button size="lg" onClick={openSignUps} disabled={opening}>
          {opening ? "Opening…" : "Open sign-ups"}
        </Button>
      )}
      {(status === "open" || status === "published") && (
        <Button size="lg" nativeButton={false} render={<Link href={`${base}/tables`} />}>
          {status === "open" ? "Make tables" : "View tables"}
        </Button>
      )}
      {status !== "ended" && (
        <Button size="lg" variant="outline" nativeButton={false} render={<Link href={`${base}/edit`} />}>
          Edit rotation
        </Button>
      )}
      {status === "published" && (
        <Button size="lg" variant="outline" onClick={() => setEnding(true)}>
          End rotation
        </Button>
      )}
      {status === "ended" && (
        <Button
          size="lg"
          nativeButton={false}
          render={<Link href={`${groupPath(groupId, "/supper-club/rotations/new")}?from=${rotationId}`} />}
        >
          Start next rotation
        </Button>
      )}
      <Button
        size="lg"
        variant="outline"
        onClick={() => {
          setAsked({ status, text: rotationDeleteText(rows, viewerId, new Date()) });
          setDeleting(true);
        }}
      >
        Delete rotation
      </Button>
      <ConfirmDialog
        open={ending}
        onOpenChange={setEnding}
        title="End this rotation?"
        description="Members keep seeing their tables. Replies and moves stop, and nobody is told about suppers any more. An email already on its way when you end the rotation can still arrive. This can't be undone."
        confirmLabel="End rotation"
        pendingLabel="Ending…"
        confirmVariant="default"
        onConfirm={async () => {
          const { data, error } = await createClient()
            .from("supper_rotations")
            .update({ status: "ended" })
            .eq("id", rotationId)
            .select("id");
          if (error || !data?.length) {
            toast.error(failureMessage("end the rotation"));
            return;
          }
          setEnding(false);
          toast.success("Rotation ended.");
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this rotation?"
        description={asked.text}
        confirmLabel="Delete rotation"
        pendingLabel="Deleting…"
        confirmVariant="destructive"
        onConfirm={async () => {
          const result = await deleteRotation(rotationId, asked.status);
          if (!result.ok) {
            toast.error(result.changed ?? failureMessage("delete the rotation"));
            if (result.changed) setDeleting(false);
            // An earlier delete can have landed without its answer, or someone else's came first. Not after
            // a dropped connection: a refresh that can't be fetched leaves the page for the browser's error.
            if (result.answered) router.refresh();
            return;
          }
          const notice = rotationDeletedNotice(result.outcome);
          toast[notice.kind](notice.text);
          router.push(groupPath(groupId, "/supper-club"));
          router.refresh();
        }}
      />
    </div>
  );
}
