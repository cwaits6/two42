import { useLocalSearchParams, useRouter } from "expo-router";

import { useMember } from "@/member/MemberContext";
import { ReportContent } from "@/screens/ReportContent";
import { reportTargets } from "@/screens/reportTarget";
import { useStore } from "@/shared/store";

export default function ReportScreen() {
  const { kind, id } = useLocalSearchParams<{ kind?: string; id?: string }>();
  const { viewer } = useMember();
  const router = useRouter();
  const held = useStore(reportTargets);
  // The link names what it reports, so a target left from an earlier report is never sent in its place.
  const target = held && held.kind === kind && held.id === id ? held : null;
  if (!viewer) return null;
  return <ReportContent viewer={viewer} target={target} onClose={() => router.back()} />;
}
