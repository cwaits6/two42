#!/usr/bin/env node
// Checks live delivery of Messages on a local Supabase stack with the seed
// applied: a row one member's device sends must reach another member's open
// channel, their own topic messages:<profile_id>, and be fetched by their
// device, within a second; the broadcast must carry the conversation's id and
// a sequence number and nothing else; someone outside the group must be
// refused that topic and be told nothing on their own; and a broadcast a
// client sends itself must be refused by the server, over the socket and over
// REST, and reach nobody. Other people may be sending in the
// same chat, so every check follows the sequence number this run's send got.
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
  // ack, so the server answers each send: a refusal comes back as an error,
  // which a dropped connection never does.
  const options = { config: { private: true, broadcast: { self: true, ack: true } } };
  const sent = randomBytes(341);

  // Every rows broadcast for this chat, with when it arrived, so the checks
  // below can pick out the one for this run's own row.
  const told = [];
  const outsiderTold = [];
  let forged = false;
  const forRows = (list) => ({ payload }) => {
    if (payload?.conversation_id === conversation.id) list.push({ payload, at: performance.now() });
  };

  const receiverChannel = receiver.client
    .channel(`messages:${receiver.id}`, options)
    .on("broadcast", { event: "rows" }, forRows(told))
    .on("broadcast", { event: "forged" }, () => {
      forged = true;
    });
  const outsiderChannel = outsider.client
    .channel(`messages:${outsider.id}`, options)
    .on("broadcast", { event: "rows" }, forRows(outsiderTold));

  check((await join(receiverChannel)) === "SUBSCRIBED", "a member of the group joins their own private channel");
  check((await join(outsiderChannel)) === "SUBSCRIBED", "someone outside the group joins theirs");

  const intruderStatus = await join(outsider.client.channel(`messages:${receiver.id}`, options));
  check(intruderStatus === "CHANNEL_ERROR", "and is refused the member's channel", intruderStatus);

  // Asked only while the socket is up: send() falls back to REST without one.
  const forgeable = receiverChannel.state === "joined" && receiver.client.realtime.isConnected();
  check(forgeable, "the member's channel is joined before they try to send on it", receiverChannel.state);
  const forgedOverSocket = forgeable
    ? await receiverChannel.send({ type: "broadcast", event: "forged", payload: { text: "not through the table" } })
    : "not sent";
  check(forgedOverSocket === "error", "the server refuses a broadcast a client sends on its own topic", forgedOverSocket);
  const forgedOverRest = await receiverChannel.httpSend("forged", { text: "not through the table" }).then(
    () => "accepted",
    (error) => error.message,
  );
  check(/unauthori[sz]ed/i.test(forgedOverRest), "and refuses it over REST as unauthorized", forgedOverRest);

  const sentAt = performance.now();
  const { data: seq, error: sendError } = await sender.client.rpc("mls_message_send", {
    _conversation_id: conversation.id,
    _device_id: sender.device,
    _content_type: "application",
    _epoch: conversation.epoch,
    _ciphertext: hex(sent),
  });
  if (sendError) throw new Error(`the send failed: ${sendError.message}`);
  check(seq > conversation.last_seq, "the server gives the row a later sequence number", `seq ${seq}`);

  // One broadcast per stored statement, so this run's row has one of its own.
  const ours = () => told.find(({ payload }) => payload.seq === seq);
  for (let waited = 0; !ours() && waited < 5000; waited += 20) await wait(20);
  const notice = ours();
  let fetched;
  let fetchedAt = 0;
  if (notice) {
    // The broadcast says rows exist; the device fetches them from the table.
    const { data } = await receiver.client.rpc("mls_messages_fetch", {
      _conversation_id: conversation.id,
      _device_id: receiver.device,
      _after_seq: seq - 1,
    });
    fetched = data;
    fetchedAt = performance.now();
  }
  const delay = fetchedAt - sentAt;
  check(Boolean(notice), "the row reaches the other member's open channel");
  check(
    fetchedAt > 0 && delay <= LIMIT_MS,
    `it is broadcast and fetched within ${LIMIT_MS} ms`,
    fetchedAt ? `${Math.round(delay)} ms` : "never",
  );
  const row = fetched?.find((candidate) => candidate.seq === seq);
  check(
    row?.ciphertext === hex(sent) && row?.sender_device_id === sender.device && row?.content_type === "application",
    "the other member's device fetches the same bytes, from the sender's device",
  );
  // `id` is the Realtime service's own id for the broadcast.
  const payloadKeys = notice ? Object.keys(notice.payload).filter((name) => name !== "id").sort().join(",") : undefined;
  check(
    payloadKeys === "conversation_id,seq",
    "the broadcast carries the conversation id and the sequence number, nothing else",
    payloadKeys ?? "no broadcast",
  );

  await wait(300);
  check(outsiderTold.length === 0, "someone outside the group is told nothing about the chat");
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
