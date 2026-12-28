"use client";

import { useRef, type RefObject } from "react";
import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export interface ItemMenuEntry {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
}

/** The ⋯ menu on one row of a list, named for its row so a screen reader can tell the menus apart. */
export function ItemMenu({
  label,
  items,
  returnFocus,
}: {
  label: string;
  items: readonly ItemMenuEntry[];
  /** Pointed at this button when an item is chosen, for the dialog it opens to hand focus back to. */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button ref={trigger} variant="ghost" size="icon" aria-label={label} />}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            variant={item.destructive ? "destructive" : "default"}
            onClick={() => {
              returnFocus.current = trigger.current;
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
