# AGENTS.md

Instructions for AI coding agents working in this repository.

## What this repo is

A single [Agent Skill](https://agentskills.io) — `skills/system-design-interview/` — plus the
installers that place it into other repositories. There is no application code.

**`skills/system-design-interview/` is the single source of truth.** The installers copy it; they
never generate it. Installed copies under `.agents/`, `.claude/`, `.codex/` and friends are
gitignored, so never edit those — the change will be silently discarded on the next install.

## Working here

- Editing the skill's behaviour → `skills/system-design-interview/SKILL.md`. Keep it under 500
  lines; detail belongs in `references/`.
- Adding a scaling anti-pattern → `references/bottlenecks.md`, matching the existing
  detect / breaks-at / fix / trade-off / verify structure.
- Adding stack coverage → `references/recon.md`, one table row per stack.
- Changing install behaviour → `bin/install.mjs` (Node) **and** `install.sh` (POSIX sh). The two
  must stay in agreement about which directories they write.

## Before committing

```bash
node scripts/check-skill.mjs   # Agent Skills spec compliance
sh -n install.sh               # shell installer syntax
./install.sh --all --dir "$(mktemp -d)"
```

## Using the skill itself

To run the skill on this repository or any other, install it first:

```bash
./install.sh
```

Then invoke `/system-design-interview`. Note that this repo is a poor target for it — it has no
server, no data model and no hot path, and the skill is instructed to say so rather than invent one.
