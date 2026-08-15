# Contributing

Two kinds of contribution, and the second is the interesting one.

1. **Improve the skill** — detection rules, stack coverage, installer fixes.
2. **Add a problem to the library** — run the skill on a codebase you know and contribute the
   result.

---

## Before anything else: can you share it?

The skill generates an architecture document with a list of that system's exploitable weaknesses
attached. That is exactly what makes a library entry valuable, and exactly why you cannot publish
one carelessly.

Answer these honestly:

| Question | If yes |
| :-- | :-- |
| Is this your employer's or a client's code? | **Default to no.** Most employment agreements cover architecture and internal design, not just source. You may have permission — you need to actually have it. |
| Is the repository public? | You're fine. Set `source: open-source`. The architecture is already published. |
| Is the system live and identifiable? | Either the identity goes, or the exploitable specifics do. Not neither. |
| Does it touch health, payments, government or minors' data? | **Stop.** Anonymisation isn't sufficient here and the educational value isn't worth it. |

### The synthetic route

If it's work code and the repo is private — which is most people — you can still contribute
something good. Take the *shape* of the problem and rebuild it against an invented product. Same
crux, same bottleneck mechanism, same failure math; different domain, invented schema, no real
paths.

Set `source: synthetic`. These entries are just as useful to a reader, and they carry none of the
risk. [`library/class-booking-platform.md`](library/class-booking-platform.md) is one.

**If you're unsure whether you can share something, the answer is the synthetic route.** No library
entry is worth an employment problem.

---

## Adding a problem

```bash
cd ~/your-project
npx github:swaaap-nil/system-design-skill      # if you haven't already
```

Then in your AI tool:

```
/system-design-interview contribute
```

This runs the eligibility check with you, produces a **redacted** brief, and writes it to
`docs/system-design/<slug>.shared.md`. It will not open a PR — that's deliberate.

Then:

1. **Read the file, properly.** The redaction is automated. You are the check on it, and you are
   the only person who knows what's actually identifying about your system. Look specifically for:
   internal service names in paths, a distinctive feature that fingerprints the company, version
   pins, real traffic numbers, anything from a comment.
2. Fork this repo, copy the file to `library/<slug>.md`.
3. Fill in the frontmatter — see [`library/_template.md`](library/_template.md) for the fields and
   the fixed category list.
4. Run `node scripts/build-index.mjs`. This regenerates two files: the human index at
   `library/README.md`, and `skills/.../references/library-index.md`, which ships inside the skill
   so an installed copy can point people at your entry. Commit both.
5. Open a PR. The template asks you to confirm the eligibility check; that confirmation is on you,
   not on the reviewer.

For a local copy that keeps your real paths and names, use `save` instead of `contribute`. That one
never leaves your repo, and you shouldn't redact it — the citations are what make it verifiable.

### Production metadata

Entries can record how they were made — effort tier, files read, tool calls, agent, model, tokens,
wall-clock time. All of it is optional and it all shows up in the library index.

**Every one of these is self-reported, and two of them the agent physically cannot measure.** An LLM
has no reliable introspection into its own token usage and no clock, so the skill is instructed to
fill in only `effort`, `files_read` and `tool_calls` — things it actually did and can count — and to
leave `tokens`, `duration_min`, `agent` and `model` blank for you.

Get the real numbers from your own tool (`/cost` in Claude Code, `/status` in Codex, your provider's
dashboard) and fill them in, **or delete the lines**. Deleting is a completely acceptable choice. An
entry with no metrics is fine; an entry with invented metrics is not, because a reader comparing two
rows has no way to tell which is which.

The validator rejects placeholder zeros and implausible values for exactly this reason.

> One caution on reading these numbers: do not treat low token counts as a quality signal. A cheap
> shallow brief is worse than an expensive good one, and optimising the library for small numbers
> would make it worse. The column is there for cost calibration, not for a leaderboard.

### What gets merged

- Seven sections, real structure, following the shape of existing entries
- A crux that is genuinely a crux — one hard constraint, not "it needs to scale"
- Bottlenecks with **numbers**. `references/bottlenecks.md` sets the bar: where, the failure math,
  blast radius, a named fix, the trade-off accepted, how you'd verify.
- Something a reader learns that isn't in a textbook — the surprising part of your system

### What doesn't

- Anything failing the eligibility check
- Raw skill output pasted in without you reading it
- Generic briefs that would read identically for any repo in that language
- "Add a cache" as a bottleneck fix
- Tutorial projects, to-do apps, or anything with no real load behind it

---

## Improving the skill

Highest leverage first:

**Detection rules** — [`references/bottlenecks.md`](skills/system-design-interview/references/bottlenecks.md).
If you hit a scaling anti-pattern the skill missed, add it in the existing format: detect → breaks
at → fix → trade-off → verify. Every field matters; a rule without a break point produces vague
output. This file is the most valuable part of the skill.

**Stack coverage** — [`references/recon.md`](skills/system-design-interview/references/recon.md).
One table row per stack. If the skill can't find routes or models in your language, that's a
one-line fix.

**Numbers** — [`references/numbers.md`](skills/system-design-interview/references/numbers.md).
Corrections welcome with a source. These get used in real arithmetic.

**Modes** — new modes need real behavioural instructions, not just a row in the table in
`SKILL.md`. A mode described in one line gets improvised rather than executed, and loosely-specified
modes degrade the ones that work. If you're adding one, add its reference material too.

### Rules

- `skills/system-design-interview/` is the single source of truth. Installed copies under
  `.agents/`, `.claude/` and friends are gitignored — edits there are silently discarded.
- `SKILL.md` stays under 500 lines. Detail goes in `references/`.
- `bin/install.mjs` and `install.sh` must agree on which directories they write.

### Before you push

```bash
npm test                                   # everything below, in one go
node scripts/build-index.mjs --check       # library index is current
npm run scan  library                      # no credentials in published content
npm run verify library/ -- --structure-only  # briefs meet the structural contract
./install.sh --all --dir "$(mktemp -d)"    # installer works
```

To check a brief against its own repo before redacting it — this resolves every citation, which CI
cannot do for library entries because their source repos are private or invented:

```bash
npm run verify docs/system-design/<slug>.md -- --repo .
```

CI runs all of these.

---

## Licence

Contributions are MIT, same as the project. By contributing a library entry you confirm you have
the right to publish it.
