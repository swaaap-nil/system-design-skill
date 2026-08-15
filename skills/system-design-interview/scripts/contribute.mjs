#!/usr/bin/env node
/**
 * Opens a pull request adding a brief to the community library.
 *
 * Automates the mechanical half of contributing — fork, copy, index, branch,
 * commit, push — and stops at the PR form so a human sees the full diff before
 * anything becomes public. The gate is deliberate: automated redaction is not
 * trustworthy on its own, and a published architecture document with a list of
 * exploitable weaknesses cannot be un-published.
 *
 *   node scripts/contribute.mjs docs/system-design/foo.shared.md
 *   node scripts/contribute.mjs foo.shared.md --dry-run
 *
 * Requires: git, and gh (https://cli.github.com) authenticated.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const UPSTREAM = process.env.SDI_UPSTREAM || 'swaaap-nil/system-design-skill';
const HERE = path.dirname(new URL(import.meta.url).pathname);

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run') || argv.includes('-n');
const file = argv.find((a) => !a.startsWith('-'));

const die = (msg, hint) => {
  console.error(`\nerror  ${msg}`);
  if (hint) console.error(`       ${hint}`);
  console.error('');
  process.exit(1);
};

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', ...opts }).trim();

const step = (n, msg) => console.log(`  ${n}. ${msg}`);

/* ------------------------------------------------------------- preconditions */

if (!file) die('usage: contribute.mjs <brief.md> [--dry-run]');
if (!fs.existsSync(file)) die(`no such file: ${file}`);

try { run('git', ['--version']); } catch { die('git is not installed'); }
try { run('gh', ['--version']); } catch {
  die('the GitHub CLI (gh) is not installed', 'install it from https://cli.github.com, then re-run');
}
try { run('gh', ['auth', 'status']); } catch {
  die('gh is not authenticated', 'run: gh auth login');
}

const text = fs.readFileSync(file, 'utf8');

/* --------------------------------------------------------------- frontmatter */

if (!text.startsWith('---\n')) die(`${file} has no YAML frontmatter`);
const fmEnd = text.indexOf('\n---', 4);
if (fmEnd === -1) die(`${file} has an unterminated frontmatter block`);

const fm = {};
for (const line of text.slice(4, fmEnd).split('\n')) {
  const m = line.match(/^([a-z_]+):\s*(.*)$/);
  if (m) fm[m[1]] = m[2].trim().replace(/^["']|["']$/g, '').replace(/\s+#.*$/, '');
}

for (const req of ['title', 'slug', 'category', 'crux', 'difficulty', 'source']) {
  if (!fm[req]) die(`${file} is missing required frontmatter field '${req}'`, 'see library/_template.md');
}
if (!fm.contributed_by) {
  die("frontmatter has no 'contributed_by'", 'add contributed_by: "@your-handle"');
}

const slug = fm.slug;
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) die(`slug '${slug}' must be lowercase and hyphenated`);

/* ----------------------------------------------------------------- the gates */

console.log(`\n  Contributing "${fm.title}" to ${UPSTREAM}\n`);

step(1, 'Scanning for credentials…');
try {
  run('node', [path.join(HERE, 'scan-secrets.mjs'), file]);
} catch (e) {
  console.error(e.stdout || '');
  die('credentials found in the brief — refusing to open a PR',
      'remove them, and rotate anything real: it is compromised the moment it lands in a file');
}

step(2, 'Verifying structure…');
try {
  run('node', [path.join(HERE, 'verify-brief.mjs'), file, '--structure-only', '--quiet']);
} catch (e) {
  console.error(e.stdout || '');
  die('the brief does not meet the structural contract — refusing to open a PR');
}

// A redacted brief that still names its origin is the failure this whole flow
// exists to prevent. We cannot detect that mechanically, so we make it loud.
if (fm.source !== 'synthetic' && fm.source !== 'open-source') {
  console.log('');
  console.log('  ⚠  source is "anonymized" — this brief came from code you have not published.');
  console.log('     The PR form will open with the full diff. Read it before you submit:');
  console.log('     internal service names in paths, a feature that fingerprints the company,');
  console.log('     version pins, real traffic numbers, anything quoted from a comment.');
}

if (DRY) {
  console.log(`\n  dry run — would open a PR adding library/${slug}.md to ${UPSTREAM}\n`);
  process.exit(0);
}

/* ------------------------------------------------------------------ the work */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdi-contribute-'));
const clone = path.join(tmp, 'system-design-skill');

try {
  step(3, 'Forking and cloning…');
  run('gh', ['repo', 'fork', UPSTREAM, '--clone', '--remote', '--default-branch-only'], { cwd: tmp });

  const branch = `add-${slug}`;
  step(4, `Creating branch ${branch}…`);
  run('git', ['checkout', '-b', branch], { cwd: clone });

  step(5, `Adding library/${slug}.md…`);
  const dest = path.join(clone, 'library', `${slug}.md`);
  if (fs.existsSync(dest)) {
    die(`library/${slug}.md already exists upstream`, 'pick a different slug, or update the existing entry by hand');
  }
  fs.writeFileSync(dest, text);

  step(6, 'Regenerating the index…');
  run('node', ['scripts/build-index.mjs'], { cwd: clone });

  step(7, 'Running the full check suite…');
  try {
    run('npm', ['test'], { cwd: clone });
  } catch (e) {
    console.error(e.stdout || e.message);
    die('the repository check suite failed with your entry added',
        `the working clone is at ${clone} if you want to inspect it`);
  }

  step(8, 'Committing and pushing to your fork…');
  run('git', ['add', '-A'], { cwd: clone });
  run('git', ['commit', '-m', `Add ${fm.title} to the library`], { cwd: clone });
  run('git', ['push', '-u', 'origin', branch], { cwd: clone });

  const body = `## ${fm.title}

**Crux:** ${fm.crux}
**Category:** ${fm.category} · **Level:** ${fm.difficulty} · **Source:** ${fm.source}

<!--
Confirm before submitting — see CONTRIBUTING.md:

- [ ] I have the right to publish this
- [ ] No secrets, hostnames, account IDs, customer data or employee names remain
- [ ] A reader who knows this industry could NOT identify the original system
- [ ] It does not involve health, payments, government or minors' data
- [ ] I read the generated file myself, rather than trusting the automated redaction

What's interesting about it?
-->
`;

  step(9, 'Opening the PR form in your browser…');
  run('gh', ['pr', 'create', '--repo', UPSTREAM, '--web',
             '--title', `Add ${fm.title} to the library`, '--body', body], { cwd: clone });

  console.log(`
  The PR is NOT submitted. Your browser has the form open with the full diff.

  Read the diff — that review is the point of this whole flow, and it is the one
  step that cannot be automated. Then click "Create pull request".

  Working clone: ${clone}
`);
} catch (err) {
  if (err.status !== undefined && err.stdout) console.error(err.stdout);
  die(err.message.split('\n')[0], `working clone left at ${clone} for inspection`);
}
