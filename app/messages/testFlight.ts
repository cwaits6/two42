/**
 * The app's public TestFlight invitation, present only when the variable holds
 * an https join address on testflight.apple.com.
 */
export function testFlightLink(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const invitation =
      url.protocol === "https:" && url.host === "testflight.apple.com" && /^\/join\/[A-Za-z0-9]+$/.test(url.pathname);
    return invitation ? `${url.origin}${url.pathname}` : null;
  } catch {
    return null;
  }
}

/** The TestFlight invitation this deployment names. */
export function configuredTestFlightLink(): string | null {
  return testFlightLink(process.env.NEXT_PUBLIC_TESTFLIGHT_URL);
}
