import { NextResponse } from "next/server";
import { EMAIL } from "@/lib/email/address";
import { isUuid } from "@/lib/groups/active";
import { logError, logWarn } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { normalizePhone } from "@/lib/sanitize";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import {
  CONTACT_NOT_SAVED,
  EMAIL_IN_USE,
  type AddMemberWithoutAccountResponse,
  type WithoutAccountField,
} from "./response";

const NAME_MAX = 100;
const EMAIL_MAX = 254;
const RLS_REFUSED = "42501";
const EMAIL_TAKEN = "NA003";

const json = (body: AddMemberWithoutAccountResponse, status: number) =>
  NextResponse.json<AddMemberWithoutAccountResponse>(body, { status });
const invalid = (field: WithoutAccountField, error: string) => json({ field, error }, 400);
const failed = () => json({ error: "Could not add this member." }, 500);

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Adds a member who does not use two42 to a group. The caller's own client
 * writes the row that says who is being added, so RLS decides who may; the
 * service client only creates the auth user that row names.
 */
export async function POST(request: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  if (!isUuid(groupId)) return json({ error: "Not found" }, 404);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const firstName = text(body?.firstName);
  const lastName = text(body?.lastName);
  const email = text(body?.email);
  const phoneEntered = text(body?.phone);
  if (!firstName) return invalid("firstName", "Enter a first name.");
  if (firstName.length > NAME_MAX) return invalid("firstName", "Use a shorter first name.");
  if (!lastName) return invalid("lastName", "Enter a last name.");
  if (lastName.length > NAME_MAX) return invalid("lastName", "Use a shorter last name.");
  if (email && (email.length > EMAIL_MAX || !EMAIL.test(email))) {
    return invalid("email", "Enter a valid email address.");
  }
  const phone = phoneEntered ? normalizePhone(phoneEntered) : null;
  if (phoneEntered && !phone) return invalid("phone", "Enter a valid phone number.");

  const orgId = await resolveRequestOrgId(supabase, { label: "Add member without an account" });
  if (!orgId) return json({ error: "Unauthorized" }, 401);

  const { data: group, error: groupError } = await supabase
    .from("groups")
    .select("id, org_id")
    .eq("id", groupId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (groupError) {
    logError("Add member without an account: group lookup failed", groupError, {
      route: "/api/groups/[groupId]/members/without-account",
      ids: { user: user.id, group: groupId },
    });
    return failed();
  }
  if (!group) return json({ error: "Not found" }, 404);

  const id = crypto.randomUUID();
  const ids = { user: user.id, group: group.id, org: group.org_id, profile: id };

  const { error: startError } = await supabase.from("member_without_account_adds").insert({
    id,
    org_id: group.org_id,
    group_id: group.id,
    first_name: firstName,
    last_name: lastName,
    created_by: user.id,
  });
  if (startError) {
    if (startError.code === RLS_REFUSED) return json({ error: "Forbidden" }, 403);
    logError("Add member without an account: starting the add failed", startError, { route: "/api/groups/[groupId]/members/without-account", ids });
    return failed();
  }

  // No password, a placeholder address that cannot receive mail, and a ban.
  // Confirmed on purpose: sign-up and sign-in-link requests treat an
  // unconfirmed address as free to claim and can end in a session for it.
  const service = await createServiceClient();
  const { error: createError } = await service.auth.admin.createUser({
    id,
    email: `no-login-${crypto.randomUUID()}@no-login.invalid`,
    email_confirm: true,
    ban_duration: "876000h",
  });
  if (createError) {
    logError("Add member without an account: creating the person failed", createError, { route: "/api/groups/[groupId]/members/without-account", ids });
    const { error: withdrawError } = await supabase
      .from("member_without_account_adds")
      .delete()
      .eq("id", id)
      .eq("org_id", group.org_id);
    if (withdrawError) {
      logError("Add member without an account: withdrawing the add failed", withdrawError, { route: "/api/groups/[groupId]/members/without-account", ids });
    }
    return failed();
  }

  if (email || phone) {
    const { error: contactError } = await supabase.rpc("group_member_without_account_update", {
      _group_id: group.id,
      _profile_id: id,
      _first_name: firstName,
      _last_name: lastName,
      _email: email,
      _phone: phone ?? "",
    });
    if (contactError) {
      if (contactError.code === EMAIL_TAKEN) {
        logWarn("Add member without an account: email already in use", undefined, { route: "/api/groups/[groupId]/members/without-account", ids });
        // The refusal saved nothing, so the phone goes in again on its own.
        if (phone) {
          const { error: phoneError } = await supabase.rpc("group_member_without_account_update", {
            _group_id: group.id,
            _profile_id: id,
            _first_name: firstName,
            _last_name: lastName,
            _email: "",
            _phone: phone,
          });
          if (phoneError) {
            logError("Add member without an account: saving the phone failed", phoneError, {
              route: "/api/groups/[groupId]/members/without-account",
              ids,
            });
            return json({ id, field: "email", error: CONTACT_NOT_SAVED }, 200);
          }
        }
        return json({ id, field: "email", error: EMAIL_IN_USE }, 200);
      }
      logError("Add member without an account: saving the email and phone failed", contactError, {
        route: "/api/groups/[groupId]/members/without-account",
        ids,
      });
      return json({ id, field: email ? "email" : "phone", error: CONTACT_NOT_SAVED }, 200);
    }
  }

  return json({ id }, 200);
}
