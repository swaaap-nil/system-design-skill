#!/usr/bin/env node
/**
 * Scans markdown for credentials that should never have been written.
 *
 * Defence in depth: the skill is instructed not to read secrets and not to write
 * them, but instructions are not guarantees. This is the mechanical check.
 *
 *   node scripts/scan-secrets.mjs                    scan library/
 *   node scripts/scan-secrets.mjs docs/system-design run before committing a save
 *   node scripts/scan-secrets.mjs path/to/file.md
 */

import fs from 'node:fs';
import path from 'node:path';

const targets = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const ROOTS = targets.length ? targets : ['library'];

// Each rule: a name, a pattern, and whether a match is certain or needs a human look.
const RULES = [
  { name: 'AWS access key id',        re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,                    hard: true },
  { name: 'Google API key',           re: /\bAIza[0-9A-Za-z_-]{35}\b/g,                        hard: true },
  { name: 'GitHub token',             re: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{36,}\b/g,     hard: true },
  { name: 'GitHub fine-grained PAT',  re: /\bgithub_pat_[0-9A-Za-z_]{50,}\b/g,                 hard: true },
  { name: 'OpenAI-style key',         re: /\bsk-[0-9A-Za-z_-]{20,}\b/g,                        hard: true },
  { name: 'Stripe secret key',        re: /\bsk_(?:live|test)_[0-9A-Za-z]{20,}\b/g,            hard: true },
  { name: 'Slack token',              re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,                 hard: true },
  { name: 'SendGrid key',             re: /\bSG\.[0-9A-Za-z_-]{20,}\.[0-9A-Za-z_-]{20,}\b/g,   hard: true },
  { name: 'Private key block',        re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g, hard: true },
  { name: 'JWT',                      re: /\beyJ[0-9A-Za-z_-]{10,}\.eyJ[0-9A-Za-z_-]{10,}\./g, hard: true },
  {
    name: 'Connection string with password',
    re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|rediss):\/\/[^\s:@/]+:[^\s@/]+@/g,
    hard: true,
  },
  { name: 'Private IP address',       re: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g, hard: false },
  { name: 'AWS account id',           re: /\b\d{12}\b/g,                                       hard: false },
  { name: 'Long high-entropy string', re: /\b[0-9A-Za-z+/]{40,}={0,2}\b/g,                      hard: false },
];

// Placeholders the skill is *supposed* to emit, plus documentation of the patterns themselves.
const ALLOW = [
  /your[-_]?(api)?[-_]?key/i, /example/i, /placeholder/i, /redacted/i, /xxx+/i,
  /<[^>]+>/, /\bfake\b/i, /\bdummy\b/i, /\bsample\b/i, /\bTODO\b/,
];

const findings = [];

function scanFile(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let inFence = false;

  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) inFence = !inFence;

    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(line);
      if (!m) continue;

      // The allow-list is checked against the matched token for hard rules, not
      // against the whole line. A line-level check would let a real key through
      // whenever the sentence around it happened to contain the word "example".
      const haystack = rule.hard ? m[0] : line;
      if (ALLOW.some((a) => a.test(haystack))) continue;

      // Soft rules fire constantly on prose and on hashes inside code fences.
      // Only report them outside fences, where a real leak would sit.
      if (!rule.hard && inFence) continue;

      findings.push({
        file,
        line: i + 1,
        rule: rule.name,
        hard: rule.hard,
        excerpt: m[0].slice(0, 12) + (m[0].length > 12 ? '…' : ''),
      });
    }
  });
}

function walk(target) {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (target.endsWith('.md')) scanFile(target);
    return;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    walk(path.join(target, entry.name));
  }
}

for (const root of ROOTS) walk(root);

const hard = findings.filter((f) => f.hard);
const soft = findings.filter((f) => !f.hard);

console.log(`\nscanning ${ROOTS.join(', ')} for credentials\n`);

for (const f of hard) {
  console.log(`  LEAK   ${f.file}:${f.line}  ${f.rule}  (${f.excerpt})`);
}
for (const f of soft) {
  console.log(`  check  ${f.file}:${f.line}  ${f.rule}  (${f.excerpt})`);
}

if (hard.length) {
  console.log(`\n${hard.length} credential(s) found. Remove them, then rotate the key — it is`);
  console.log(`compromised the moment it lands in a file, whether or not the file was pushed.\n`);
  process.exit(1);
}

if (soft.length) {
  console.log(`\n${soft.length} item(s) worth a human look. Not failing the build.\n`);
} else {
  console.log('  clean\n');
}
