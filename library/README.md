# The library

Real system design problems, generated from real codebases by the people who work in them, then
redacted so they can be published.

Every entry follows the same seven-section structure the skill produces, so they are comparable —
and because each one started from working code, the bottlenecks are ones that actually bit someone
rather than ones that read well.

**To add yours:** run `/system-design-interview contribute` in your repo, read what it produced,
then follow [CONTRIBUTING.md](../CONTRIBUTING.md). If the code belongs to your employer, read the
eligibility section first — the synthetic route exists for exactly that case.

<!-- index:start -->

**2 problems** across 2 categories.

### Booking and Inventory

| Problem | The crux | Stack | Level | Made with |
| :-- | :-- | :-- | :-- | :-- |
| [Class booking platform](class-booking-platform.md) | Hard capacity limit under a burst of concurrent writes to a single row | python, django, postgres, redis, celery | staff | hand-authored |

### Infrastructure and Platform

| Problem | The crux | Stack | Level | Made with |
| :-- | :-- | :-- | :-- | :-- |
| [Free-threaded language runtime](free-threaded-python-runtime.md) | A cycle collector must snapshot the whole heap across every interpreter in the process, with no GIL to serialise mutators and no pause long enough to notice | rust, python, wasm | staff | standard |

<!-- index:end -->

---

*This index is generated from entry frontmatter. Run `node scripts/build-index.mjs` after adding an
entry — CI checks that it is current.*
