import { cn } from "@/lib/utils";
import { initials, type NameParts } from "@/lib/names";

const PALETTE = [
  "var(--color-brand-primary)",
  "var(--color-brand-accent)",
  "var(--color-avatar-sage)",
  "var(--color-avatar-tan)",
  "var(--color-brand-primary-light)",
];

function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

/** Decorative: the person's name is always beside it. */
export function PersonAvatar({
  id,
  person,
  photo,
  className,
}: {
  id: string;
  person: NameParts | null;
  photo: string | null;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full font-sans text-sm font-bold text-white",
        className,
      )}
      style={{ background: colorFor(id) }}
      aria-hidden="true"
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        initials(person)
      )}
    </div>
  );
}
