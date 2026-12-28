import { webLinks } from "@/lib/webLinks";

/** Plain text with its paragraphs kept and each web address in it a link. */
export function LinkedText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={className}>
      {webLinks(text).map((part, i) =>
        part.href ? (
          <a
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-primary-text underline underline-offset-4"
          >
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </p>
  );
}
