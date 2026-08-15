#!/usr/bin/env node
/**
 * Verifies a generated brief.
 *
 * The skill's central claim is that every statement about the codebase carries a
 * resolvable `path:line` citation. This is what checks that claim instead of
 * trusting it.
 *
 *   node scripts/verify-brief.mjs docs/system-design/foo.md
 *   node scripts/verify-brief.mjs docs/system-design/foo.md --repo ~/project
 *   node scripts/verify-brief.mjs library/ --structure-only
 *
 * Two modes:
 *   full (default)     resolve every citation against the repo, plus structure
 *   --structure-only   structure only — for library entries, whose source repos
 *                      are private, redacted or invented and cannot be resolved
 */

import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const STRUCTURE_ONLY = argv.includes('--structure-only');
const QUIET = argv.includes('--quiet') || argv.includes('-q');
const repoIdx = argv.findIndex((a) => a === '--repo');
const REPO = repoIdx !== -1 ? argv[repoIdx + 1] : process.cwd();
// Guard the -1 case: without it, `repoIdx + 1` is 0 and the first target is dropped.
const repoArgIdx = repoIdx === -1 ? -1 : repoIdx + 1;
const targets = argv.filter((a, i) => !a.startsWith('-') && i !== repoArgIdx);

if (!targets.length) {
  console.error('usage: verify-brief.mjs <file.md|dir> [--repo <path>] [--structure-only]');
  process.exit(2);
}

/* ---------------------------------------------------------------- citations */

// Deliberately strict: must sit inside backticks and carry a file extension.
// Prose like "see section 5:2" and bare words must not match.
const CITATION = /`([A-Za-z0-9_@][\w./@-]*\.[A-Za-z0-9]{1,10}):(\d+)(?:[-–](\d+))?`/g;

const SECTIONS = [
  'The Question',
  'Core Requirements',
  'Below the Line',
  'Non-Functional Requirements',
  'High-Level Architecture',
  'Data Models',
  'Deep Dive / Bottlenecks',
];

function lineCount(file) {
  try {
    const t = fs.readFileSync(file, 'utf8');
    return t.length === 0 ? 0 : t.split('\n').length;
  } catch { return null; }
}

function splitSections(text) {
  const out = {};
  const re = /^##\s*(\d)\.\s*(.+?)\s*$/gm;
  const marks = [...text.matchAll(re)];
  marks.forEach((m, i) => {
    const start = m.index + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    out[Number(m[1])] = { title: m[2], body: text.slice(start, end) };
  });
  return out;
}

// A number that carries information — two or more digits, or a digit with a unit.
// "Bottleneck 1" must not count as failure math.
const HAS_NUMBER = /\b\d[\d,]*\d\b|\b\d+\s*(?:ms|s|m|h|%|×|x|k|K|M|B|GB|MB|KB|TB|QPS|RPS|TPS)\b/i;

function verify(file) {
  const text = fs.readFileSync(file, 'utf8');
  const problems = [];
  const notes = [];

  /* structure */

  const sections = splitSections(text);
  for (let i = 1; i <= 7; i++) {
    if (!sections[i]) problems.push(`missing section ${i} (${SECTIONS[i - 1]})`);
  }

  if (sections[2]) {
    const reqs = (sections[2].body.match(/^\s*\d+\.\s+\*\*/gm) || []).length;
    if (reqs < 3 || reqs > 4) {
      problems.push(`section 2 has ${reqs} requirements, expected 3-4`);
    }
  }

  if (sections[4] && !/\[Assumed\]/.test(sections[4].body)) {
    problems.push('section 4 has no [Assumed] tag — scale claims must be marked as assumptions');
  }

  if (sections[7]) {
    const blocks = sections[7].body.split(/\*\*Bottleneck\s+\d+/).slice(1);
    if (blocks.length < 2 || blocks.length > 3) {
      problems.push(`section 7 has ${blocks.length} bottleneck(s), expected 2 (3 in deep mode)`);
    }
    blocks.forEach((b, i) => {
      // Strip citations and requirement IDs first: `app/service.py:40` and
      // [NFR-12] both contain digits, and neither is failure math.
      const prose = b.replace(CITATION, ' ').replace(/\[(?:NFR|FR)-\d+\]/g, ' ');
      if (!HAS_NUMBER.test(prose)) {
        problems.push(`section 7 bottleneck ${i + 1} contains no failure math — a bottleneck without a number is an opinion`);
      }
      if (!/\*\*Fix\.\*\*/.test(b)) problems.push(`section 7 bottleneck ${i + 1} has no **Fix.**`);
      if (!/\*\*Trade-off accepted\.\*\*/.test(b)) {
        problems.push(`section 7 bottleneck ${i + 1} has no **Trade-off accepted.**`);
      }
    });
  }

  /* citations */

  const cites = [...text.matchAll(CITATION)].map((m) => ({
    raw: m[0].slice(1, -1),
    file: m[1],
    start: Number(m[2]),
    end: m[3] ? Number(m[3]) : null,
  }));

  if (!cites.length) {
    problems.push('no citations at all — every claim about the codebase must cite path:line');
  }

  let resolved = 0;
  if (!STRUCTURE_ONLY) {
    for (const c of cites) {
      const abs = path.resolve(REPO, c.file);
      const n = lineCount(abs);
      if (n === null) {
        problems.push(`${c.raw} — no such file under ${REPO}`);
      } else if (c.start > n) {
        problems.push(`${c.raw} — file has ${n} lines`);
      } else if (c.end && c.end > n) {
        problems.push(`${c.raw} — range end ${c.end} exceeds ${n} lines`);
      } else if (c.end && c.end < c.start) {
        problems.push(`${c.raw} — inverted range`);
      } else {
        resolved++;
      }
    }
  } else {
    notes.push(`${cites.length} citation(s) found, not resolved (--structure-only)`);
  }

  if (!STRUCTURE_ONLY && cites.length) {
    notes.push(`${resolved}/${cites.length} citations resolved`);
  }

  return { file, problems, notes };
}

/* -------------------------------------------------------------------- main */

const files = [];
for (const t of targets) {
  if (!fs.existsSync(t)) {
    console.error(`error  no such path: ${t}`);
    process.exit(2);
  }
  if (fs.statSync(t).isDirectory()) {
    for (const f of fs.readdirSync(t).sort()) {
      if (f.endsWith('.md') && f !== 'README.md' && !f.startsWith('_')) files.push(path.join(t, f));
    }
  } else files.push(t);
}

if (!files.length) {
  console.error('error  no markdown files to verify');
  process.exit(2);
}

console.log(`\nverifying ${files.length} brief(s)${STRUCTURE_ONLY ? ' (structure only)' : ` against ${REPO}`}\n`);

let failed = 0;
for (const f of files) {
  const r = verify(f);
  if (r.problems.length) {
    failed++;
    console.log(`  ✗ ${r.file}`);
    for (const p of r.problems) console.log(`      ${p}`);
  } else {
    console.log(`  ✓ ${r.file}`);
  }
  if (!QUIET) for (const n of r.notes) console.log(`      ${n}`);
}

console.log('');
if (failed) {
  console.log(`${failed} of ${files.length} brief(s) failed verification\n`);
  process.exit(1);
}
console.log(`all ${files.length} brief(s) verified\n`);
