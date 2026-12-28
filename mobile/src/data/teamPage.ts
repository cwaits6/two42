import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { orgObjectPath, relObjectPath } from "@/shared/storagePaths";
import {
  PDF_LINK_SECONDS,
  TEAM_FILES_BUCKET,
  TEAM_PAGE_COPY as COPY,
  linkFailure,
  notDeleted,
  pdfFailure,
  type TeamPageItem,
} from "@/shared/teamPage";

import type { WriteResult } from "./backend";
import { callWeb, field } from "./householdWrites";
import type { NewTeamPdf, TeamPageBackend, TeamReading } from "./teamPageBackend";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/group/serving/[teamId]";
/** The server reads the whole stored file before it answers. */
const LIST_TIMEOUT_MS = 60_000;

const refused = (message: string): WriteResult => ({ ok: false, message });

/** A PDF's key. The church is resolved per call, so a key is never built for one the member has since left. */
async function pdfKey(client: SupabaseClient, teamId: string, itemId: string): Promise<string | null> {
  const { data: org, error } = await client.rpc("app_request_org_id");
  if (error || typeof org !== "string" || !org) {
    logError("Team PDF church lookup failed", error ?? { code: "no_org" }, { route: ROUTE, step: "app_request_org_id", ids: { team: teamId } });
    return null;
  }
  return `${orgObjectPath(org, relObjectPath("teams", teamId, itemId))}.pdf`;
}

async function teamReading(client: SupabaseClient, viewer: Viewer, teamId: string): Promise<TeamReading> {
  const [about, items] = await Promise.all([
    client.from("team_pages").select("about").eq("org_id", viewer.orgId).eq("team_id", teamId).maybeSingle(),
    client
      .from("team_page_items")
      .select("id, kind, title, url")
      .eq("org_id", viewer.orgId)
      .eq("team_id", teamId)
      .order("position"),
  ]);
  const ids = { team: teamId };
  if (about.error) logError("Team About read failed", about.error, { route: ROUTE, step: "team_pages", ids });
  if (items.error) logError("Team links and PDFs read failed", items.error, { route: ROUTE, step: "team_page_items", ids });
  return {
    about: about.error ? null : { text: (about.data as { about: string } | null)?.about ?? null },
    items: items.error ? null : ((items.data ?? []) as TeamPageItem[]),
  };
}

async function addPdf(client: SupabaseClient, teamId: string, { id, title, pdf, again }: NewTeamPdf): Promise<WriteResult> {
  const ids = { team: teamId, item: id };
  const key = await pdfKey(client, teamId, id);
  if (!key) return refused(COPY.pdfNotAdded);
  const { error } = await client.storage
    .from(TEAM_FILES_BUCKET)
    .upload(key, pdf, { contentType: "application/pdf", upsert: false, cacheControl: "0" });
  if (error) {
    logError("Team PDF upload failed", error, { route: ROUTE, step: "team_files", ids });
    // The server says what became of a file sent before, which can't be stored twice.
    if (!again) return refused(COPY.pdfNotAdded);
  }
  try {
    const answer = await callWeb(client, `/api/teams/${teamId}/files`, { method: "POST", body: JSON.stringify({ id, title }) }, LIST_TIMEOUT_MS);
    const status = answer === "signedOut" ? 401 : answer.status;
    if (answer !== "signedOut" && status === 200 && field(answer.body, "ok") === true) return { ok: true };
    logError("Team PDF add refused", { status }, { route: ROUTE, step: "team_file_add", ids });
    return refused(pdfFailure(status));
  } catch (failure) {
    logError("Team PDF add got no answer", failure, { route: ROUTE, step: "team_file_add", ids });
    return refused(pdfFailure(null));
  }
}

/** Has the server remove deleted PDFs now. The nightly job removes what this leaves. */
function cleanUpFiles(client: SupabaseClient): void {
  const context = { route: ROUTE, step: "team_file_clean_up" };
  callWeb(client, "/api/teams/files/clean-up", { method: "POST" }).then(
    (answer) => {
      if (answer !== "signedOut" && answer.status === 200 && field(answer.body, "ok") === true) return;
      logWarn("Team file clean-up refused", { status: answer === "signedOut" ? 401 : answer.status }, context);
    },
    (error) => logWarn("Team file clean-up got no answer", error, context),
  );
}

export function createSupabaseTeamPage(client: SupabaseClient): TeamPageBackend {
  async function write(
    fn: "team_about_save" | "team_link_add" | "team_item_rename" | "team_items_reorder" | "team_item_delete",
    args: Record<string, unknown>,
    message: (error: { code?: string }) => string,
  ): Promise<WriteResult> {
    const { error } = await client.rpc(fn, args);
    if (!error) return { ok: true };
    logError("Team page change failed", error, { route: ROUTE, step: fn });
    return refused(message(error));
  }

  return {
    teamReading: (viewer, teamId) => teamReading(client, viewer, teamId),
    teamSaveAbout: (teamId, about) => write("team_about_save", { _team_id: teamId, _about: about }, () => COPY.aboutNotSaved),
    teamAddLink: (teamId, { title, url }) => write("team_link_add", { _team_id: teamId, _title: title, _url: url }, linkFailure),
    teamAddPdf: (teamId, pdf) => addPdf(client, teamId, pdf),
    teamRenameItem: (itemId, title) => write("team_item_rename", { _item_id: itemId, _title: title }, () => COPY.titleNotSaved),
    teamReorderItems: (teamId, itemIds) => write("team_items_reorder", { _team_id: teamId, _ids: itemIds }, () => COPY.orderNotSaved),
    async teamDeleteItem(item) {
      const result = await write("team_item_delete", { _item_id: item.id }, () => notDeleted(item.title));
      if (result.ok && item.kind === "pdf") cleanUpFiles(client);
      return result;
    },
    async teamPdfAddress(teamId, itemId) {
      const key = await pdfKey(client, teamId, itemId);
      if (!key) return null;
      const { data, error } = await client.storage.from(TEAM_FILES_BUCKET).createSignedUrl(key, PDF_LINK_SECONDS);
      if (error) logWarn("Team PDF signing failed", error, { route: ROUTE, step: "team_files", ids: { team: teamId, item: itemId } });
      return data?.signedUrl ?? null;
    },
  };
}
