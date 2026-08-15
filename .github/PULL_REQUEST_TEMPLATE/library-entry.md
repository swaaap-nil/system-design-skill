## Library entry

**Slug:** `<slug>`
**Source:** anonymized / open-source / synthetic

### Eligibility

Confirm each. If you can't tick the first three, see the synthetic route in CONTRIBUTING.md.

- [ ] I have the right to publish this. It is not my employer's or a client's private architecture,
      or I have explicit permission.
- [ ] No secrets, hostnames, internal URLs, account IDs, customer data or employee names remain.
- [ ] A reader who knows this industry could **not** identify the original system or organisation.
- [ ] It does not involve health, payments, government or minors' data.
- [ ] **I read the generated file myself**, rather than trusting the automated redaction.

### Quality

- [ ] All seven sections present
- [ ] The crux is one specific hard constraint, not "it needs to scale"
- [ ] Both bottlenecks include actual numbers and a named fix
- [ ] `node scripts/build-index.mjs` run and the index committed
- [ ] `npm test` passes locally (structural verification + credential scan)
- [ ] Any `tokens` / `duration_min` / `model` values came from **my tool's own reporting**, not from
      the agent's estimate — or I deleted those lines

### What's interesting about it

<!-- One or two sentences: what does a reader learn here that they wouldn't get from a textbook? -->
