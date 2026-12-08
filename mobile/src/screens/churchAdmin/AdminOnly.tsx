import { Redirect } from "expo-router";
import type { ReactNode } from "react";

import { useViewer } from "@/member/MemberContext";

/** Church admin's pages, for church admins only; anyone else lands on the profile menu. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const viewer = useViewer();
  if (viewer.role !== "admin") return <Redirect href="/profile" />;
  return <>{children}</>;
}
