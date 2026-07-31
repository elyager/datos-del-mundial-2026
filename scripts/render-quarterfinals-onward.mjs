#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inputPath = path.join(root, 'round-of-32-bracket.json');
const outputPath = process.argv[2] || path.join(root, 'quarterfinals-onward-2026-07-10.svg');
const data = JSON.parse(fs.readFileSync(inputPath, 'utf8'));

const W = 1672;
const H = 941;
const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const qfs = data.quarterfinals;
const semis = data.semifinals;
const final = data.finals.find((match) => match.matchNumber === 104);

const fmt = (match) => {
  if (match.status === 'final') {
    const pens = match.result.penalties ? ` • PENS ${match.result.penalties}` : '';
    return `M${match.matchNumber} • FINAL • ${match.result.score}${pens}`;
  }
  return `M${match.matchNumber} • ${match.date.slice(5).replace('-', '/')} • ${match.time} UTC`;
};

const card = ({ match, x, y, w, title, slot }) => {
  const h = 178;
  const team = (entry, yy, muted = false) => entry
    ? `<text class="team${muted ? ' muted' : ''}" x="${x + 20}" y="${yy}">${esc(entry.name)}</text><text class="owner" x="${x + w - 20}" y="${yy}" text-anchor="end">${esc(entry.player)}</text><line x1="${x + w - 20 - Math.max(35, entry.player.length * 9)}" y1="${yy + 8}" x2="${x + w - 20}" y2="${yy + 8}" stroke="${esc(entry.playerColor)}" stroke-width="4" stroke-linecap="round"/>`
    : `<text class="tbd" x="${x + 20}" y="${yy}">${slot || 'POR DEFINIR'}</text>`;
  return `<g>
    <rect class="card" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>
    <text class="meta" x="${x + 18}" y="${y + 27}">${esc(title || fmt(match))}</text>
    <line class="divider" x1="${x + 16}" y1="${y + 42}" x2="${x + w - 16}" y2="${y + 42}"/>
    ${team(match?.teams?.[0], y + 82)}
    <text class="vs" x="${x + w / 2}" y="${y + 109}" text-anchor="middle">VS</text>
    ${team(match?.teams?.[1], y + 145)}
  </g>`;
};

const connector = (x1, y1, x2, y2, bend) => `<path class="connector" d="M ${x1} ${y1} H ${bend} V ${y2} H ${x2}"/>`;
const qf = (number) => qfs.find((m) => m.matchNumber === number);
const semi = (number) => semis.find((m) => m.matchNumber === number);

const qfY = { 97: 215, 98: 505, 99: 215, 100: 505 };
const qfCenter = (n) => qfY[n] + 89;
const sfY = { 101: 360, 102: 360 };
const sfCenter = (n) => sfY[n] + 89;
const parts = [];

parts.push(card({ match: qf(97), x: 28, y: qfY[97], w: 330 }));
parts.push(card({ match: qf(98), x: 28, y: qfY[98], w: 330 }));
parts.push(card({ match: qf(99), x: 1314, y: qfY[99], w: 330 }));
parts.push(card({ match: qf(100), x: 1314, y: qfY[100], w: 330 }));

parts.push(card({ match: semi(101), x: 405, y: sfY[101], w: 260, title: 'M101 • SEMIFINAL • W97 vs W98' }));
parts.push(card({ match: semi(102), x: 1007, y: sfY[102], w: 260, title: 'M102 • SEMIFINAL • W99 vs W100' }));

parts.push(connector(358, qfCenter(97), 405, sfCenter(101), 382));
parts.push(connector(358, qfCenter(98), 405, sfCenter(101), 382));
parts.push(connector(1314, qfCenter(99), 1267, sfCenter(102), 1290));
parts.push(connector(1314, qfCenter(100), 1267, sfCenter(102), 1290));

parts.push(`<path class="connector" d="M 665 ${sfCenter(101)} H 700 V 470 H 720"/>`);
parts.push(`<path class="connector" d="M 1007 ${sfCenter(102)} H 972 V 470 H 952"/>`);
parts.push(card({ match: final, x: 720, y: 345, w: 232, title: 'M104 • FINAL • W101 vs W102' }));

const dateLabel = data.asOf.replace('T', ' ').replace('Z', ' UTC');
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="accent" x1="0" x2="1"><stop stop-color="#29d9ff"/><stop offset=".5" stop-color="#ffe000"/><stop offset="1" stop-color="#ff4fb3"/></linearGradient><filter id="shadow"><feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#000" flood-opacity=".55"/></filter></defs>
  <style>
    text { font-family: Arial, Helvetica, sans-serif; fill: #f4f7fb; }
    .title { font-size: 42px; font-weight: 900; letter-spacing: 2px; }
    .subtitle { font-size: 16px; fill: #24e7ef; font-weight: 800; letter-spacing: 1.5px; }
    .round { font-size: 19px; fill: #22e5ef; font-weight: 900; letter-spacing: 1px; }
    .card { fill: #07131d; stroke: #dce6ef; stroke-width: 2; filter: url(#shadow); }
    .meta { fill: #ffe000; font-size: 13px; font-weight: 900; letter-spacing: .5px; }
    .divider { stroke: #52606d; stroke-width: 1; }
    .team { font-size: 21px; font-weight: 900; fill: #ffe000; }
    .owner { font-size: 15px; font-weight: 800; }
    .vs { fill: #fff; font-size: 14px; font-weight: 900; }
    .tbd { fill: #8d99a8; font-size: 17px; font-weight: 800; }
    .connector { fill: none; stroke: #dce6ef; stroke-width: 3; stroke-linejoin: round; }
    .final .card { stroke: #ffe000; stroke-width: 3; }
    .footer { fill: #bbc6d2; font-size: 12px; letter-spacing: 1px; }
  </style>
  <rect width="${W}" height="${H}" fill="#020c16"/>
  <rect x="28" y="20" width="${W - 56}" height="6" rx="3" fill="url(#accent)"/>
  <text class="title" text-anchor="middle" x="${W / 2}" y="73">MUNDIAL 2026 — FASE FINAL</text>
  <text class="subtitle" text-anchor="middle" x="${W / 2}" y="103">CUARTOS DE FINAL EN ADELANTE • ACTUALIZADO ${esc(dateLabel)}</text>
  <text class="round" text-anchor="middle" x="193" y="151">CUARTOS DE FINAL</text>
  <text class="round" text-anchor="middle" x="535" y="151">SEMIFINAL</text>
  <text class="round" text-anchor="middle" x="836" y="280">FINAL</text>
  <text class="round" text-anchor="middle" x="1137" y="151">SEMIFINAL</text>
  <text class="round" text-anchor="middle" x="1479" y="151">CUARTOS DE FINAL</text>
  ${parts.join('\n  ')}
  <text class="footer" text-anchor="middle" x="${W / 2}" y="912">RUTAS: W97 + W98 → M101 • W99 + W100 → M102 • W101 + W102 → M104</text>
</svg>`;

fs.writeFileSync(outputPath, svg);
console.log(outputPath);
