// Addresses nobody can own, which tests, the seed and sample data use. Sending
// to one only bounces, and still counts toward Resend's quota, so neither
// sender asks Resend to.
//
// Shared with the app's lib/email/send.ts, so it stays free of Deno and Node APIs.

// RFC 2606 and RFC 6761 keep the first four names out of public use, and
// RFC 6762 the last. local.dev is the seed's own domain.
const RESERVED = /(^|\.)(test|example|invalid|localhost|local|example\.(com|net|org)|local\.dev)$/;

/** True for an address, bare or as `Name <address>`, at a domain that takes no mail. */
export function isReservedAddress(address: string): boolean {
  const domain = address.slice(address.lastIndexOf("@") + 1).replace(/>?\s*$/, "").toLowerCase();
  return RESERVED.test(domain);
}

/** The recipients that can take mail, in the shape Resend's `to` came in; null when none can. */
export function deliverable(to: unknown): unknown {
  if (Array.isArray(to)) {
    const rest = to.filter((address) => !(typeof address === "string" && isReservedAddress(address)));
    return rest.length || !to.length ? rest : null;
  }
  return typeof to === "string" && isReservedAddress(to) ? null : to;
}
