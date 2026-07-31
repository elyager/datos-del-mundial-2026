#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const workflow = JSON.parse(
  await readFile(
    path.join(
      root,
      "workflows/World Cup 2026 match alerts v1.0.9-24h-reply-window-template.json",
    ),
    "utf8",
  ),
);
const notificationData = JSON.parse(
  await readFile(path.join(root, "data/worldcup-2026/notification-data.json"), "utf8"),
);

const byName = new Map(workflow.nodes.map((node) => [node.name, node]));
const node = (name) => {
  const found = byName.get(name);
  assert.ok(found, `Missing node: ${name}`);
  return found;
};
const outputs = (name, branch = 0) =>
  (workflow.connections[name]?.main?.[branch] ?? []).map((target) => target.node);

for (const [source, connection] of Object.entries(workflow.connections)) {
  assert.ok(byName.has(source), `Missing connection source: ${source}`);
  for (const branch of connection.main ?? []) {
    for (const target of branch ?? []) {
      assert.ok(byName.has(target.node), `Missing connection target: ${source} -> ${target.node}`);
    }
  }
}

for (const candidate of workflow.nodes.filter((item) => item.type === "n8n-nodes-base.code")) {
  assert.ok(candidate.parameters.mode, `Code node lacks explicit mode: ${candidate.name}`);
  new Function("$", "$input", "$json", "$binary", candidate.parameters.jsCode);
}

assert.equal(node("Send match alert").parameters.recipientPhoneNumber, "={{ $json.recipientPhoneNumber }}");
assert.equal(node("Send generated image").parameters.mediaPropertyName, "data");
assert.equal(node("Send reply-to-continue template").parameters.template, "=world_cup_reply_to_continue|es_MX");
assert.deepEqual(outputs("Evaluate reply windows"), ["Manual replay preview?"]);
assert.deepEqual(outputs("Manual replay preview?", 0), ["Assess image eligibility"]);
assert.deepEqual(outputs("Manual replay preview?", 1), ["Reply window open?"]);
assert.deepEqual(outputs("Get inbound match alert state"), ["Prepare inbound contact update"]);
assert.deepEqual(outputs("Prepare inbound contact update"), ["Upsert inbound contact state"]);
assert.deepEqual(outputs("Upsert inbound contact state"), ["Select pending inbound actions"]);
assert.deepEqual(outputs("Generated image downloaded?", 0), ["Send generated image?"]);
assert.deepEqual(outputs("Send generated image?", 1), ["Manual replay result"]);

const manualSettings = new Function(node("Manual test settings").parameters.jsCode)()[0].json;
assert.equal(manualSettings.deliveryMode, "preview");
assert.equal(manualSettings.persistState, false);
assert.equal(manualSettings.useStaticTestImage, false);

const selectDue = new Function("$", node("Select due matches").parameters.jsCode);
const manualSelection = selectDue((name) => ({
  first: () => ({
    json: name === "Fetch World Cup alert data"
      ? notificationData
      : { ...manualSettings, manualMatchId: "M011" },
  }),
}));
assert.equal(manualSelection.length, 1);
assert.equal(manualSelection[0].json.id, "M011");
assert.equal(manualSelection[0].json.deliveryMode, "preview");

const evaluate = new Function("$", "$input", node("Evaluate reply windows").parameters.jsCode);
const alert = {
  matchId: "M011",
  alertKey: "replay:M011:test",
  recipientWaId: "5210000000000",
  recipientPhoneNumber: "520000000000",
  isManualTest: true,
  deliveryMode: "send",
  persistState: false,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const futureContact = {
  phone_number: alert.recipientWaId,
  last_inbound_at: new Date(Date.now() + 60 * 60_000).toISOString(),
};
const evaluateResult = evaluate(
  (name) => ({ all: () => name === "Add alert recipients" ? [{ json: alert }] : [] }),
  { all: () => [{ json: futureContact }] },
);
assert.equal(evaluateResult[0].json.replyWindowOpen, false);
assert.equal(evaluateResult[0].json.futureTimestampIgnored, true);
assert.equal(evaluateResult[0].json.persistState, true);

const prepareInbound = new Function("$", "$input", node("Prepare inbound contact update").parameters.jsCode);
const inbound = {
  recipientWaId: alert.recipientWaId,
  inboundAt: new Date(Date.now() - 60_000).toISOString(),
  inboundMessageId: "new-message",
};
const prepared = prepareInbound(
  (name) => ({
    all: () => name === "Get inbound contact state"
      ? [{ json: { ...futureContact, last_inbound_message_id: "old-message" } }]
      : [{ json: inbound }],
  }),
  { all: () => [] },
);
assert.equal(prepared.length, 1);
assert.equal(prepared[0].json.last_inbound_message_id, "new-message");

const duplicate = prepareInbound(
  (name) => ({
    all: () => name === "Get inbound contact state"
      ? [{ json: { phone_number: alert.recipientWaId, last_inbound_at: inbound.inboundAt, last_inbound_message_id: "new-message" } }]
      : [{ json: inbound }],
  }),
  { all: () => [] },
);
assert.equal(duplicate.length, 0);

console.log("Match-alert workflow validation passed.");
