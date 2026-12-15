#!/usr/bin/env node
// Checks live delivery of Messages on a local Supabase stack with the seed
// applied: a row one member's device sends must reach another member's open
// channel, and be fetched by their device, within a second; the broadcast must
// carry the conversation's id and a sequence number and nothing else; someone
// outside the group must be refused the channel; and a broadcast a client
// sends itself must reach nobody.
//
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY='YOUR_LOCAL_PUBLISHABLE_KEY' \
//     node scripts/check-live-message.mjs
//
// Local stacks only. The bytes it sends are random, standing in for
// ciphertext: nothing here encrypts. If the seeded church's Messages setting is
// off it turns it on for the run and puts it back. It removes the two devices
// it registers; the rows it sent stay, with no sender.

import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const LIMIT_MS = 1000;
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

/** bytea as PostgREST takes and returns it. */
const hex = (bytes) => `\\x${Buffer.from(bytes).toString("hex")}`;

async function signIn(email) {
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  await client.realtime.setAuth(data.session.access_token);
  return { client, id: data.user.id, device: randomUUID(), registered: false };
}

async function register(person) {
  const { error } = await person.client.rpc("device_register", {
    _device_id: person.device,
    _credential_key: hex(randomBytes(32)),
  });
  if (error) throw new Error(`could not register a device: ${error.message}`);
  person.registered = true;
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

  await register(sender);
  await register(receiver);

  const { data: conversation, error: conversationError } = await sender.client
    .from("conversations")
    .select("id, epoch, last_seq")
    .eq("group_id", GROUP_B)
    .single();
  if (conversationError) throw new Error(`the sender can't see the group's chat: ${conversationError.message}`);
  const topic = `conversation:${conversation.id}`;
  const options = { config: { private: true } };
  const sent = randomBytes(341);

  let receivedAt = 0;
  let fetched;
  let payloadKeys;
  let payloadSeq;
  let forged = false;

  const receiverChannel = receiver.client
    .channel(topic, options)
    .on("broadcast", { event: "rows" }, async ({ payload }) => {
      if (payload.conversation_id !== conversation.id || payload.seq <= conversation.last_seq) return;
      // `id` is the Realtime service's own id for the broadcast.
      payloadKeys = Object.keys(payload).filter((name) => name !== "id").sort().join(",");
      payloadSeq = payload.seq;
      // The broadcast says rows exist; the device fetches them from the table.
      const { data } = await receiver.client.rpc("mls_messages_fetch", {
        _conversation_id: conversation.id,
        _device_id: receiver.device,
        _after_seq: conversation.last_seq,
      });
      fetched = data;
      receivedAt = performance.now();
    })
    .on("broadcast", { event: "forged" }, () => {
      forged = true;
    });
  const senderChannel = sender.client.channel(topic, options).on("broadcast", { event: "forged" }, () => {
    forged = true;
  });

  check((await join(receiverChannel)) === "SUBSCRIBED", "a member of the group joins the chat's private channel");
  check((await join(senderChannel)) === "SUBSCRIBED", "a second member joins it");

  const outsiderStatus = await join(outsider.client.channel(topic, options));
  check(outsiderStatus === "CHANNEL_ERROR", "someone outside the group is refused the channel", outsiderStatus);

  await receiverChannel.send({ type: "broadcast", event: "forged", payload: { text: "not through the table" } });

  const sentAt = performance.now();
  const { data: seq, error: sendError } = await sender.client.rpc("mls_message_send", {
    _conversation_id: conversation.id,
    _device_id: sender.device,
    _content_type: "application",
    _epoch: conversation.epoch,
    _ciphertext: hex(sent),
  });
  if (sendError) throw new Error(`the send failed: ${sendError.message}`);
  check(seq === conversation.last_seq + 1, "the server gives the row the next sequence number", `seq ${seq}`);

  for (let waited = 0; !receivedAt && waited < 5000; waited += 20) await wait(20);
  const delay = receivedAt - sentAt;
  check(Boolean(receivedAt), "the row reaches the other member's open channel");
  check(
    receivedAt > 0 && delay <= LIMIT_MS,
    `it is broadcast and fetched within ${LIMIT_MS} ms`,
    receivedAt ? `${Math.round(delay)} ms` : "never",
  );
  const row = fetched?.find((candidate) => candidate.seq === seq);
  check(
    row?.ciphertext === hex(sent) && row?.sender_device_id === sender.device && row?.content_type === "application",
    "the other member's device fetches the same bytes, from the sender's device",
  );
  check(
    payloadKeys === "conversation_id,seq",
    "the broadcast carries the conversation id and the sequence number, nothing else",
    payloadKeys ?? "no broadcast",
  );
  check(payloadSeq === seq, "the sequence number it carries is the sent row's", `seq ${payloadSeq}`);

  await wait(300);
  check(!forged, "a broadcast a client sends itself reaches nobody");
} finally {
  for (const person of [sender, receiver]) {
    if (!person.registered) continue;
    const { error } = await person.client.rpc("device_remove", { _device_id: person.device });
    check(!error, "a device the run registered is removed");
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
