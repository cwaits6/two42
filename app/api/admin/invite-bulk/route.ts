import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/members/access";
import { findExistingInvitees, sendMemberInvite } from "@/lib/members/invite";
import { normalizeEmail } from "@/lib/members/invite-form";
import {
  BULK_INVITE_DAILY_LIMIT,
  BULK_INVITE_TOO_MANY,
  MAX_BULK_INVITES,
} from "@/lib/members/inviteLimits";
import { reserveEmailQuota } from "@/lib/email/quota";
import { logError, logWarn } from "@/lib/log";

export async function POST(request: Request) {
  const gate = await requireOrgAdmin();
  if (!gate.ok) {
    return NextResponse.json(
      { error: gate.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: gate.status }
    );
  }

  let body: { emails?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { emails } = body;

  if (
    !Array.isArray(emails) ||
    emails.length === 0 ||
    !emails.every((e): e is string => typeof e === "string")
  ) {
    return NextResponse.json(
      { error: "emails must be a non-empty array" },
      { status: 400 }
    );
  }

  if (emails.length > MAX_BULK_INVITES) {
    return NextResponse.json({ error: BULK_INVITE_TOO_MANY }, { status: 413 });
  }

  const normalizedEmails = [...new Set(emails.map(normalizeEmail).filter(Boolean))];

  let existing;
  try {
    existing = await findExistingInvitees(gate.orgId, normalizedEmails);
  } catch (err) {
    logError(
      "invite-bulk: existing-member check failed",
      err,
      { route: "/api/admin/invite-bulk", ids: { org: gate.orgId } },
    );
    return NextResponse.json({ error: "Failed to send invites." }, { status: 500 });
  }

  const toSend = normalizedEmails.filter(
    (email) => !existing.accounts.has(email) && !existing.invited.has(email)
  );
  const skipped = normalizedEmails.length - toSend.length;

  if (!(await reserveEmailQuota(gate.orgId, toSend.length))) {
    logWarn("invite-bulk: skipped, church hit its daily email limit", undefined, {
      route: "/api/admin/invite-bulk",
      ids: { org: gate.orgId, n: toSend.length },
    });
    return NextResponse.json(
      { error: BULK_INVITE_DAILY_LIMIT, sent: 0, skipped },
      { status: 429 }
    );
  }

  let sent = 0;
  const errors: string[] = [];

  for (const email of toSend) {
    const ok = await sendMemberInvite({
      orgId: gate.orgId,
      invitedBy: gate.user.id,
      email,
      // Placeholder until they enter their name during setup.
      name: email,
    });
    if (ok) {
      sent++;
    } else {
      errors.push(`${email}: the invite couldn't be sent`);
    }
  }

  return NextResponse.json({ sent, skipped, errors });
}
