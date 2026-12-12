#!/usr/bin/env node
// Checks live delivery of messages on a local Supabase stack with the seed
// applied: a message one signed-in member inserts must reach another member's
// open channel, and be read by them, within a second; someone outside the
// group must be refused the channel; typing (presence) must pass between
// members; and a broadcast a client sends itself must reach nobody.
//
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY='YOUR_LOCAL_PUBLISHABLE_KEY' \
//     node scripts/check-live-message.mjs
//
// Local stacks only. If the seeded church's Messages setting is off it turns it
// on for the run and puts it back, and it deletes the message it sent; the
// emptied row stays.

import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const LIMIT_MS = 1000;
const PRESENCE_TIMEOUT_MS = 5000;
const GROUP_B = "c0000000-0000-0000-0000-00000000000b";
const PASSWORD = "password123";

if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  console.error(`Refusing to run against ${url}: local stacks only.`);
  process.exit(2);
}
if (!key) {
  console.error("Set SUPABASE_PUBLISHABLE_KEY to the local stack's publishable key.");
  process.exit(2);
}

const failures = [];
function check(ok, label, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures.push(label);
}

async function signIn(email) {
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  await client.realtime.setAuth(data.session.access_token);
  return { client, id: data.user.id };
}

/** Resolves with the channel's first settled status: SUBSCRIBED, CHANNEL_ERROR or TIMED_OUT. */
function join(channel) {
  return new Promise((resolve) => {
    channel.subscribe((status) => {
      if (status !== "CLOSED") resolve(status);
    });
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const admin = await signIn("admin@local.dev");
const sender = await signIn("leo.loremsworth@example.test");
const receiver = await signIn("ruth.fixtureton@example.test");
const outsider = await signIn("ava.sampleton@example.test");

const { data: org, error: orgError } = await admin.client
  .from("organizations")
  .select("id, messages_enabled")
  .single();
if (orgError) throw new Error(`could not read the church: ${orgError.message}`);

let messageId;
let turnedOn = false;
try {
  if (!org.messages_enabled) {
    const { data: switched, error: switchError } = await admin.client
      .from("organizations")
      .update({ messages_enabled: true })
      .eq("id", org.id)
      .select("id");
    if (switchError || switched.length !== 1) throw new Error("could not turn Messages on");
    turnedOn = true;
  }

  const { data: conversation, error: conversationError } = await sender.client
    .from("conversations")
    .select("id")
    .eq("group_id", GROUP_B)
    .single();
  if (conversationError) throw new Error(`the sender can't see the group's chat: ${conversationError.message}`);
  const topic = `conversation:${conversation.id}`;
  const options = { config: { private: true } };

  let receivedAt = 0;
  let received;
  let forged = false;
  let carriedText = false;
  let typingSeen = false;

  const receiverChannel = receiver.client
    .channel(topic, options)
    .on("broadcast", { event: "INSERT" }, async ({ payload }) => {
      if (payload.table !== "messages" || payload.record.id !== messageId) return;
      carriedText = "body" in payload.record;
      // The broadcast names the message; its text is read from the table.
      const { data } = await receiver.client.from("messages").select("body, author_id").eq("id", messageId).single();
      received = data;
      receivedAt = performance.now();
    })
    .on("broadcast", { event: "forged" }, () => {
      forged = true;
    });
  const senderChannel = sender.client
    .channel(topic, options)
    .on("broadcast", { event: "forged" }, () => {
      forged = true;
    })
    .on("presence", { event: "sync" }, () => {
      const people = Object.values(senderChannel.presenceState()).flat();
      if (people.some((person) => person.typing === receiver.id)) typingSeen = true;
    });

  check((await join(receiverChannel)) === "SUBSCRIBED", "a member of the group joins the chat's private channel");
  check((await join(senderChannel)) === "SUBSCRIBED", "a second member joins it");

  const outsiderStatus = await join(outsider.client.channel(topic, options));
  check(outsiderStatus === "CHANNEL_ERROR", "someone outside the group is refused the channel", outsiderStatus);

  await receiverChannel.track({ typing: receiver.id });
  await receiverChannel.send({ type: "broadcast", event: "forged", payload: { body: "not through the table" } });

  messageId = crypto.randomUUID();
  const sentAt = performance.now();
  const { error: insertError } = await sender.client.from("messages").insert({
    id: messageId,
    conversation_id: conversation.id,
    author_id: sender.id,
    body: "live delivery check",
  });
  if (insertError) {
    // A code means the database refused the row, so there is nothing to delete.
    if (insertError.code) messageId = undefined;
    throw new Error(`the insert failed: ${insertError.message}`);
  }

  for (let waited = 0; !receivedAt && waited < 5000; waited += 20) await wait(20);
  const delay = receivedAt - sentAt;
  check(Boolean(receivedAt), "the message reaches the other member's open channel");
  check(
    receivedAt > 0 && delay <= LIMIT_MS,
    `it arrives within ${LIMIT_MS} ms`,
    receivedAt ? `${Math.round(delay)} ms` : "never",
  );
  check(received?.body === "live delivery check" && received?.author_id === sender.id, "with its text and author");
  check(!carriedText, "the broadcast itself carries no message text");

  for (let waited = 0; !typingSeen && waited < PRESENCE_TIMEOUT_MS; waited += 20) await wait(20);
  check(typingSeen, "typing passes between members as presence", typingSeen ? "" : `not within ${PRESENCE_TIMEOUT_MS} ms`);
  check(!forged, "a broadcast a client sends itself reaches nobody");
} finally {
  if (messageId) {
    const { error: deleteError } = await sender.client.rpc("message_delete", { _message_id: messageId });
    check(!deleteError, "the test message is deleted");
  }
  // Only a setting this run turned on is turned off again; a change made to it meanwhile is not kept.
  if (turnedOn) {
    const { data: restored, error: restoreError } = await admin.client
      .from("organizations")
      .update({ messages_enabled: false })
      .eq("id", org.id)
      .select("id");
    check(!restoreError && restored?.length === 1, "the Messages setting is put back");
  }
  for (const { client } of [admin, sender, receiver, outsider]) await client.removeAllChannels();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll live-delivery checks passed.");
process.exit(0);
