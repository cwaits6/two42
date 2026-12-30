import { SETUP_NOTICE } from "@/lib/family/links";
import { CHILD_INVITE_REFUSED } from "@/lib/household";

/**
 * Above the optional fields of a form whose answers reach the directory.
 * `also` says how the form's other fields reach it, so the notice stays true.
 * `short` is one line, for a step that has much else to say.
 */
export function DirectoryNotice({ also, short = false }: { also?: string; short?: boolean }) {
  if (short) return <p className="text-base text-muted-foreground">{SETUP_NOTICE}</p>;
  return (
    <p className="text-base text-muted-foreground">
      Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves.{" "}
      {also && `${also} `}
      Leave out anything you don&apos;t want shown.
    </p>
  );
}

/** Where a child is added: leaving them out is fine, and why no invite can follow. */
export function ChildListingNotice() {
  return (
    <p className="text-base text-muted-foreground">
      You don&apos;t have to list a child. Anyone you leave out stays out of the directory.{" "}
      {CHILD_INVITE_REFUSED}
    </p>
  );
}
