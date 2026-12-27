import { HOSTED_BY, type HostPerson } from "@/lib/events/coHosts";
import { displayName } from "@/lib/names";
import { PersonAvatar } from "@/components/events/PersonAvatar";

export function HostedBy({ hosts }: { hosts: HostPerson[] }) {
  if (hosts.length === 0) return null;
  return (
    <section aria-labelledby="hosted-by" className="rounded-2xl border border-border bg-card p-6">
      <h2 id="hosted-by" className="mb-4 font-serif text-xl font-medium tracking-tight text-foreground">
        {HOSTED_BY}
      </h2>
      <ul className="space-y-1.5">
        {hosts.map((host) => (
          <li key={host.id} className="flex items-center gap-3">
            <PersonAvatar id={host.id} person={host} photo={host.avatar_url} />
            <span className="min-w-0 flex-1 break-words font-sans text-base text-foreground">{displayName(host)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
