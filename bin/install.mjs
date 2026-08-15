#!/usr/bin/env node
/**
 * system-design-interview — installer
 *
 * Copies the Agent Skill into every skills directory the AI tools on this machine
 * know how to read. Zero dependencies, Node 16.7+.
 *
 *   npx github:swaaap-nil/system-design-skill
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SKILL = 'system-design-interview';
const REPO = 'https://github.com/swaaap-nil/system-design-skill';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.resolve(HERE, '..', 'skills', SKILL);

/**
 * The skill's SKILL.md is the single source of truth for its version.
 *
 * This used to be a hardcoded constant compared against the installed copy's
 * frontmatter. When the two drifted the installer failed silently: a stale
 * constant made every install report `current` and refuse to update, and users
 * had no reason to reach for --force. Reading both sides from the same field
 * makes disagreement impossible.
 */
function readVersion(skillMd) {
  try {
    const head = fs.readFileSync(skillMd, 'utf8').slice(0, 2048);
    return head.match(/^\s*version:\s*["']?([^"'\n]+)/m)?.[1]?.trim() ?? null;
  } catch { return null; }
}

const VERSION = readVersion(path.join(SOURCE, 'SKILL.md')) ?? 'unknown';

/* ------------------------------------------------------------------ targets */

// `project` / `home` are the directories that hold skill folders.
// `detect` is a path whose existence means the tool is in use here.
// `covered` marks tools that already read `.agents/skills`, so installing a second
// copy for them only causes the same skill to register twice. They stay reachable
// through --all and --tools, but are left out of automatic detection.
const TOOLS = {
  universal: {
    label: 'Universal (.agents)',
    note: 'Cursor, Copilot, VS Code, Gemini CLI, Amp, OpenCode, Factory, Kiro…',
    project: '.agents/skills',
    home: '.agents/skills',
    always: true,
  },
  claude: {
    label: 'Claude Code',
    project: '.claude/skills',
    home: '.claude/skills',
    detect: '.claude',
    always: true,
  },
  codex: {
    label: 'Codex / ChatGPT',
    project: '.codex/skills',
    home: '.codex/skills',
    detect: '.codex',
  },
  copilot: {
    label: 'GitHub Copilot',
    project: '.github/skills',
    home: '.copilot/skills',
    detect: '.github',
    covered: true,
  },
  cursor: {
    label: 'Cursor (native dir)',
    project: '.cursor/skills',
    home: '.cursor/skills',
    detect: '.cursor',
    covered: true,
  },
  gemini: {
    label: 'Gemini CLI',
    project: '.gemini/skills',
    home: '.gemini/skills',
    detect: '.gemini',
    covered: true,
  },
  opencode: {
    label: 'OpenCode',
    project: '.opencode/skill',
    home: '.config/opencode/skill',
    detect: '.opencode',
    covered: true,
  },
};

/* --------------------------------------------------------------------- args */

const argv = process.argv.slice(2);
const has = (...names) => names.some((n) => argv.includes(n));
const valueOf = (name, fallback = null) => {
  const i = argv.findIndex((a) => a === name || a.startsWith(`${name}=`));
  if (i === -1) return fallback;
  const inline = argv[i].includes('=') ? argv[i].split('=').slice(1).join('=') : null;
  return inline ?? argv[i + 1] ?? fallback;
};

const opts = {
  help: has('-h', '--help'),
  version: has('-v', '--version'),
  global: has('-g', '--global'),
  all: has('-a', '--all'),
  minimal: has('--minimal'),
  dryRun: has('-n', '--dry-run'),
  force: has('-f', '--force'),
  cursorRule: has('--cursor-rule'),
  noAgentsMd: has('--no-agents-md'),
  quiet: has('-q', '--quiet'),
  tools: valueOf('--tools'),
  dir: valueOf('--dir'),
};

/* --------------------------------------------------------------------- i/o */

const c = process.stdout.isTTY && !process.env.NO_COLOR
  ? { d: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m`,
      g: (s) => `\x1b[32m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`,
      r: (s) => `\x1b[31m${s}\x1b[0m`, c: (s) => `\x1b[36m${s}\x1b[0m` }
  : { d: (s) => s, b: (s) => s, g: (s) => s, y: (s) => s, r: (s) => s, c: (s) => s };

const say = (...a) => { if (!opts.quiet) console.log(...a); };
const die = (msg) => { console.error(`${c.r('error')}  ${msg}`); process.exit(1); };

function help() {
  console.log(`
${c.b('system-design-interview')} ${c.d('v' + VERSION)}
Turn any codebase into a Staff-level system design interview problem.

${c.b('USAGE')}
  npx github:swaaap-nil/system-design-skill [options]

${c.b('OPTIONS')}
  -g, --global        Install for all projects (home directory) instead of this repo
  -a, --all           Install into every known tool directory, not just detected ones
      --minimal       Only .agents/skills (the cross-tool standard path)
      --tools <list>  Comma-separated: ${Object.keys(TOOLS).join(', ')}
      --dir <path>    Install into this project directory (default: cwd)
      --cursor-rule   Also write .cursor/rules/${SKILL}.mdc for pre-skills Cursor
      --no-agents-md  Skip the AGENTS.md pointer block
  -f, --force         Overwrite an existing install without asking
  -n, --dry-run       Print what would happen, change nothing
  -q, --quiet         Only print errors
  -h, --help          Show this
  -v, --version       Print version

${c.b('EXAMPLES')}
  npx github:swaaap-nil/system-design-skill            ${c.d('# this repo, detected tools')}
  npx github:swaaap-nil/system-design-skill --global   ${c.d('# once, for every project')}
  npx github:swaaap-nil/system-design-skill --all      ${c.d('# every known tool dir')}

${c.d(REPO)}
`);
}

/* ------------------------------------------------------------------- helpers */

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

function selectTools(root) {
  if (opts.minimal) return ['universal'];
  if (opts.tools) {
    const picked = opts.tools.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = picked.filter((t) => !TOOLS[t]);
    if (bad.length) die(`unknown tool(s): ${bad.join(', ')}\n       known: ${Object.keys(TOOLS).join(', ')}`);
    return picked;
  }
  if (opts.all) return Object.keys(TOOLS);
  return Object.keys(TOOLS).filter((k) => {
    const t = TOOLS[k];
    if (t.always) return true;
    if (t.covered) return false;              // already served by .agents/skills
    return Boolean(t.detect) && exists(path.join(root, t.detect));
  });
}

function installTo(dest) {
  const target = path.join(dest, SKILL);
  const already = exists(target);

  if (already && !opts.force) {
    const installed = readVersion(path.join(target, 'SKILL.md'));
    // Only skip on a confident match. An unreadable or version-less installed
    // copy must be reinstalled, not assumed current.
    if (installed && installed === VERSION && VERSION !== 'unknown') {
      return { target, status: 'current' };
    }
  }
  if (opts.dryRun) return { target, status: already ? 'would update' : 'would install' };

  fs.mkdirSync(dest, { recursive: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(SOURCE, target, { recursive: true });
  return { target, status: already ? 'updated' : 'installed' };
}

const AGENTS_START = `<!-- ${SKILL}:start -->`;
const AGENTS_END = `<!-- ${SKILL}:end -->`;

function agentsBlock() {
  return `${AGENTS_START}
## Skill: system design interview

This repository ships an Agent Skill at \`.agents/skills/${SKILL}/SKILL.md\`.

Read that file and follow it whenever the user asks to generate a system design interview
question from this codebase, wants an architectural walkthrough in interview format, or asks
how this system would scale, what would break first, or where the bottlenecks are.

Invoke directly with \`/${SKILL}\` in tools that support slash commands.
${AGENTS_END}`;
}

function writeAgentsMd(root) {
  const file = path.join(root, 'AGENTS.md');
  const block = agentsBlock();
  let next;
  let status;

  if (exists(file)) {
    const current = fs.readFileSync(file, 'utf8');
    const re = new RegExp(`${AGENTS_START}[\\s\\S]*?${AGENTS_END}`);
    if (re.test(current)) {
      next = current.replace(re, block);
      status = next === current ? 'current' : 'updated';
    } else {
      next = `${current.replace(/\s*$/, '')}\n\n${block}\n`;
      status = 'appended to';
    }
  } else {
    next = `# AGENTS.md\n\nInstructions for AI coding agents working in this repository.\n\n${block}\n`;
    status = 'created';
  }

  if (!opts.dryRun && status !== 'current') fs.writeFileSync(file, next);
  return { file, status: opts.dryRun ? `would be ${status}` : status };
}

function writeCursorRule(root) {
  const dir = path.join(root, '.cursor', 'rules');
  const file = path.join(dir, `${SKILL}.mdc`);
  const body = `---
description: Turn this codebase into a Staff-level system design interview problem — the question, requirements, architecture, data models and scaling bottlenecks.
globs:
alwaysApply: false
---

# System design interview

The full playbook lives in \`.agents/skills/${SKILL}/SKILL.md\`, with supporting
references in that skill's \`references/\` directory.

When this rule is invoked, read \`.agents/skills/${SKILL}/SKILL.md\` and follow it
exactly — including its recon protocol, its citation rules, and its seven-section output
contract. Do not summarise it from this file; the skill is the source of truth.
`;
  if (!opts.dryRun) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, body);
  }
  return { file, status: opts.dryRun ? 'would write' : 'wrote' };
}

/* --------------------------------------------------------------------- main */

function main() {
  if (opts.help) return help();
  if (opts.version) return console.log(VERSION);

  if (!exists(path.join(SOURCE, 'SKILL.md'))) {
    die(`skill source not found at ${SOURCE}\n       this usually means the package was published without skills/`);
  }

  const root = opts.global ? os.homedir() : path.resolve(opts.dir ?? process.cwd());
  if (!exists(root)) die(`no such directory: ${root}`);

  const scope = opts.global ? 'global' : 'project';
  const selected = selectTools(root);

  say('');
  say(`  ${c.b('system-design-interview')} ${c.d('v' + VERSION)}`);
  say(`  ${c.d(`${scope} install → ${root}`)}`);
  if (opts.dryRun) say(`  ${c.y('dry run — nothing will be written')}`);
  say('');

  const results = [];
  for (const key of selected) {
    const t = TOOLS[key];
    const rel = opts.global ? t.home : t.project;
    const dest = path.join(root, rel);
    try {
      const r = installTo(dest);
      results.push({ key, label: t.label, note: t.note, rel, ...r });
    } catch (err) {
      results.push({ key, label: t.label, rel, status: `failed: ${err.message}` });
    }
  }

  for (const r of results) {
    const ok = !r.status.startsWith('failed');
    const mark = ok ? c.g('✓') : c.r('✗');
    say(`  ${mark} ${r.label.padEnd(24)} ${c.d(path.join(r.rel, SKILL))}  ${c.d(r.status)}`);
    if (r.note) say(`    ${c.d(r.note)}`);
  }

  if (!opts.global) {
    if (!opts.noAgentsMd) {
      const a = writeAgentsMd(root);
      say(`  ${c.g('✓')} ${'AGENTS.md pointer'.padEnd(24)} ${c.d('AGENTS.md')}  ${c.d(a.status)}`);
    }
    if (opts.cursorRule || opts.all) {
      const r = writeCursorRule(root);
      say(`  ${c.g('✓')} ${'Cursor rule (legacy)'.padEnd(24)} ${c.d(path.relative(root, r.file))}  ${c.d(r.status)}`);
    }
  }

  const failed = results.filter((r) => r.status.startsWith('failed'));

  say('');
  say(`  ${c.b('Next')}  open your AI tool in this repo and run:`);
  say('');
  say(`        ${c.c('/' + SKILL)}`);
  say('');
  say(`  ${c.d('or just ask: "turn this codebase into a system design interview question"')}`);
  say(`  ${c.d('modes: /' + SKILL + ' quick | interview | deep caching')}`);
  say('');

  if (failed.length) process.exit(1);
}

main();
