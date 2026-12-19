"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { Menu, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { siteConfig } from "@/lib/config";
import { MESSAGES_PATH } from "@/lib/messages/links";
import { appHref } from "@/lib/publicHost";
import { cn } from "@/lib/utils";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { Account } from "./account";
import { AccountBlock } from "./AccountBlock";
import { FrameNav } from "./FrameNav";
import { useSidebar } from "./SidebarContext";
import { Wordmark } from "./Wordmark";

/**
 * The top bar. Signed out it offers Sign in at every width, except on the
 * sign-in page itself. Signed in it is the phone frame only: the wordmark,
 * Messages when the church has it on, and Menu, with the sidebar taking over
 * from md up.
 */
export function Header() {
  const { account, messagesOn, unreadMessages } = useSidebar();
  const [scrolled, setScrolled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const handler = () => setScrolled(window.scrollY > 12);
    window.addEventListener("scroll", handler, { passive: true });
    return () => window.removeEventListener("scroll", handler);
  }, []);

  return (
    <header
      // The bar rises above the overlay layer (z-50) only while its own drawer
      // is open, so it never covers another sheet or dialog.
      className={`sticky top-[var(--version-bar-height,0px)] w-full border-b border-border transition-all duration-300 ${
        drawerOpen ? "z-[60]" : "z-50"
      } ${account ? "md:hidden" : ""} ${scrolled ? "bg-background/95 backdrop-blur shadow-sm" : "bg-background"}`}
    >
      {/* Top accent bar */}
      <div className="h-1 w-full bg-gradient-to-r from-brand-primary-light via-brand-primary to-brand-accent" />

      <div className="flex h-16 w-full items-center justify-between px-4">
        <Wordmark href={account ? "/dashboard" : "/"} />

        {account ? (
          <div className="flex items-center">
            {messagesOn && (
              <Link
                href={MESSAGES_PATH}
                aria-current={pathname === MESSAGES_PATH ? "page" : undefined}
                className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "px-2 text-foreground")}
              >
                <MessageCircle className="h-6 w-6" aria-hidden="true" />
                Messages
                {unreadMessages ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="min-w-7 rounded-full bg-primary px-2 text-center text-sm font-semibold text-primary-foreground"
                    >
                      {unreadMessages}
                    </span>
                    <span className="sr-only">, {unreadMessages} unread</span>
                  </>
                ) : null}
              </Link>
            )}
            <MenuDrawer account={account} open={drawerOpen} onOpenChange={setDrawerOpen} />
          </div>
        ) : (
          pathname !== "/login" && (
            <Button
              size="lg"
              className="px-6 text-lg font-semibold"
              nativeButton={false}
              render={<Link href={appHref("/login", { siteUrl: siteConfig.url, landingUrl: siteConfig.landingUrl })} />}
            >
              Sign in
            </Button>
          )
        )}
      </div>
    </header>
  );
}

function MenuDrawer({
  account,
  open,
  onOpenChange,
}: {
  account: Account;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const close = () => onOpenChange(false);

  // Safety net: close the drawer whenever the route changes.
  useEffect(() => {
    onOpenChange(false);
  }, [pathname, onOpenChange]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger
        render={<Button variant="ghost" size="lg" aria-expanded={open} className="gap-2 text-foreground" />}
      >
        <Menu className="h-6 w-6" aria-hidden="true" />
        Menu
      </SheetTrigger>
      {/* The bar covers the drawer's top edge, so the built-in close button would sit under it. */}
      <SheetContent side="right" showCloseButton={false} className="w-[300px] gap-0 pt-[calc(4.25rem+var(--version-bar-height,0px))]">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <FrameNav account={account} onNavigate={close} />
        </div>
        <div className="border-t border-border p-2">
          <AccountBlock account={account} onNavigate={close} />
        </div>
        <SheetClose className="sr-only">Close menu</SheetClose>
      </SheetContent>
    </Sheet>
  );
}
