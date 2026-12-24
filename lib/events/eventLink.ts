// The one place that builds and reads these is the job that emails them.
export {
  answerForLink,
  answerLink,
  FOR_PARAM,
  linkAnswer,
  linkPeople,
  REPLY_PARAM,
  type LinkAnswer,
} from "@/supabase/functions/_shared/event-reply-link";
