import { createHash } from "node:crypto";
import data from "emojibase-data/en/data.json";
import messages from "emojibase-data/en/messages.json";

// The emoji picker's data, served from this origin: the content security
// policy lets the browser fetch from nowhere else that hosts it.
const FILES: Record<string, string> = {
  "data.json": JSON.stringify(data),
  "messages.json": JSON.stringify(messages),
};
const ETAGS = Object.fromEntries(
  Object.entries(FILES).map(([name, body]) => [name, `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`]),
);

export async function GET(request: Request, { params }: { params: Promise<{ locale: string; file: string }> }) {
  const { locale, file } = await params;
  if (locale !== "en" || !Object.hasOwn(FILES, file)) return new Response(null, { status: 404 });
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, max-age=86400",
    ETag: ETAGS[file],
  };
  // The header can list several tags, each possibly marked weak, or be "*".
  const sent = request.headers.get("if-none-match")?.trim() ?? "";
  if (sent === "*" || sent.match(/"[^"]*"/g)?.includes(ETAGS[file])) return new Response(null, { status: 304, headers });
  return new Response(FILES[file], { headers });
}
