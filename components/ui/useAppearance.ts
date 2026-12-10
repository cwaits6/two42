"use client"

import { useSyncExternalStore } from "react"

import {
  APPEARANCE_KEY,
  DARK_QUERY,
  parseAppearance,
  resolveScheme,
  type Appearance,
  type Scheme,
} from "@/lib/appearance"

const listeners = new Set<() => void>()
// Holds a choice made where storage is blocked, so it still applies this visit.
let held: Appearance | null = null

function stored(): Appearance {
  if (held) return held
  try {
    return parseAppearance(localStorage.getItem(APPEARANCE_KEY))
  } catch {
    return "system"
  }
}

const deviceDark = () => typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches

const scheme = (): Scheme => resolveScheme(stored(), deviceDark())

function apply() {
  document.documentElement.classList.toggle("dark", scheme() === "dark")
  for (const listener of listeners) listener()
}

/**
 * The first subscriber also starts following the device's setting and a
 * choice made in another tab. The Toaster in the root layout subscribes on
 * every page, so the page follows both wherever it is.
 */
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size > 1) return () => void listeners.delete(listener)
  const media = typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== APPEARANCE_KEY) return
    held = null
    apply()
  }
  media?.addEventListener("change", apply)
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    media?.removeEventListener("change", apply)
    window.removeEventListener("storage", onStorage)
  }
}

/** Saves the choice on this device and applies it at once. */
export function setAppearance(choice: Appearance) {
  held = choice
  try {
    if (choice === "system") localStorage.removeItem(APPEARANCE_KEY)
    else localStorage.setItem(APPEARANCE_KEY, choice)
    held = null
  } catch {
    // Private browsing can block storage; `held` keeps the choice this visit.
  }
  apply()
}

/** System, Light or Dark as chosen on this device; System until the page hydrates. */
export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, stored, () => "system")
}

/** The mode on screen now; light until the page hydrates. */
export function useScheme(): Scheme {
  return useSyncExternalStore(subscribe, scheme, () => "light")
}
