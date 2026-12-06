import { Badge } from "@/components/ui/badge";

/** Marks a member a leader added who has no way to sign in. */
export function NoAccountBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={className}>
      No account
    </Badge>
  );
}
