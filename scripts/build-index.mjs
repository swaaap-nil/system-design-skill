#!/usr/bin/env node
/**
 * Builds library/README.md from the frontmatter of every library entry,
 * and validates that frontmatter along the way.
 *
 *   node scripts/build-index.mjs           rewrite the index
 *   node scripts/build-index.mjs --check   fail if the index is stale (CI)
 */

import fs from 'node:fs';
import path from 'node:path';

const DIR = 'library';
const INDEX = path.join(DIR, 'README.md');
const CHECK = process.argv.includes('--check');

// A copy of the index ships inside the skill so an installed copy can point users
// at existing entries. The library itself lives only in this repo; the installer
// copies skills/ and nothing else.
const SKILL_INDEX = path.join('skills', 'system-design-interview', 'references', 'library-index.md');
const BLOB = 'https://github.com/swaaap-nil/system-design-skill/blob/main/library';

const CATEGORIES = [
  'feeds-and-timelines',
  'booking-and-inventory',
  'messaging-and-realtime',
  'search-and-discovery',
  'payments-and-ledgers',
  'pipelines-and-analytics',
  'storage-and-media',
  'scheduling-and-jobs',
  'marketplaces',
  'infrastructure-and-platform',
];
const DIFFICULTIES = ['senior', 'staff', 'principal'];
const SOURCES = ['anonymized', 'open-source', 'synthetic'];
const REQUIRED = ['title', 'slug', 'category', 'stack', 'crux', 'difficulty', 'source', 'added'];
const EFFORTS = ['scan', 'standard', 'thorough'];
const NUMERIC = ['files_read', 'tool_calls', 'tokens', 'duration_min'];

const START = '<!-- index:start -->';
const END = '<!-- index:end -->';

const errors = [];

function parseFrontmatter(text, file) {
  if (!text.startsWith('---\n')) {
    errors.push(`${file}: must start with YAML frontmatter`);
    return null;
  }
  const end = text.indexOf('\n---', 4);
  if (end === -1) {
    errors.push(`${file}: unterminated frontmatter`);
    return null;
  }

  const out = {};
  for (const line of text.slice(4, end).split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#') || /^\s/.test(line)) continue;
    const m = line.match(/^([a-z_]+):\s*(.*)$/);
    if (!m) { errors.push(`${file}: unparseable line: ${line.trim()}`); continue; }
    let v = m[2].trim();
    if (v.startsWith('[') && v.endsWith(']')) {
      v = v.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else {
      v = v.replace(/^["']|["']$/g, '').replace(/\s+#.*$/, '').trim();
    }
    out[m[1]] = v;
  }
  return out;
}

function validate(fm, file, filename) {
  for (const key of REQUIRED) {
    const v = fm[key];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) {
      errors.push(`${file}: missing required frontmatter field '${key}'`);
    }
  }
  if (fm.category && !CATEGORIES.includes(fm.category)) {
    errors.push(`${file}: category '${fm.category}' is not one of: ${CATEGORIES.join(', ')}`);
  }
  if (fm.difficulty && !DIFFICULTIES.includes(fm.difficulty)) {
    errors.push(`${file}: difficulty must be one of: ${DIFFICULTIES.join(', ')}`);
  }
  if (fm.source && !SOURCES.includes(fm.source)) {
    errors.push(`${file}: source must be one of: ${SOURCES.join(', ')}`);
  }
  if (fm.slug && fm.slug !== filename.replace(/\.md$/, '')) {
    errors.push(`${file}: slug '${fm.slug}' must match the filename`);
  }
  if (fm.added && !/^\d{4}-\d{2}-\d{2}$/.test(fm.added)) {
    errors.push(`${file}: added must be an ISO date (YYYY-MM-DD)`);
  }
  if (!Array.isArray(fm.stack)) {
    errors.push(`${file}: stack must be a list, e.g. [python, django, postgres]`);
  }

  // Production metadata — all optional, but validated when present so the
  // index never displays a number nobody actually measured.
  if (fm.effort && !EFFORTS.includes(fm.effort)) {
    errors.push(`${file}: effort must be one of: ${EFFORTS.join(', ')}`);
  }
  for (const key of NUMERIC) {
    const v = fm[key];
    if (v === undefined || v === '') continue;
    if (!/^\d+$/.test(String(v))) {
      errors.push(`${file}: ${key} must be a whole number, or omitted — got '${v}'`);
    } else if (Number(v) === 0) {
      errors.push(`${file}: ${key} is 0 — omit the field instead of reporting a placeholder`);
    }
  }
  if (fm.tokens && Number(fm.tokens) < 1000) {
    errors.push(`${file}: tokens looks like a unit error (${fm.tokens}) — report the raw count`);
  }
}

function madeWith(e) {
  const bits = [];
  if (e.model) bits.push(e.model);
  else if (e.agent) bits.push(e.agent);
  if (e.tokens) bits.push(`${Math.round(Number(e.tokens) / 1000)}k`);
  if (e.duration_min) bits.push(`${e.duration_min}min`);
  if (e.effort && !bits.length) bits.push(e.effort);
  return bits.length ? bits.join(' · ') : '—';
}

if (!fs.existsSync(DIR)) {
  console.error(`error  no ${DIR}/ directory — run from the repository root`);
  process.exit(1);
}

const entries = [];
for (const f of fs.readdirSync(DIR).sort()) {
  if (!f.endsWith('.md') || f === 'README.md' || f.startsWith('_')) continue;
  const file = path.join(DIR, f);
  const fm = parseFrontmatter(fs.readFileSync(file, 'utf8'), file);
  if (!fm) continue;
  validate(fm, file, f);
  entries.push({ ...fm, file: f });
}

const label = (c) => c.split('-').map((w) => (w === 'and' ? 'and' : w[0].toUpperCase() + w.slice(1))).join(' ');

let body = `${START}\n`;
body += `\n**${entries.length} problem${entries.length === 1 ? '' : 's'}** across `;
body += `${new Set(entries.map((e) => e.category)).size} categor`;
body += `${new Set(entries.map((e) => e.category)).size === 1 ? 'y' : 'ies'}.\n`;

for (const cat of CATEGORIES) {
  const group = entries.filter((e) => e.category === cat);
  if (!group.length) continue;
  body += `\n### ${label(cat)}\n\n`;
  body += `| Problem | The crux | Stack | Level | Made with |\n| :-- | :-- | :-- | :-- | :-- |\n`;
  for (const e of group.sort((a, b) => a.title.localeCompare(b.title))) {
    const stack = Array.isArray(e.stack) ? e.stack.join(', ') : e.stack;
    body += `| [${e.title}](${e.file}) | ${e.crux} | ${stack} | ${e.difficulty} | ${madeWith(e)} |\n`;
  }
}
body += `\n${END}`;

if (errors.length) {
  for (const e of errors) console.log(`  error  ${e}`);
  console.log(`\n${errors.length} error(s)\n`);
  process.exit(1);
}

const current = fs.existsSync(INDEX) ? fs.readFileSync(INDEX, 'utf8') : '';
const re = new RegExp(`${START}[\\s\\S]*?${END}`);

if (!re.test(current)) {
  console.error(`error  ${INDEX} is missing the ${START} / ${END} markers`);
  process.exit(1);
}

const next = current.replace(re, body);

// The skill-side copy: flat, one row per entry, with absolute URLs so an installed
// skill can link a user straight to an entry it has no local copy of.
let skillBody = `# Library index

Generated by \`scripts/build-index.mjs\` — do not edit by hand.

${entries.length} problem${entries.length === 1 ? '' : 's'} in the community library. Use this in
\`similar\` mode: match the user's repository against the **Crux** column, not the title. Two systems
in different domains with the same contention problem are the useful match; two booking systems with
different cruxes are not.

| Problem | Crux | Category | Stack | Level |
| :-- | :-- | :-- | :-- | :-- |
`;
for (const e of entries.sort((a, b) => a.title.localeCompare(b.title))) {
  const stack = Array.isArray(e.stack) ? e.stack.join(', ') : e.stack;
  skillBody += `| [${e.title}](${BLOB}/${e.file}) | ${e.crux} | ${e.category} | ${stack} | ${e.difficulty} |\n`;
}
skillBody += `
These live in the source repository, not in this installed skill. Link to them; do not claim to
have read one you have not fetched.
`;

const skillCurrent = fs.existsSync(SKILL_INDEX) ? fs.readFileSync(SKILL_INDEX, 'utf8') : '';

if (CHECK) {
  const stale = [];
  if (next !== current) stale.push(INDEX);
  if (skillBody !== skillCurrent) stale.push(SKILL_INDEX);
  if (stale.length) {
    console.error(`error  stale — run: node scripts/build-index.mjs`);
    for (const f of stale) console.error(`         ${f}`);
    process.exit(1);
  }
  console.log(`index up to date (${entries.length} entries)`);
} else {
  fs.writeFileSync(INDEX, next);
  fs.writeFileSync(SKILL_INDEX, skillBody);
  console.log(`wrote ${INDEX} and ${SKILL_INDEX} (${entries.length} entries)`);
}
