# Saving and publishing a brief

Load in `save` and `contribute` mode.

---

## Frontmatter

Every saved brief begins with this block. It is what the library index is built from, so the field
names and the category vocabulary are fixed.

```yaml
---
title: Class booking platform
slug: class-booking-platform
category: booking-and-inventory
stack: [python, django, postgres, redis, celery]
crux: Hard capacity limit under a burst of concurrent writes to one row
difficulty: staff
source: anonymized          # anonymized | open-source | synthetic
contributed_by: "@handle"   # omit for local saves
added: 2026-08-16

# How this brief was produced. Self-reported — see "Production metadata" below.
effort: standard            # you fill: the tier from Phase 0
files_read: 18              # you fill: count them
tool_calls: 23              # you fill: count them
agent: "Claude Code"        # contributor fills
model: "claude-opus-5"      # contributor fills
tokens: 62000               # contributor fills, from their tool's own reporting
duration_min: 7             # contributor fills
---
```

| Field | Rule |
| :-- | :-- |
| `title` | The product category, not the repo name. "Class booking platform", not "fitpass-api". |
| `slug` | Lowercase, hyphenated, matches the filename. |
| `category` | One of the fixed set below. Do not invent new ones. |
| `stack` | Lowercase list — language first, then framework, datastores, queue. |
| `crux` | One line. The single hard constraint. This is what makes the entry searchable. |
| `difficulty` | `senior`, `staff` or `principal`. |
| `source` | `anonymized` for private code, `open-source` when the repo is public, `synthetic` when written from scratch. |
| `added` | ISO date. |

**Categories:** `feeds-and-timelines`, `booking-and-inventory`, `messaging-and-realtime`,
`search-and-discovery`, `payments-and-ledgers`, `pipelines-and-analytics`, `storage-and-media`,
`scheduling-and-jobs`, `marketplaces`, `infrastructure-and-platform`.

If nothing fits, use the closest and say so in the PR — a new category is a maintainer decision.

---

## Production metadata

Every field below is optional. Fill in what you can measure and leave out what you can't.

### What you fill in

| Field | How |
| :-- | :-- |
| `effort` | The tier the user chose in Phase 0 |
| `files_read` | Count the files you actually opened |
| `tool_calls` | Count the calls you actually made |

You performed these actions, so you can count them. Do so accurately — an inflated `files_read`
makes the entry look more thorough than it is.

### What you must NOT fill in

`tokens`, `duration_min`, `model`, `agent`.

**You cannot observe your own token usage, and you have no clock.** Any number you produce for
these is invented. A fabricated metric in a public comparison table is worse than a missing one,
because a reader has no way to tell them apart.

You may also be wrong about which model you are. Do not guess.

Write these four as placeholder comments and tell the user where to get the real values:

```
tokens:        # from your tool: Claude Code /cost, Codex /status, or your provider's dashboard
duration_min:  # wall-clock time for this run
agent:         # Claude Code, Cursor, Copilot, Codex, Gemini CLI…
model:         # the exact model id
```

Then say, in one line: *"I've left tokens, duration, agent and model blank — I can't measure those.
Fill them in from your tool before opening the PR, or delete the lines."*

**Deleting them is a perfectly good option.** An entry with no metrics is fine. An entry with made-up
metrics is not.

---

## Eligibility check — run before any `contribute`

Answer these four before writing a shared file. Report the answers to the user.

1. **Who owns this code?** If it is an employer's or a client's, the default answer is **no**. Most
   employment agreements cover architecture and internal designs, not just source. The user may
   have permission; they have to actually have it, not assume it.
2. **Is the repository public?** A public repo removes almost all of the risk — the architecture is
   already published. Set `source: open-source` and relax.
3. **Is the system live and identifiable?** A running product plus a list of its unpatched
   bottlenecks is an attack plan. Either the identity goes, or the exploitable specifics do.
4. **Does any of it involve regulated data?** Health, payments, government, minors — stop.
   Anonymisation is not sufficient for these, and the educational value is not worth it.

If the answer to (1) is "employer's code" and to (2) is "private", tell the user directly that the
safest contribution is a `synthetic` entry: keep the *shape* of the problem, rebuild it from
scratch against an invented product. That is still a genuinely valuable library entry, and it
carries none of the risk.

Never proceed by assuming permission. Ask.

---

## Redaction rules

Applied to `contribute` output only. Never to the local `save` copy.

### Remove entirely — no exceptions

- Company, product, team, service and internal project names
- Hostnames, internal URLs, IPs, bucket names, queue names, account IDs, region-specific ARNs
- Any credential, token, key or connection string, even a placeholder-looking one
- Customer names, user data, real IDs, sample rows
- Employee names, including from git history and code comments
- Anything from `.env`, CI secrets or infrastructure state

### Generalise

| Keep | Replace |
| :-- | :-- |
| The architecture and its reasoning | — |
| The bottleneck mechanism and the failure math | — |
| Schema *shape*: field names, types, relationships, indexes | Table names that carry the brand |
| Directory structure: `bookings/services.py:88` | Paths carrying internal service names |
| Stack and version-class (Django 4.x) | Exact pinned versions, which fingerprint a deploy |
| Scale as an order of magnitude | Real traffic, revenue or customer counts |

Real file paths are usually fine once the product is anonymous — they carry the structural lesson
and identify nothing on their own. Paths that embed an internal codename are not.

### Rewrite the identity

The product becomes its category. "FitPass Studios" becomes "a class-booking platform for fitness
studios". Then check the details individually: a unique feature, an unusual pricing model or a
distinctive integration can identify a company even after the name is gone. Generalise those too.

### The final check

Re-read the redacted brief and answer explicitly, in the output:

> Could a reader who knows this industry identify the original system or organisation?

If yes, or if you are unsure, the redaction is incomplete. Fix it. Unsure counts as yes.

---

## Opening the pull request

After writing the shared file, offer this:

```bash
node scripts/contribute.mjs docs/system-design/<slug>.shared.md
```

The script does the mechanical work — fork, copy to `library/<slug>.md`, regenerate both indexes,
run the check suite, branch, commit, push — then opens the **PR form** in the browser with the full
diff. It stops there. The user clicks submit.

It refuses to proceed if:

- the credential scan finds anything
- the structural check fails
- required frontmatter is missing, including `contributed_by`
- an entry with that slug already exists upstream

When `source` is `anonymized` it prints an extra warning naming what to look for in the diff:
internal service names in paths, a feature that fingerprints the company, version pins, real traffic
numbers, anything quoted from a comment.

Add `--dry-run` to check the gates without touching GitHub.

**Do not run `git push` or `gh pr create` yourself, and do not reconstruct these steps by hand.**
The script routes the final act through GitHub's own PR form so the human sees the diff before
anything is public. Assembling the steps manually skips that, which is the one thing this flow
exists to prevent.

If `gh` is not installed or not authenticated, say so and stop. The fallback is the manual route in
CONTRIBUTING.md, which the user drives.
