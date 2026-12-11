"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CHECK_INTERVAL_MS, fullLoadTarget, isNewVersion, liveVersionId } from "@/lib/versionCheck";

const MESSAGE = "A new version of two42 is available";

/** The live build's id; null for a failed, offline or unreadable check, which is never reported. */
async function fetchLiveVersionId(): Promise<string | null> {
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    if (!res.ok) return null;
    return liveVersionId(await res.json());
  } catch {
    return null;
  }
}

const refresh = () => window.location.reload();

/**
 * Tells a person whose tab is running an older build that a new one is live.
 * It never reloads the page for them: they may be part-way through a form.
 */
export function VersionCheck({ versionId }: { versionId: string | null }) {
  // The first id only: the root layout renders again on the new build after a
  // router.refresh() and would hand over the new id, hiding the change.
  const [loaded] = useState(versionId);
  const [found, setFound] = useState(false);
  const [barShown, setBarShown] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!loaded || found) return;
    let stopped = false;
    let checking = false;
    const check = async () => {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      const live = await fetchLiveVersionId();
      checking = false;
      if (!stopped && isNewVersion(loaded, live)) setFound(true);
    };
    const onVisibilityChange = () => void check();
    document.addEventListener("visibilitychange", onVisibilityChange);
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearInterval(timer);
    };
  }, [loaded, found]);

  useEffect(() => {
    if (!found) return;
    const showBar = () => setBarShown(true);
    toast(MESSAGE, {
      id: "new-version",
      duration: Infinity,
      action: { label: "Refresh", onClick: refresh },
      cancel: { label: "Dismiss", onClick: showBar },
      onDismiss: showBar,
      onAutoClose: showBar,
    });

    // Capture phase, so the full load is chosen before the router handles the
    // click; the router leaves a click alone once its default is prevented.
    // On the root element, not the document: a form's unsaved-changes question
    // captures on the document and has to stop the click before this runs.
    const onClick = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const href = fullLoadTarget(
        event,
        { href: anchor.href, target: anchor.target, download: anchor.hasAttribute("download") },
        window.location.href
      );
      if (!href) return;
      event.preventDefault();
      window.location.assign(href);
    };
    const root = document.documentElement;
    root.addEventListener("click", onClick, true);
    return () => root.removeEventListener("click", onClick, true);
  }, [found]);

  // The sticky header and sidebar sit below the bar by its measured height,
  // which changes with the text size setting and when the message wraps.
  useEffect(() => {
    const el = bar.current;
    if (!barShown || !el) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--version-bar-height", `${el.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--version-bar-height");
    };
  }, [barShown]);

  if (!barShown) return null;

  return (
    <div
      ref={bar}
      role="status"
      className="sticky top-0 z-50 flex w-full items-center justify-center gap-4 border-b border-border bg-brand-warm px-4 py-1 text-base font-medium text-foreground"
    >
      <span className="min-w-0">{MESSAGE}</span>
      <Button size="sm" className="text-base font-semibold" onClick={refresh}>
        Refresh
      </Button>
    </div>
  );
}
