"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FileText } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ContentMenu } from "@/components/moderation/ContentMenu";
import { cleanUpTeamFiles } from "@/components/serving/addTeamPdf";
import { TeamItemDialog, type TeamItemForm } from "@/components/serving/TeamItemDialog";
import { Button } from "@/components/ui/button";
import {
  ITEMS_MAX,
  TEAM_PAGE_COPY as COPY,
  deleteQuestion,
  movedOrder,
  notDeleted,
  notOpened,
  type TeamPageItem,
} from "@/lib/serving/teamPage";
import { signTeamPdf } from "@/lib/storage/upload";
import { createClient } from "@/lib/supabase/client";

interface TeamFilesProps {
  teamId: string;
  /** In the order the editors set. Null when they could not be read. */
  items: TeamPageItem[] | null;
  canEdit: boolean;
}

const ROW =
  "flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg py-2 text-left text-base font-semibold text-brand-primary-text underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

/** The team's links and PDFs. A link opens in a new tab, and a PDF in the browser's own viewer. */
export function TeamFiles({ teamId, items, canEdit }: TeamFilesProps) {
  const router = useRouter();
  const headingId = useId();
  const [form, setForm] = useState<TeamItemForm | null>(null);
  const [deleting, setDeleting] = useState<TeamPageItem | null>(null);
  const [moving, setMoving] = useState(false);
  // Pending until the page shows the change, so the next move starts from the new order.
  const [refreshing, startRefresh] = useTransition();
  const returnFocus = useRef<HTMLElement | null>(null);
  const busy = moving || refreshing;
  const list = items ?? [];
  const full = list.length >= ITEMS_MAX;

  const refresh = () => startRefresh(() => router.refresh());

  async function open(item: TeamPageItem) {
    // Opened inside the tap: a tab opened after the wait below is a blocked pop-up.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const address = await signTeamPdf(teamId, item.id);
    if (address && tab) {
      tab.location.replace(address);
      return;
    }
    tab?.close();
    toast.error(notOpened(item.title));
  }

  async function move(item: TeamPageItem, by: -1 | 1) {
    if (busy) return;
    setMoving(true);
    const { error } = await createClient().rpc("team_items_reorder", {
      _team_id: teamId,
      _ids: movedOrder(list.map((i) => i.id), item.id, by),
    });
    setMoving(false);
    if (error) toast.error(COPY.orderNotSaved);
    else refresh();
  }

  async function remove(item: TeamPageItem) {
    const { error } = await createClient().rpc("team_item_delete", { _item_id: item.id });
    if (error) {
      toast.error(notDeleted(item.title));
      return;
    }
    if (item.kind === "pdf") cleanUpTeamFiles();
    setDeleting(null);
    refresh();
  }

  function add(kind: "link" | "pdf", button: HTMLElement) {
    returnFocus.current = button;
    setForm({ kind });
  }

  return (
    <section aria-labelledby={headingId}>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={headingId} className="text-2xl font-bold text-brand-primary-text">
          {COPY.files}
        </h2>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!items || full} onClick={(e) => add("link", e.currentTarget)}>
              {COPY.addLink}
            </Button>
            <Button variant="outline" disabled={!items || full} onClick={(e) => add("pdf", e.currentTarget)}>
              {COPY.addPdf}
            </Button>
          </div>
        )}
      </div>

      {!items ? (
        <p role="status" className="mt-3 rounded-2xl border border-border bg-muted px-5 py-4 text-base text-foreground">
          {COPY.filesNotLoaded}
        </p>
      ) : (
        <>
          {canEdit && full && <p className="mt-2 text-base text-muted-foreground">{COPY.full}</p>}
          {canEdit && list.length === 0 && <p className="mt-3 text-base text-muted-foreground">{COPY.empty}</p>}
          {list.length > 0 && (
            <ul className="mt-3 divide-y divide-border rounded-2xl border border-border bg-card px-5 py-1">
              {list.map((item, index) => (
                <li key={item.id} className="flex items-center gap-2 py-1">
                  {item.kind === "link" ? (
                    <a href={item.url ?? undefined} target="_blank" rel="noopener noreferrer" className={ROW}>
                      <ExternalLink className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
                    </a>
                  ) : (
                    <button type="button" className={ROW} onClick={() => open(item)}>
                      <FileText className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
                    </button>
                  )}
                  {canEdit && (
                    <ContentMenu
                      label={`More actions for ${item.title}`}
                      returnFocus={returnFocus}
                      items={[
                        { label: COPY.editTitle, onSelect: () => setForm({ kind: "title", item }) },
                        ...(index > 0 ? [{ label: COPY.moveUp, onSelect: () => void move(item, -1) }] : []),
                        ...(index < list.length - 1 ? [{ label: COPY.moveDown, onSelect: () => void move(item, 1) }] : []),
                        { label: COPY.delete, onSelect: () => setDeleting(item), destructive: true },
                      ]}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {form && (
        <TeamItemDialog
          teamId={teamId}
          form={form}
          finalFocus={returnFocus}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting ? deleteQuestion(deleting.title) : ""}
        confirmLabel={COPY.delete}
        cancelLabel={COPY.cancel}
        finalFocus={returnFocus}
        onConfirm={async () => {
          if (deleting) await remove(deleting);
        }}
      />
    </section>
  );
}
