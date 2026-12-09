import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { logError } from "@/lib/log";
import { memberNames } from "@/lib/nameField";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** PATCH /api/admin/family-members/[id] — update a family member */
export async function PATCH(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { relationship, birth_month, birth_day, birth_year, is_class_member } = body;

  const { names, fieldErrors } = memberNames(body, "update");
  if (Object.keys(fieldErrors).length > 0) {
    return NextResponse.json({ fieldErrors }, { status: 400 });
  }
  const updates: Record<string, unknown> = { ...names };
  if (relationship !== undefined) updates.relationship = relationship;
  if (birth_month !== undefined)
    updates.birth_month = birth_month ? Number(birth_month) : null;
  if (birth_day !== undefined)
    updates.birth_day = birth_day ? Number(birth_day) : null;
  if (birth_year !== undefined)
    updates.birth_year = birth_year ? Number(birth_year) : null;
  if (is_class_member !== undefined) updates.is_class_member = is_class_member;

  const { data, error } = await supabase
    .from("family_members")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  // .single() on no matching row: gone, or not this church's.
  if (error?.code === "PGRST116") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (error) {
    logError("family-members PATCH error", error, { route: "/api/admin/family-members/[id]" });
    return NextResponse.json({ error: "Couldn't save their details. Try again." }, { status: 500 });
  }

  return NextResponse.json({ data });
}

/** DELETE /api/admin/family-members/[id] — delete a family member */
export async function DELETE(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, error } = await supabase
    .from("family_members")
    .delete()
    .eq("id", id)
    .select("id");

  if (error) {
    logError("family-members DELETE error", error, { route: "/api/admin/family-members/[id]" });
    return NextResponse.json({ error: "Couldn't remove them from the household. Try again." }, { status: 500 });
  }
  // A delete that matched no row, already gone or refused by row-level security, removed nothing.
  if (!data?.length) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
