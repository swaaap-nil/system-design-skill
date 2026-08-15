# Repository shapes

Load in Phase 2, before framing. The default seven-section brief assumes a request-serving backend:
routes, a database, a hot endpoint. Many repositories are not that, and forcing the default onto
them produces a brief that reads plausibly and describes nothing real.

Identify the shape first. Then either use its reframing, or say the repository isn't a fit and stop.
**Refusing is a valid outcome.** A one-paragraph "this is a CLI tool with no service behind it, here
is what I could do instead" is worth more than a fabricated architecture.

---

## Quick identification

| Signal | Shape |
| :-- | :-- |
| Routes + ORM models + a datastore | **Request backend** — the default, no reframing |
| `dags/`, `dbt_project.yml`, Spark/Beam jobs, `airflow`, `dagster`, `prefect` | **Data pipeline** |
| Only `*.tf`, `*.bicep`, `helm/`, `pulumi` | **Infrastructure as code** |
| `*.ipynb`, `train.py`, `mlflow`, `wandb`, model checkpoints | **ML / research** |
| No server directory; only `src/components`, `pages/`, `App.tsx` | **Frontend only** |
| `Info.plist`, `AndroidManifest.xml`, `pubspec.yaml`, no backend | **Mobile client** |
| Exports a public API, has a `dist/` target, no entrypoint that listens | **Library / SDK** |
| `bin/`, `cmd/`, argparse/cobra/clap, no server | **CLI tool** |
| Only `functions/`, `handler.js`, `serverless.yml`, `template.yaml` | **Serverless** |
| Many `services/*/` or `apps/*/`, each with its own manifest | **Multi-service monorepo** |
| Only `.md`, `docusaurus`, `mkdocs`, Jekyll | **Docs / static** |

---

## Data pipeline

**Verdict:** proceed, with a different frame. These make excellent problems — the failure modes are
subtler than in request systems.

There is no hot endpoint and no user-facing latency budget, so §5's request walkthrough doesn't
apply. Replace it with a **DAG walkthrough**: sources → transforms → sinks, with the schedule, the
partitioning scheme, and where state lives between stages.

The crux is almost always one of:

- **Backfill.** Reprocessing a year of history without taking down the live path, and without
  double-counting.
- **Idempotency.** A retried task must not duplicate rows. Look for `INSERT` without a natural key
  or a merge/upsert.
- **Late-arriving data.** Events for a window that already closed. Watermarks, allowed lateness,
  and what happens to the already-published aggregate.
- **Schema evolution.** An upstream column changes type; how many downstream models break.
- **Ordering and exactly-once.** Whether the sink is idempotent enough to make at-least-once safe.

§4 becomes freshness and completeness SLAs rather than p99 latency: *"hourly partition available
within 20 minutes of the hour, 99.5% of the time; completeness verified against source counts."*
§6 stays useful — table grain, partition key, clustering, and retention.

## ML / research

**Verdict:** proceed if there is a serving path; otherwise reframe to training infrastructure.

A notebook-only repository has no system. Say so, and offer the reframing: *"design the system that
would put this model in production"* — which is a genuinely good Staff problem.

Crux candidates: the **training/serving skew** (features computed differently in each path),
**model versioning and rollback**, **feature freshness**, **inference latency versus batch
precompute**, and **the cost of a retrain loop**. §6 becomes the feature store and the model
registry rather than application tables.

## Infrastructure as code

**Verdict:** proceed, inverted.

The repository *is* the architecture — read it as the answer, then reconstruct the question. §5's
as-built writes itself from the resources; the target design is where you add value. §6 becomes
resource topology and data flow rather than schemas.

The crux is usually **blast radius** (what a single bad apply destroys), **state management and
locking**, **environment drift**, or **the absence of a rollback path**. Note that §7's bottlenecks
here are operational — a Terraform repo's failure modes are about change safety, not throughput.

## Frontend only

**Verdict:** reframe, with the user's agreement.

There is no system to analyse. Offer: *"design the backend this client implies"* — the API calls,
the state the client caches, the pagination it expects, and the real-time updates it subscribes to
are all evidence, and they're cited from real code. Say clearly that the backend is being inferred
from the client, not read.

If the client talks to a BaaS (Firebase, Supabase), the crux is often **the security-rule surface**
and **the queries the client is allowed to issue directly** — a genuinely interesting problem.

## Mobile client

**Verdict:** reframe like frontend-only, but the crux is better.

**Offline-first sync** is one of the best Staff problems available: conflict resolution, a local
queue of mutations, ordering after reconnect, and a merge strategy. If the repo has a local
database (Core Data, Room, SQLite, Realm) and any sync code, build the problem around that.

## Library / SDK

**Verdict:** usually refuse the system design frame; offer API design instead.

A library has no runtime topology. Two honest alternatives: design the *service* that would host
it, or run an API-design review — versioning, backward compatibility, error surface, extension
points. Say which you're doing.

An exception: SDKs with a network client are worth analysing for **retry, timeout, backoff and
idempotency behaviour**, since they're the client half of someone else's reliability story.

## CLI tool

**Verdict:** refuse unless it is a client for a service, or does distributed work.

A CLI that shells out locally has no system design problem. If it coordinates remote work, caches
credentials, or fans out across machines, that part is fair game — scope to it.

## Serverless

**Verdict:** proceed, with adjusted constraints.

The default frame mostly holds, but §5 changes: no long-lived process means **no in-process cache,
no connection pool, and no background thread**. Add cold starts to the §4 latency budget.

Distinctive bottlenecks worth checking before the general list: **connection exhaustion** (each
concurrent invocation opening its own database connection — this is the classic serverless
outage, and it needs a proxy or pooler), **per-invocation timeout versus the work being done**,
and **fan-out concurrency limits**.

## Multi-service monorepo

**Verdict:** proceed, but scope first — do not attempt the whole thing.

An unscoped brief across twelve services is shallow everywhere. Pick one service and say why, using
this order:

1. The service the user named in `$ARGUMENTS`.
2. The one with the most commits in the last year — where the pressure is.
3. The one other services depend on most — the shared failure domain.

Then state the scope in §1: *"Scoped to `services/payments`. The other eleven services are context,
not subject."*

The cross-service boundary is itself a strong deep-dive topic for §7: synchronous coupling between
services, the shared database anti-pattern, and cascading failure across the call graph.

## Docs, static sites, tutorials, empty repositories

**Verdict:** refuse, briefly.

Say what the repository is, say there is no system to design, and offer two alternatives: run
against a different directory, or generate a `synthetic` problem in a domain the user names. Do not
produce a brief. One paragraph is the correct length for this answer.
