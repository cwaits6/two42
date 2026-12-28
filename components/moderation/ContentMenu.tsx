"use client";

import { useRef, type RefObject } from "react";
import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export interface ContentMenuItem {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
}

/**
 * The ⋯ menu on a post, comment or person; nothing at all when it would be empty.
 * Choosing an item points `returnFocus` at this menu's button, for the dialog it opens to hand focus back to.
 */
export function ContentMenu({
  items,
  className,
  returnFocus,
  label = "More actions",
}: {
  items: readonly ContentMenuItem[];
  className?: string;
  returnFocus?: RefObject<HTMLElement | null>;
  /** Names the button where a page has a menu on each of several rows. */
  label?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button ref={trigger} variant="ghost" size="icon" className={className} aria-label={label} />}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            variant={item.destructive ? "destructive" : "default"}
            onClick={() => {
              if (returnFocus) returnFocus.current = trigger.current;
              item.onSelect();
            }}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
