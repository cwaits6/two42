import { COPIED_ITEMS_LINE, neededLabel, type CopiedItem } from "@/lib/events/copyEvent";
import { ITEMS_COPY } from "@/lib/events/items";

/** The list a copy starts with, to read only: the host changes it on the new event's page. */
export function CopiedItems({ items }: { items: readonly CopiedItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="copied-items" className="space-y-3">
      <h2 id="copied-items" className="font-sans text-lg font-semibold text-foreground">
        {ITEMS_COPY.title}
      </h2>
      <ul aria-labelledby="copied-items" className="divide-y divide-border">
        {items.map((item) => (
          <li key={item.id} className="flex min-h-12 items-center gap-3 py-1.5 text-base">
            <span className="min-w-0 flex-1 break-words font-medium text-foreground">{item.name}</span>
            <span className="shrink-0 text-muted-foreground">{neededLabel(item.needed)}</span>
          </li>
        ))}
      </ul>
      <p className="text-base text-muted-foreground">{COPIED_ITEMS_LINE}</p>
    </section>
  );
}
