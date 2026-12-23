import { ANSWER_PARAM, EVERY_DATE_ANSWER } from "@/shared/questions";

/** Tells one quick Going from the next: opening an event that is already open only changes its params. */
const TAP_PARAM = "tap";

/** The params an event's screen is opened with, beside its own. */
export type GoingParams = { [ANSWER_PARAM]?: string; [TAP_PARAM]?: string };

/** `href`, which has an answer picked, as opened by one tap. */
export const withTap = (href: string, tap: number) => `${href}&${TAP_PARAM}=${tap}`;

/** The quick Going that opened an event's screen; 0 when it was opened to be read. A web link names no tap. */
export const goingTap = (params: GoingParams) => tapFor(params, "yes");
/** The same for Going to every date. */
export const everyDateTap = (params: GoingParams) => tapFor(params, EVERY_DATE_ANSWER);
const tapFor = (params: GoingParams, answer: string) => (params[ANSWER_PARAM] === answer ? Number(params[TAP_PARAM]) || 1 : 0);
