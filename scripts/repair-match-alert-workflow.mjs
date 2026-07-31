#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const target = path.join(
  root,
  "workflows/World Cup 2026 match alerts v1.0.9-24h-reply-window-template.json",
);
const source = path.resolve(process.argv[2] ?? target);

const [sourceWorkflow, previousWorkflow] = await Promise.all([
  readFile(source, "utf8").then(JSON.parse),
  readFile(target, "utf8").then(JSON.parse),
]);

const workflow = structuredClone(sourceWorkflow);
const previousModes = new Map(
  previousWorkflow.nodes
    .filter((node) => node.type === "n8n-nodes-base.code" && node.parameters?.mode)
    .map((node) => [node.name, node.parameters.mode]),
);

function requireNode(name) {
  const node = workflow.nodes.find((candidate) => candidate.name === name);
  if (!node) throw new Error(`Missing workflow node: ${name}`);
  return node;
}

function upsertNode(node) {
  const index = workflow.nodes.findIndex((candidate) => candidate.name === node.name);
  if (index >= 0) workflow.nodes[index] = node;
  else workflow.nodes.push(node);
}

for (const node of workflow.nodes) {
  if (node.type !== "n8n-nodes-base.code") continue;
  const previousMode = previousModes.get(node.name);
  if (previousMode && !node.parameters.mode) node.parameters.mode = previousMode;
}

requireNode("Manual test settings").parameters = {
  mode: "runOnceForAllItems",
  jsCode: String.raw`return [{
  json: {
    isManualTest: true,
    manualMatchId: 'M101',
    deliveryMode: 'preview',
    replayRequestId: 'manual-' + new Date().toISOString(),
    persistState: false,
    useStaticTestImage: false,
    staticTestImageUrl: '',
  },
}];`,
};

requireNode("Select due matches").parameters = {
  mode: "runOnceForAllItems",
  jsCode: String.raw`const data = $('Fetch World Cup alert data').first().json;
const manual = (() => {
  try { return $('Manual test settings').first().json; } catch { return {}; }
})();
const isManualTest = manual.isManualTest === true;
const now = new Date();
const toleranceMs = 2 * 60 * 1000;
const deliveryMode = manual.deliveryMode === 'send' ? 'send' : 'preview';
const manualMatchId = String(manual.manualMatchId ?? '').trim().toUpperCase();
const matches = data.matches ?? [];

let selected;
if (isManualTest) {
  if (!/^M\d{3}$/.test(manualMatchId)) {
    throw new Error('Manual test settings must provide manualMatchId such as M101.');
  }
  selected = matches.filter((match) => String(match.id).toUpperCase() === manualMatchId);
  if (selected.length !== 1) throw new Error('Unknown manualMatchId: ' + manualMatchId);
} else {
  selected = matches.filter((match) => {
    const alertAt = new Date(match.alertAtUtc);
    const kickoffAt = new Date(match.kickoffUtc);
    const expiresAt = new Date(kickoffAt.getTime() + 90 * 60 * 1000);
    if ([alertAt, kickoffAt, expiresAt].some((date) => Number.isNaN(date.getTime()))) return false;
    return alertAt.getTime() <= now.getTime() + toleranceMs && now.getTime() <= expiresAt.getTime();
  });
}

return selected.map((match) => {
  const kickoffAt = new Date(match.kickoffUtc);
  const expiresAt = isManualTest
    ? new Date(now.getTime() + 24 * 60 * 60 * 1000)
    : new Date(kickoffAt.getTime() + 90 * 60 * 1000);
  return {
    json: {
      ...match,
      effectiveNow: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      isManualTest,
      deliveryMode: isManualTest ? deliveryMode : 'send',
      replayRequestId: isManualTest
        ? String(manual.replayRequestId ?? ('manual-' + now.toISOString()))
        : null,
      persistState: isManualTest ? manual.persistState === true : true,
    },
  };
});`,
};

const addRecipients = requireNode("Add alert recipients");
addRecipients.parameters.mode = "runOnceForAllItems";
addRecipients.parameters.jsCode = addRecipients.parameters.jsCode.replace(
  "alertKey: item.json.matchId + ':' + recipientWaId,",
  String.raw`alertKey: item.json.isManualTest
        ? 'replay:' + item.json.matchId + ':' + recipientWaId + ':' + item.json.replayRequestId
        : item.json.matchId + ':' + recipientWaId,`,
);

requireNode("Evaluate reply windows").parameters = {
  mode: "runOnceForAllItems",
  jsCode: String.raw`const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
function canonicalWaId(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (/^521\d{10}$/.test(digits)) return digits;
  if (/^52\d{10}$/.test(digits)) return '521' + digits.slice(2);
  return digits;
}
function date(value) {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
}
const now = new Date();
const contacts = new Map();
const futureContactKeys = new Set();
for (const item of $input.all()) {
  const row = item.json;
  if (!row?.phone_number) continue;
  const key = canonicalWaId(row.phone_number);
  const lastInbound = date(row.last_inbound_at);
  if (lastInbound && lastInbound.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    futureContactKeys.add(key);
    continue;
  }
  const existing = contacts.get(key);
  if (!existing || (lastInbound?.getTime() ?? 0) > (date(existing.last_inbound_at)?.getTime() ?? 0)) {
    contacts.set(key, row);
  }
}
const states = new Map();
for (const item of $('Get match alert state').all()) {
  if (item.json?.alert_key) states.set(item.json.alert_key, item.json);
}
return $('Add alert recipients').all().flatMap((item) => {
  const alert = item.json;
  const existingState = states.get(alert.alertKey);
  if (!alert.isManualTest) {
    if (now > new Date(alert.expiresAt)) return [];
    if (['delivered','superseded','expired'].includes(existingState?.status)) return [];
    if (existingState?.status === 'pending' && existingState?.template_message_id) return [];
  }
  const contact = contacts.get(alert.recipientWaId);
  const lastInbound = date(contact?.last_inbound_at);
  const ageMs = lastInbound ? now.getTime() - lastInbound.getTime() : null;
  const replyWindowOpen = ageMs !== null && ageMs >= 0 && ageMs < REPLY_WINDOW_MS;
  const futureTimestampIgnored = futureContactKeys.has(alert.recipientWaId) && !contact;
  return [{
    json: {
      ...alert,
      persistState: alert.isManualTest && alert.deliveryMode === 'send' && !replyWindowOpen
        ? true
        : alert.persistState,
      existingState: existingState ?? null,
      lastInboundAt: lastInbound?.toISOString() ?? null,
      replyWindowEvaluatedAt: now.toISOString(),
      replyWindowAgeMinutes: ageMs === null ? null : Math.floor(ageMs / 60000),
      replyWindowOpen,
      futureTimestampIgnored,
      templateName: 'world_cup_reply_to_continue',
      templateLanguage: 'es_MX',
      templateReason: replyWindowOpen
        ? 'last inbound is inside the 24 hour reply window'
        : futureTimestampIgnored
          ? 'stored inbound timestamp is in the future and was ignored'
          : contact
            ? 'last inbound is outside the 24 hour reply window'
            : 'no valid inbound message recorded for this phone number',
    },
  }];
});`,
};

requireNode("Send match alert").parameters.recipientPhoneNumber =
  "={{ $json.recipientPhoneNumber }}";
requireNode("Send generated image").parameters.mediaPropertyName = "data";
requireNode("Send reply-to-continue template").parameters.template =
  "=world_cup_reply_to_continue|es_MX";

const prepareInbound =
  workflow.nodes.find((node) => node.name === "Select inbound actions") ??
  requireNode("Prepare inbound contact update");
prepareInbound.name = "Prepare inbound contact update";
prepareInbound.position = [1540, 660];
prepareInbound.parameters = {
  mode: "runOnceForAllItems",
  jsCode: String.raw`const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
function canonicalWaId(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (/^521\d{10}$/.test(digits)) return digits;
  if (/^52\d{10}$/.test(digits)) return '521' + digits.slice(2);
  return digits;
}
const now = new Date();
const contacts = new Map();
for (const item of $('Get inbound contact state').all()) {
  const row = item.json;
  if (!row?.phone_number) continue;
  contacts.set(canonicalWaId(row.phone_number), row);
}
const newestInboundByRecipient = new Map();
for (const item of $('Normalize inbound messages').all()) {
  const incoming = item.json;
  const incomingAt = new Date(incoming.inboundAt);
  if (Number.isNaN(incomingAt.getTime())) continue;
  if (incomingAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) continue;
  const existing = newestInboundByRecipient.get(incoming.recipientWaId);
  if (!existing || incomingAt > new Date(existing.inboundAt)) {
    newestInboundByRecipient.set(incoming.recipientWaId, incoming);
  }
}
const output = [];
for (const inbound of newestInboundByRecipient.values()) {
  const contact = contacts.get(inbound.recipientWaId);
  const storedAt = contact?.last_inbound_at ? new Date(contact.last_inbound_at) : null;
  const storedIsFuture = storedAt && !Number.isNaN(storedAt.getTime()) &&
    storedAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS;
  if (!storedIsFuture && contact?.last_inbound_message_id === inbound.inboundMessageId) continue;
  if (!storedIsFuture && storedAt && !Number.isNaN(storedAt.getTime()) &&
      new Date(inbound.inboundAt) <= storedAt) continue;
  output.push({
    json: {
      phone_number: inbound.recipientWaId,
      last_inbound_at: inbound.inboundAt,
      last_inbound_message_id: inbound.inboundMessageId,
      updated_at: now.toISOString(),
    },
  });
}
return output;`,
};

upsertNode({
  parameters: {
    mode: "runOnceForAllItems",
    jsCode: String.raw`function canonicalWaId(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (/^521\d{10}$/.test(digits)) return digits;
  if (/^52\d{10}$/.test(digits)) return '521' + digits.slice(2);
  return digits;
}
function sendPhone(value) {
  const waId = canonicalWaId(value);
  return /^521\d{10}$/.test(waId) ? '52' + waId.slice(3) : waId;
}
const stateRows = $('Get inbound match alert state').all()
  .map((item) => item.json)
  .filter((row) => row?.alert_key);
const now = new Date();
const newestInboundByRecipient = new Map();
for (const item of $('Normalize inbound messages').all()) {
  const incoming = item.json;
  const existing = newestInboundByRecipient.get(incoming.recipientWaId);
  if (!existing || new Date(incoming.inboundAt) > new Date(existing.inboundAt)) {
    newestInboundByRecipient.set(incoming.recipientWaId, incoming);
  }
}
const output = [];
for (const inbound of newestInboundByRecipient.values()) {
  const pending = stateRows
    .filter((row) => canonicalWaId(row.recipient_wa_id) === inbound.recipientWaId && row.status === 'pending')
    .sort((a, b) => {
      const updated = new Date(b.updated_at ?? 0) - new Date(a.updated_at ?? 0);
      return updated || (new Date(b.kickoff_at ?? 0) - new Date(a.kickoff_at ?? 0));
    });
  const unexpired = pending.filter((row) =>
    new Date(row.expires_at) >= now && new Date(row.expires_at) >= new Date(inbound.inboundAt));
  const newest = unexpired[0] ?? null;
  for (const row of pending) {
    if (newest && row.alert_key === newest.alert_key) continue;
    output.push({
      json: {
        ...row,
        action: 'update_alert_state',
        status: new Date(row.expires_at) < now ? 'expired' : 'superseded',
        updated_at: now.toISOString(),
      },
    });
  }
  if (!newest) continue;
  let cardInput = null;
  try { cardInput = newest.card_input_json ? JSON.parse(newest.card_input_json) : null; } catch {}
  output.push({
    json: {
      action: 'resume',
      matchId: newest.match_id,
      alertKey: newest.alert_key,
      recipientWaId: newest.recipient_wa_id,
      recipientPhoneNumber: newest.recipient_phone_number || sendPhone(newest.recipient_wa_id),
      alertAtUtc: newest.alert_at,
      kickoffUtc: newest.kickoff_at,
      expiresAt: newest.expires_at,
      message: newest.text_body,
      cardInput,
      sendGeneratedImage: true,
      persistState: true,
      isManualTest: false,
      deliveryMode: 'send',
      existingState: newest,
    },
  });
}
return output;`,
  },
  type: "n8n-nodes-base.code",
  typeVersion: 2,
  position: [2200, 660],
  id: "select-pending-inbound-actions-20260714",
  name: "Select pending inbound actions",
});

upsertNode({
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [{
        id: "manual-replay-preview-condition-20260714",
        leftValue: "={{ $json.isManualTest === true && $json.deliveryMode === 'preview' }}",
        operator: { type: "boolean", operation: "true", singleValue: true },
      }],
      combinator: "and",
    },
    options: {},
  },
  type: "n8n-nodes-base.if",
  typeVersion: 2.2,
  position: [2860, 240],
  id: "manual-replay-preview-if-20260714",
  name: "Manual replay preview?",
});

upsertNode({
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [{
        id: "send-generated-image-condition-20260714",
        leftValue: "={{ $json.deliveryMode !== 'preview' }}",
        operator: { type: "boolean", operation: "true", singleValue: true },
      }],
      combinator: "and",
    },
    options: {},
  },
  type: "n8n-nodes-base.if",
  typeVersion: 2.2,
  position: [6820, 100],
  id: "send-generated-image-if-20260714",
  name: "Send generated image?",
});

upsertNode({
  parameters: {
    mode: "runOnceForEachItem",
    jsCode: String.raw`return {
  json: {
    ...$json,
    manualReplayComplete: true,
    whatsappSent: false,
    previewImageUrl: $json.outputUrl ?? null,
  },
  binary: $binary,
};`,
  },
  type: "n8n-nodes-base.code",
  typeVersion: 2,
  position: [7040, 260],
  id: "manual-replay-result-20260714",
  name: "Manual replay result",
});

workflow.nodes = workflow.nodes.filter((node) => node.name !== "Update contact state?");

workflow.connections["Evaluate reply windows"] = {
  main: [[{ node: "Manual replay preview?", type: "main", index: 0 }]],
};
workflow.connections["Manual replay preview?"] = {
  main: [
    [{ node: "Assess image eligibility", type: "main", index: 0 }],
    [{ node: "Reply window open?", type: "main", index: 0 }],
  ],
};
workflow.connections["Generated image downloaded?"] = {
  main: [
    [{ node: "Send generated image?", type: "main", index: 0 }],
    [{ node: "Prepare image failure state", type: "main", index: 0 }],
  ],
};
workflow.connections["Send generated image?"] = {
  main: [
    [{ node: "Prepare generated image send", type: "main", index: 0 }],
    [{ node: "Manual replay result", type: "main", index: 0 }],
  ],
};
workflow.connections["Get inbound match alert state"] = {
  main: [[{ node: "Prepare inbound contact update", type: "main", index: 0 }]],
};
workflow.connections["Prepare inbound contact update"] = {
  main: [[{ node: "Upsert inbound contact state", type: "main", index: 0 }]],
};
workflow.connections["Upsert inbound contact state"] = {
  main: [[{ node: "Select pending inbound actions", type: "main", index: 0 }]],
};
workflow.connections["Select pending inbound actions"] = {
  main: [[{ node: "Resume pending alert?", type: "main", index: 0 }]],
};
workflow.connections["Resume pending alert?"] = {
  main: [
    [{ node: "Prepare match text send", type: "main", index: 0 }],
    [{ node: "Update pending alert status", type: "main", index: 0 }],
  ],
};

delete workflow.connections["Select inbound actions"];
delete workflow.connections["Update contact state?"];

const names = new Set(workflow.nodes.map((node) => node.name));
for (const [sourceName, connection] of Object.entries(workflow.connections)) {
  if (!names.has(sourceName)) throw new Error(`Connection source is missing: ${sourceName}`);
  for (const branch of connection.main ?? []) {
    for (const targetNode of branch ?? []) {
      if (!names.has(targetNode.node)) {
        throw new Error(`Connection target is missing: ${sourceName} -> ${targetNode.node}`);
      }
    }
  }
}

await writeFile(target, `${JSON.stringify(workflow, null, 2)}\n`);
console.log(`Repaired workflow written to ${target}`);
