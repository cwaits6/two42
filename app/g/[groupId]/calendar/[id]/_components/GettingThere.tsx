import { MessageSquare, Phone } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { CALL, CONTACT_LABEL, dialable, GETTING_THERE, shownFields, TEXT, type GettingThere as There } from "@/lib/events/gettingThere";
import { formatPhone } from "@/lib/sanitize";

const LABEL = "font-sans text-base font-semibold text-muted-foreground";
// Links, so a phone offers its own call and message apps; 48 px tall.
const ACTION = buttonVariants({ variant: "outline", className: "min-h-12 px-5 text-base" });

/** The section; nothing when no field has a value. Side by side from two columns up, one column on a phone. */
export function GettingThere({ there }: { there: There | null }) {
  const shown = shownFields(there);
  if (!shown) return null;
  const { texts, contact } = shown;
  return (
    <section aria-labelledby="getting-there" className="rounded-2xl border border-border bg-card p-6">
      <h2 id="getting-there" className="mb-4 font-serif text-xl font-medium tracking-tight text-foreground">
        {GETTING_THERE}
      </h2>
      <dl className="grid grid-cols-1 gap-5 md:auto-cols-fr md:grid-flow-col md:gap-8">
        {texts.map(({ label, text }) => (
          <div key={label} className="min-w-0">
            <dt className={LABEL}>{label}</dt>
            <dd className="mt-1 break-words whitespace-pre-line font-sans text-lg text-foreground">{text}</dd>
          </div>
        ))}
        {contact && (
          <div className="min-w-0">
            <dt className={LABEL}>{CONTACT_LABEL}</dt>
            <dd className="mt-1 font-sans text-lg text-foreground">
              <span className="break-words">{contact.name}</span>
              {contact.phone && (
                <>
                  <span className="block whitespace-nowrap">{formatPhone(contact.phone) || contact.phone}</span>
                  <span className="mt-3 flex flex-wrap gap-3">
                    <a href={`tel:${dialable(contact.phone)}`} className={ACTION}>
                      <Phone aria-hidden="true" />
                      {CALL}
                    </a>
                    <a href={`sms:${dialable(contact.phone)}`} className={ACTION}>
                      <MessageSquare aria-hidden="true" />
                      {TEXT}
                    </a>
                  </span>
                </>
              )}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
