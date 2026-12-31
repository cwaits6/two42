import { NextResponse } from "next/server";

// Read per request, so a deployment picks up ANDROID_CERT_FINGERPRINTS without a rebuild.
export const dynamic = "force-dynamic";

/** A SHA-256 certificate fingerprint as Play Console, EAS and keytool print it: 32 hex pairs joined by colons. */
const FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

/**
 * The phone app's store build only. Its development build is signed with
 * Android's public debug key, so listing that would let anyone's app take
 * these links, with the invite and setup tokens in them.
 */
const PACKAGE_NAME = "app.two42.mobile";

/** The fingerprints, or none when any is malformed, so a typo never quietly drops one signing key. */
function fingerprints(value: string): string[] {
  const entries = value.toUpperCase().split(/[\s,]+/).filter(Boolean);
  return entries.every((entry) => FINGERPRINT.test(entry)) ? [...new Set(entries)] : [];
}

/**
 * GET /.well-known/assetlinks.json — tells Android that the phone app may
 * open this host's links, whose paths the app's own manifest names, and use
 * this host's passkeys. Served on
 * the canonical host only: the public host redirects every other path to it,
 * and Google refuses a file behind a redirect. Without
 * ANDROID_CERT_FINGERPRINTS it is a 404, so an install with no phone app of
 * its own associates nothing.
 */
export function GET() {
  const certificates = fingerprints(process.env.ANDROID_CERT_FINGERPRINTS ?? "");
  if (certificates.length === 0) return new NextResponse("Not Found", { status: 404 });
  return NextResponse.json(
    [
      {
        // The second lets the app make and use passkeys for this host.
        relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
        target: { namespace: "android_app", package_name: PACKAGE_NAME, sha256_cert_fingerprints: certificates },
      },
    ],
    { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } },
  );
}
