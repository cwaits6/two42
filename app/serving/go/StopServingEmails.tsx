"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { failureMessage } from "@/lib/errorCopy";
import { ServingNotice } from "@/components/serving/ServingNotice";
import { SERVING_EMAILS_OFF } from "./stopCopy";

/** The one button press between the link in a serving email and turning the emails off. */
export function StopServingEmails({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function stop() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/serving/unsubscribe?token=${encodeURIComponent(token)}`, {
        method: "POST",
      });
      if (res.ok) setDone(true);
      else {
        setError(
          failureMessage("stop serving emails", res.status, {
            400: "This link no longer works.",
          }),
        );
      }
    } catch {
      setError(failureMessage("stop serving emails", "network"));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return <ServingNotice {...SERVING_EMAILS_OFF}>{null}</ServingNotice>;
  }

  return (
    <ServingNotice
      title="Stop serving"
      em="emails"
      body="This stops serving reminders, emails about open dates, and the email that says someone added you to a date, for every team you are on. You still get an email confirming a date you sign up for."
    >
      <div className="flex flex-col gap-3">
        <Button size="lg" disabled={busy} onClick={stop}>
          Stop serving emails
        </Button>
        {error && <p role="alert" className="text-base text-destructive">{error}</p>}
      </div>
    </ServingNotice>
  );
}
