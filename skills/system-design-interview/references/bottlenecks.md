# Bottleneck detection

Load before writing section 7. Work the detection column first — find which of these are actually
present in the repo — then rank and take the top two.

## Ranking

Score each candidate you find:

- **Blast radius** (1–3): does it degrade one endpoint, one service, or the whole system?
- **Proximity** (1–3): does it break at 2×, 10×, or 100× current load?
- **Ubiquity** (1–3): is it in one handler, a shared helper, or an architectural choice?

Take the two highest totals. Ties go to the one on the hot path. A bottleneck that only manifests
at 1000× is less interesting than one that manifests at 5×, even if it's more dramatic.

**Do not pick two bottlenecks with the same fix.** "Add a cache" twice is one insight, not two.
Diversify across layers: one data-layer, one architectural, is the usual strong pairing.

---

## 1. N+1 queries on a list endpoint

**Detect.** A loop over a collection containing a query or a lazy relation access. Absence of
`select_related` / `prefetch_related` / `.populate()` / `includes()` / `JOIN FETCH` near a serializer
that walks relations.

**Breaks at.** Page size × RPS. A 50-item page at 200 RPS is 10,000 queries/sec — past a single
Postgres primary's comfortable range before the traffic is impressive.

**Fix.** Eager-load in one query, or batch with a DataLoader keyed by parent ID. If the relation is
read-mostly and rarely changes, denormalise the two or three fields the list actually renders onto
the parent row.

**Trade-off.** Denormalisation means a write-path fan-out and a consistency window. Eager loading
means a wider result set over the wire.

**Verify.** Query count per request, asserted in a test. `pg_stat_statements` `calls` for the child
table should drop by the page-size factor.

---

## 2. Unbounded result sets

**Detect.** A query with no `LIMIT`, an endpoint with no pagination parameter, a `findAll()`, or an
export path that materialises a whole table.

**Breaks at.** Whenever one row-owner accumulates enough rows. This is the classic tail-latency
bomb: p50 stays flat and p99.9 goes to timeouts, so dashboards look healthy while the biggest
customers churn.

**Fix.** Keyset (cursor) pagination on an indexed, monotonic column — `WHERE (created_at, id) <
(?, ?) ORDER BY created_at DESC, id DESC LIMIT 50`. Not `OFFSET`, which degrades linearly.
Large exports move to an async job that streams to object storage and returns a signed URL.

**Trade-off.** Cursors give up random page access and total counts.

**Verify.** p99.9 latency on the endpoint, and a synthetic test with the largest real tenant's data.

---

## 3. Synchronous fan-out on the write path

**Detect.** The create/update handler sends email, posts a webhook, calls a payment provider,
resizes an image, or invokes an LLM before returning.

**Breaks at.** Immediately, on any third-party slowdown. Your p99 becomes their p99, and your
worker pool fills with threads blocked on someone else's network.

**Fix.** Commit the state change, enqueue the side effects, return. Queue with at-least-once
delivery plus an idempotency key on the consumer. Where the side effect must not be lost if the
enqueue fails, use a transactional outbox: write the job row in the same transaction as the state
change, and relay it out of band.

**Trade-off.** Eventual delivery, visible to users as "your receipt is on its way". Plus a new
component to run and monitor.

**Verify.** p99 of the write endpoint decoupled from third-party latency; queue depth and consumer
lag as the new alarms.

---

## 4. Missing index on a hot filter or sort column

**Detect.** Compare `WHERE` / `ORDER BY` columns in the hot path against the declared indexes from
recon step 4. Composite queries need composite indexes in the right column order (equality columns
first, then range/sort).

**Breaks at.** Table size, not traffic. A sequential scan is invisible at 10k rows and fatal at 10M.

**Fix.** The specific composite index, stated with its column order and why. Add partial indexes for
soft-delete or status-filtered queries: `CREATE INDEX … WHERE deleted_at IS NULL`.

**Trade-off.** Every index taxes writes and consumes memory. Index count is a write-throughput
budget, not free.

**Verify.** `EXPLAIN ANALYZE` shows an index scan; buffer reads per query drop by orders of
magnitude.

---

## 5. Full-text search via `LIKE '%term%'`

**Detect.** `LIKE '%`, `ILIKE '%`, `contains=`, `icontains`, or `regexp` on a user-supplied term.

**Breaks at.** Any table over ~100k rows. A leading wildcard cannot use a B-tree, so this is always
a full scan.

**Fix.** Stage it honestly. Postgres `tsvector` + GIN gets you a long way and adds no new
infrastructure — reach for it first. Move to Elasticsearch/OpenSearch only when you need relevance
tuning, faceting, typo tolerance, or multi-entity search, and then own the resulting dual-write
problem via change data capture rather than application-level dual writes.

**Trade-off.** A second datastore means a sync pipeline, a reindex story, and a new consistency
window. Say this out loud — reaching for Elasticsearch without acknowledging it is a classic
over-engineering tell.

**Verify.** Search p95 and the index-lag metric between the source of truth and the search index.

---

## 6. Session or connection state in process memory

**Detect.** A module-level dict/map holding per-user state, in-memory sessions, a local rate-limit
counter, a websocket connection registry, or an in-process cache treated as authoritative.

**Breaks at.** The second instance. This is not a scaling bottleneck so much as a hard ceiling: you
cannot horizontally scale past one process without changing it.

**Fix.** Externalise to Redis. For websockets specifically, a Redis pub/sub (or a dedicated
gateway) fan-out layer so any instance can deliver to a connection held by any other.

**Trade-off.** A network hop on every state access, and Redis becomes a availability dependency —
so decide now whether it degrades gracefully or fails closed.

**Verify.** Run two instances behind a load balancer with sticky sessions disabled; correctness
must hold.

---

## 7. Uploads and downloads through the application server

**Detect.** A multipart handler that buffers a file, or a download route that streams bytes from
object storage through the app process.

**Breaks at.** Concurrent uploads × file size against app memory and bandwidth. Ten 100 MB uploads
will exhaust a small instance while doing no useful CPU work.

**Fix.** Presigned URLs. The client `PUT`s directly to S3/GCS; the server only issues credentials
and records metadata on an upload-complete callback or an S3 event notification. Serve reads through
a CDN with signed URLs.

**Trade-off.** A more complex client flow and an orphaned-object cleanup job for uploads that never
complete.

**Verify.** App-server memory and egress flat under upload load; time-to-first-byte from the CDN.

---

## 8. Polling where a push is needed

**Detect.** A frontend `setInterval` hitting a status or messages endpoint, or a client-side
`refetchInterval`.

**Breaks at.** Connected clients ÷ poll interval, as a constant floor. 100k clients at 5s is 20k
RPS of mostly-empty responses — a load you pay for whether or not anything happened.

**Fix.** Server-Sent Events for one-way updates — they're plain HTTP, survive proxies, and
auto-reconnect. WebSockets only for genuinely bidirectional traffic, because they cost you a
stateful connection layer (see #6). Long-polling is the compromise when neither is available.

**Trade-off.** Persistent connections mean connection-count capacity planning, load-balancer
timeouts, and a reconnect/backfill story so clients don't miss events during a disconnect.

**Verify.** Requests-per-connected-client should approach zero at idle; measure connection count as
the new capacity metric.

---

## 9. Hot key / hot partition

**Detect.** A counter column on a popular row (`posts.like_count`), a shared row updated by many
writers, a sequential shard key (timestamp, auto-increment ID), or a celebrity-user fan-out.

**Breaks at.** Row-level lock contention — writers to one row serialise regardless of how many
database replicas exist. Sharding does not help; the traffic is on one key by definition.

**Fix.** For counters: increment in Redis and reconcile, or use sharded counters (N sub-rows summed
on read). For sequential shard keys: hash-prefix or use a key with natural entropy. For celebrity
fan-out: switch that account from fan-out-on-write to fan-out-on-read and merge at query time — the
hybrid model.

**Trade-off.** Approximate or slightly stale counts; a read-path merge that costs latency for the
few keys it applies to.

**Verify.** Lock-wait time on the hot table; p99 of the write to the hot key.

---

## 10. Non-idempotent mutations

**Detect.** A create, charge, or send endpoint with no idempotency key, no unique constraint on a
natural key, and a client that retries.

**Breaks at.** The first timeout. A retry after a request that actually succeeded produces a double
charge or a duplicate record. Load increases the rate of timeouts, so this scales *with* success.

**Fix.** Client-supplied `Idempotency-Key` header stored with a unique constraint and the cached
response; return the original response on replay. For internal consumers, at-least-once delivery
plus a dedupe table keyed on the message ID.

**Trade-off.** A key-store to size and expire, and a decision about the retention window.

**Verify.** Replay the same request 100× concurrently; exactly one effect.

---

## 11. Shared database across service boundaries

**Detect.** Multiple services, apps or workers importing the same models or connecting to the same
schema.

**Breaks at.** Team scale before machine scale — a migration in one service breaks another, and no
service can choose its own storage. Then at machine scale, since a single primary caps every
service at once.

**Fix.** Ownership per table with access through the owning service's API, or CDC-fed read models
for consumers that only read. Do not present microservices as the fix by default; at most repo
scales the correct answer is a modular monolith with enforced module boundaries.

**Trade-off.** Cross-service joins become application-level joins, and you inherit distributed
transaction problems — which you solve with sagas and compensating actions, not 2PC.

**Verify.** Schema-ownership lint in CI; a migration in one service that cannot break another.

---

## 12. Cache correctness — stampede, staleness, and the absent cache

**Detect.** Either no cache in front of a repeated expensive read, or a cache with no TTL strategy,
no negative caching, and no stampede protection.

**Breaks at.** On a cold start or a mass eviction, every request misses simultaneously and the full
load lands on the database at once — the thundering herd. A cache that is load-bearing without a
stampede guard converts a cache blip into a database outage.

**Fix.** Cache-aside with a jittered TTL, single-flight (lock or `SETNX`) so one request populates
while the rest wait, negative caching for misses, and stale-while-revalidate on the read path where
staleness is tolerable. Invalidate on write by key, and prefer short TTLs over clever invalidation
graphs.

**Trade-off.** A bounded staleness window you must be able to state in seconds, plus cache/DB
divergence as a new class of bug.

**Verify.** Hit rate, origin QPS during a deliberate flush, and p99 during a cold start.

---

## 13. Missing timeouts, retries and backpressure

**Detect.** An outbound HTTP or database call with no timeout; retries with no jitter or cap; an
unbounded queue or worker pool.

**Breaks at.** The first dependency slowdown. Threads pile up behind the slow call, the pool
exhausts, health checks fail, and the load balancer removes healthy instances — a slow dependency
becomes a total outage. Naive retries then amplify the load on the thing that is already failing.

**Fix.** A timeout on every network call, sized below the caller's own budget. Exponential backoff
with full jitter and a retry budget. A circuit breaker on the dependency. Bounded queues that shed
load and return 429 rather than accumulating unbounded latency.

**Trade-off.** Explicit failure under stress instead of implicit unbounded queuing — the right
trade, but it must be a deliberate product decision.

**Verify.** Fault injection: add 5s of latency to the dependency and confirm the system degrades to
partial failure rather than total.

---

## 14. Scheduled jobs that scan everything

**Detect.** A cron or periodic task iterating an entire table — nightly digests, expiry sweeps,
recomputations, reindexers.

**Breaks at.** Table growth. Runtime grows linearly until the job no longer finishes inside its
interval, at which point overlapping runs start competing for the same rows.

**Fix.** Process in keyset-paginated batches with a watermark; drive off an index on the field that
selects work (`WHERE next_run_at < now()`), not off a full scan. For expiry specifically, prefer a
TTL in the datastore or a time-bucketed partition drop over row-by-row deletion. Add a lock so runs
cannot overlap.

**Trade-off.** More moving parts, and a watermark that must survive failure.

**Verify.** Job duration as a tracked metric with an alert at a fraction of the interval; runtime
must be flat as the table grows, not linear.

---

## Things that are *not* bottlenecks

Naming a non-problem costs credibility. Do not raise these unless the repo genuinely justifies it:

- **"It's a monolith."** Monoliths scale fine to a very large size. The problem is the shared
  database (#11) or a specific hot path — say that instead.
- **"It uses SQL / Postgres."** A single well-tuned Postgres handles tens of thousands of
  reads/sec. Justify sharding with arithmetic or don't propose it.
- **"There's no Kubernetes."** Deployment topology is not architecture.
- **"No microservices."** Almost always the correct call for the repos this skill runs against.
- **"No caching layer."** Only a problem if there is a demonstrated repeated expensive read. Point
  at the query.
- **Language performance.** Almost never the bottleneck in an I/O-bound web system.
