#!/usr/bin/env node
/**
 * Validates skills/ against the Agent Skills specification.
 * https://agentskills.io/specification
 *
 * Zero dependencies — the frontmatter subset used by skills is simple enough
 * to parse without pulling in a YAML library.
 */

import fs from 'node:fs';
import path from 'node:path';

const SKILLS_DIR = 'skills';
const SPEC_FIELDS = new Set([
  'name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools',
]);

const errors = [];
const warnings = [];

function frontmatter(text, file) {
  if (!text.startsWith('---\n')) {
    errors.push(`${file}: must start with YAML frontmatter (---)`);
    return null;
  }
  const end = text.indexOf('\n---', 4);
  if (end === -1) {
    errors.push(`${file}: unterminated frontmatter block`);
    return null;
  }

  const fields = {};
  let current = null;
  for (const line of text.slice(4, end).split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line)) {
      if (current) fields[current].nested = true;   // a nested map, e.g. metadata:
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) { errors.push(`${file}: unparseable frontmatter line: ${line}`); continue; }
    current = m[1];
    fields[current] = { value: m[2].trim().replace(/^["']|["']$/g, ''), nested: false };
  }
  return { fields, body: text.slice(end + 4) };
}

function checkSkill(dir) {
  const name = path.basename(dir);
  const file = path.join(dir, 'SKILL.md');

  if (!fs.existsSync(file)) return errors.push(`${dir}: no SKILL.md`);

  const text = fs.readFileSync(file, 'utf8');
  const parsed = frontmatter(text, file);
  if (!parsed) return;
  const { fields, body } = parsed;

  // Required fields
  for (const req of ['name', 'description']) {
    if (!fields[req]?.value) errors.push(`${file}: missing required field '${req}'`);
  }

  // name
  const n = fields.name?.value;
  if (n) {
    if (n.length > 64) errors.push(`${file}: name exceeds 64 characters`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n)) {
      errors.push(`${file}: name must be lowercase alphanumeric with single hyphens, not starting or ending with one`);
    }
    if (n !== name) errors.push(`${file}: name '${n}' must match the directory name '${name}'`);
  }

  // description
  const d = fields.description?.value;
  if (d && d.length > 1024) errors.push(`${file}: description is ${d.length} chars, max 1024`);
  if (d && d.length < 40) warnings.push(`${file}: description is short — agents trigger on this text`);

  // compatibility
  const compat = fields.compatibility?.value;
  if (compat && compat.length > 500) errors.push(`${file}: compatibility exceeds 500 characters`);

  // Portability: fields outside the spec break claude.ai upload and the Skills API
  for (const key of Object.keys(fields)) {
    if (!SPEC_FIELDS.has(key)) {
      warnings.push(`${file}: '${key}' is not in the Agent Skills spec — portable only in some clients`);
    }
  }

  // Body size — the spec recommends staying under 500 lines
  const lines = body.split('\n').length;
  if (lines > 500) errors.push(`${file}: body is ${lines} lines, spec recommends under 500 — move detail into references/`);
  else if (lines > 400) warnings.push(`${file}: body is ${lines} lines, approaching the 500-line guidance`);

  // Referenced files must exist
  for (const [, rel] of body.matchAll(/\]\((references\/[^)\s]+)\)/g)) {
    if (!fs.existsSync(path.join(dir, rel))) errors.push(`${file}: references missing file '${rel}'`);
  }

  // package.json and SKILL.md both carry a version. The installer reads only
  // SKILL.md, so a mismatch is no longer a functional bug — but it makes releases
  // incoherent, so keep them in step.
  if (name === 'system-design-interview' && fs.existsSync('package.json')) {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
    const skillVersion = fields.metadata?.nested
      ? text.match(/^\s+version:\s*["']?([^"'\n]+)/m)?.[1]?.trim()
      : null;
    if (skillVersion && pkg && skillVersion !== pkg) {
      errors.push(`${file}: metadata.version '${skillVersion}' does not match package.json '${pkg}'`);
    }
  }

  const refs = path.join(dir, 'references');
  const refCount = fs.existsSync(refs) ? fs.readdirSync(refs).length : 0;
  console.log(`  ${n ?? name}  ${lines} body lines, ${refCount} reference file(s)`);
}

if (!fs.existsSync(SKILLS_DIR)) {
  console.error(`error  no ${SKILLS_DIR}/ directory — run from the repository root`);
  process.exit(1);
}

console.log('\nvalidating skills against agentskills.io/specification\n');
for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
  if (entry.isDirectory()) checkSkill(path.join(SKILLS_DIR, entry.name));
}

console.log('');
for (const w of warnings) console.log(`  warn   ${w}`);
for (const e of errors) console.log(`  error  ${e}`);

if (errors.length) {
  console.log(`\n${errors.length} error(s)\n`);
  process.exit(1);
}
console.log(`\nvalid${warnings.length ? ` (${warnings.length} warning(s))` : ''}\n`);
