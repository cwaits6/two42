import type { ReplyTone } from "@/components/events/ReplyButtons";
import { replyByLine, spotsLine, type DateSpots, type PlaceLines } from "@/lib/events/spots";
import { cn } from "@/lib/utils";

const COLOR: Record<ReplyTone, string> = {
  default: "text-foreground",
  primary: "text-white",
  quiet: "text-foreground",
};

/** Over the answer: the spots left on the date, and until when it takes replies. */
export function SpotFacts({ id, spots, tone }: { id: string; spots: DateSpots; tone: ReplyTone }) {
  const replyBy = replyByLine(spots);
  if (spots.left === null && !replyBy) return null;
  return (
    <div id={id} data-testid="spot-facts" className={cn("mb-3 space-y-1 text-base", COLOR[tone])}>
      {spots.left !== null && <p className="font-semibold">{spotsLine(spots.left)}</p>}
      {replyBy && <p className="break-words">{replyBy}</p>}
    </div>
  );
}

/** Under the answer: how to join a full date's list, and who of the household stands where on it. */
export function AnswerPlace({ lines, tone }: { lines: PlaceLines; tone: ReplyTone }) {
  return (
    // Always present, so a place that comes with the re-read after a save is announced.
    <div aria-live="polite" data-testid="answer-place" className={cn("text-base", COLOR[tone])}>
      {lines.help && <p className="mt-3">{lines.help}</p>}
      {lines.own && <p className="mt-3 font-semibold">{lines.own}</p>}
      {lines.household.map((line, i) => (
        <p key={`${i}-${line}`} className="mt-3 break-words">
          {line}
        </p>
      ))}
    </div>
  );
}
