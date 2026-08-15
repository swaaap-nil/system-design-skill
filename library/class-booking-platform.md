---
title: Class booking platform
slug: class-booking-platform
category: booking-and-inventory
stack: [python, django, postgres, redis, celery]
crux: Hard capacity limit under a burst of concurrent writes to a single row
difficulty: staff
source: synthetic
contributed_by: "@swaaap-nil"
added: 2026-08-16
agent: hand-authored
---

> Seed entry. Written from scratch against an invented product, so it carries no redaction risk —
> the `source: synthetic` route described in [CONTRIBUTING.md](../CONTRIBUTING.md). It also doubles
> as the skill's format reference. Hand-authored rather than generated, so it carries no token
> or duration metrics — see the honesty rule in CONTRIBUTING.md.

## 1. The Question

Design a class-booking platform for fitness studios (think ClassPass or Mindbody). Members browse
studio schedules and reserve a spot in a class; studios publish classes with a fixed capacity.
**The catch: popular classes open for booking at a fixed time and sell out in seconds, so the system
has to hold a hard capacity limit under a burst of concurrent bookings without ever overselling —
and without becoming unavailable when the burst arrives.**

**Grounded in:** Django 4.2 + DRF + Postgres + Celery/Redis; the booking transaction at
`bookings/services.py:88` is the anchor for this framing.

## 2. Core Requirements

1. **Members should be able to browse a studio's upcoming classes with live remaining capacity.**
   — `studios/views.py:34` (`ScheduleListView`, filtered by studio and date window)
2. **Members should be able to reserve a spot in a class, and the class must never oversell.**
   — `bookings/services.py:88` (`create_booking`, wrapped in `transaction.atomic`)
3. **Members should be able to cancel, returning the spot to inventory and promoting the waitlist.**
   — `bookings/services.py:141` (`cancel_booking`) and `bookings/tasks.py:22` (`promote_waitlist`)
4. **Studios should be able to publish and update a recurring class schedule.**
   — `studios/services.py:57` (`generate_occurrences`, expands an RRULE into rows)

## 3. Below the Line

- **Payments and credit packs** — `billing/` exists (`billing/stripe_client.py:19`) but the design
  problem is inventory contention, not money movement.
- **Auth and account management** — standard DRF token auth at `accounts/views.py:12`; no
  architectural consequence.
- **Studio admin UI and reporting** — low traffic, no scaling pressure.
- **Push notifications and email** — already asynchronous via Celery; interesting only as an
  example of correct offloading.
- **Reviews and ratings** — present in the schema, absent from the hot path.
- **Multi-region / data residency** — [Assumed] single-region product; would change the design
  substantially, so explicitly excluded.

## 4. Non-Functional Requirements

**Assumed scale.** The repo is provisioned for one region and a modest tenant count: page size 20
(`studios/views.py:41`), a single `DATABASES['default']` (`config/settings.py:96`), two Celery
queues (`config/celery.py:14`). [Assumed] the interview target is **2M members, 50k studios, 500k
bookings/day** — roughly a 100× jump from what the current provisioning implies. That jump is what
makes the booking burst interesting.

1. **System should never oversell a class — strong consistency on capacity, zero tolerance.** An
   oversold class is a refund, a support ticket and a studio relationship. This is the one place we
   choose C over A. [NFR-1]
2. **System should stay available for browsing when booking is degraded — reads 99.99%, writes
   99.9%.** Browse is 100× the traffic of booking and must not share a failure domain with it.
   [NFR-2]
3. **Booking confirmation p99 < 500 ms.** Beyond that, users double-tap, which multiplies the
   contention that is already the problem. [NFR-3]
4. **Peak booking throughput ~2,000 writes/sec against a single class.** [NFR-4]
5. **Bookings retained 24 months for dispute resolution; capacity counters may be approximate on
   the read path but never on the write path.** [NFR-5]

**Back of envelope — only where it changes the design:**

```
Browse:  2M members × 8 schedule views/day = 16M/day ≈ 185/s avg → ~550/s peak (3×)
Booking: 500k/day ≈ 6/s average — trivially small

BUT: a popular 10:00 class release puts ~5,000 members on one row in ~10 seconds
     → ~500 writes/sec contending on a single `class_occurrence` row
     → Row-level lock contention, not aggregate throughput, is the constraint.

Therefore: the design problem is single-key write contention, not scale.
No sharding. One primary is fine at 6 writes/sec average.
```

## 5. High-Level Architecture

**Core entities.** Member, Studio, ClassTemplate, ClassOccurrence *(the unit of inventory)*,
Booking, WaitlistEntry.

**API surface** — the five that matter, from `config/urls.py:22`:

| Endpoint | Purpose |
| :-- | :-- |
| `GET /studios/{id}/schedule?from=&to=&cursor=` | Browse occurrences with remaining capacity |
| `POST /occurrences/{id}/bookings` | Reserve a spot. Idempotent on `Idempotency-Key`. |
| `DELETE /bookings/{id}` | Cancel, release capacity, trigger promotion |
| `POST /occurrences/{id}/waitlist` | Join the waitlist |
| `POST /studios/{id}/templates` | Publish a schedule (low traffic) |

**Target design.**

```
                    ┌──────────┐
   browse ─────────▶│   CDN    │ [NFR-2] schedule pages, 30s TTL
                    └────┬─────┘
                         ▼
   ┌─────────┐     ┌──────────┐     ┌──────────────┐
   │ Clients │────▶│   ALB    │────▶│  API (N×)    │  stateless [NFR-2]
   └─────────┘     └──────────┘     └──┬────────┬──┘
                                       │        │
                    [NFR-1] ┌──────────▼──┐  ┌──▼──────────┐
                            │  Postgres   │  │   Redis     │ [NFR-3]
                            │  primary    │  │ capacity    │
                            │  (bookings) │  │ counters +  │
                            └──────┬──────┘  │ idempotency │
                                   │         └─────────────┘
                            ┌──────▼──────┐
                   [NFR-2]  │ read replica│ ◀── browse queries
                            └──────┬──────┘
                                   │ outbox relay
                            ┌──────▼──────┐     ┌──────────────┐
                            │   Queue     │────▶│ Celery       │
                            │ (outbox)    │     │ waitlist,    │
                            └─────────────┘     │ email, push  │
                                                └──────────────┘
```

**Hot path — `POST /occurrences/{id}/bookings`:**

1. Check `Idempotency-Key` in Redis. Replay → return the cached response. [NFR-3]
2. `SELECT … FOR UPDATE` on the `class_occurrence` row; compare `booked_count` to `capacity`.
3. Insert the `Booking` row and increment `booked_count` in the **same transaction**. [NFR-1]
4. Write an outbox row for the confirmation side effects in that same transaction.
5. Commit, cache the response under the idempotency key, return 201.
6. The relay drains the outbox to Celery: email, push, analytics — all off the hot path. [NFR-3]

Every component above traces to a requirement. There is no Kafka, no service split, and no shard
map, because nothing in section 4 asks for one.

**As-built.**

- Single Django deployment, single Postgres, no read replica (`config/settings.py:96`).
- Booking is already transactional with `select_for_update` (`bookings/services.py:88-104`) —
  correct, and the most important thing the repo gets right.
- `remaining_capacity` is computed with a `COUNT(*)` subquery per row in the schedule serializer
  (`studios/serializers.py:48`) — an N+1 against the busiest read path.
- Confirmation email is sent **inside** the booking transaction (`bookings/services.py:118`).
- Celery handles waitlist promotion (`bookings/tasks.py:22`) with no idempotency guard.

| Concern | As-built | Target | Why it matters |
| :-- | :-- | :-- | :-- |
| Capacity read | `COUNT(*)` per occurrence | Denormalised counter + Redis mirror | 20 extra queries per browse request |
| Email on booking | Inline, in-transaction | Outbox → Celery | Holds a row lock across an SMTP call |
| Read isolation | Browse and book share one primary | Replica for browse | Browse must survive booking bursts [NFR-2] |
| Idempotency | None | `Idempotency-Key` + Redis | Double-tap creates duplicate bookings |
| Waitlist promotion | At-least-once, no dedupe | Dedupe on `(occurrence, member)` | Duplicate promotion oversells [NFR-1] |

## 6. Data Models

```sql
-- studios/models.py:61
class_occurrence (
  id             bigint PK,
  template_id    bigint FK → class_template,
  studio_id      bigint FK → studio,
  starts_at      timestamptz NOT NULL,
  capacity       int         NOT NULL,
  booked_count   int         NOT NULL DEFAULT 0,   -- ← the hot field
  status         varchar(16)                        -- scheduled|cancelled
);
-- declared index: (studio_id, starts_at)          studios/models.py:79

-- bookings/models.py:24
booking (
  id             bigint PK,
  occurrence_id  bigint FK → class_occurrence,
  member_id      bigint FK → member,
  state          varchar(16),                       -- confirmed|cancelled|no_show
  created_at     timestamptz
);
-- declared index: (member_id, created_at)          bookings/models.py:44
-- NO unique constraint on (occurrence_id, member_id)  ← oversell + duplicate risk
```

| Entity | Optimised for | Shard key candidate | Hot field at scale |
| :-- | :-- | :-- | :-- |
| `class_occurrence` | Range scan by studio + time | `studio_id` | `booked_count` — single-row contention |
| `booking` | Lookup by member | `member_id` | `occurrence_id` on the burst path |
| `waitlist_entry` | FIFO per occurrence | `occurrence_id` | position ordering |

**Access patterns on the hot path:**

| Query | Current index | Verdict at target scale |
| :-- | :-- | :-- |
| Schedule for studio, 7-day window | `(studio_id, starts_at)` | ✅ correct, keep |
| `COUNT(*)` bookings per occurrence | none — scans `booking` by FK | ❌ N+1; denormalise |
| Booking by member, paginated | `(member_id, created_at)` | ✅ good for keyset pagination |
| Waitlist position for occurrence | none | ❌ needs `(occurrence_id, created_at)` |

**Missing for the target design:**
- `UNIQUE (occurrence_id, member_id) WHERE state = 'confirmed'` — makes double-booking impossible at
  the database level rather than by convention.
- `(occurrence_id, created_at)` on `waitlist_entry`.
- An `outbox` table: `(id, aggregate_id, payload, created_at, published_at)`.

## 7. Deep Dive / Bottlenecks

> **Bottleneck 1 — SMTP call inside the booking transaction**
>
> **Where.** `bookings/services.py:88-124`. The `transaction.atomic` block takes
> `select_for_update` on the occurrence row, inserts the booking, and then calls
> `send_confirmation_email()` at line 118 — before commit.
>
> **Why it breaks.** The row lock is held for the duration of an external SMTP call. At a normal
> 50 ms SMTP round trip, one occurrence row serialises at 20 bookings/sec. Against the projected
> ~500 concurrent bookings/sec on a class release, the queue depth on that single row grows to
> 25× the service rate — every booking after the first ~20 waits behind it. If the mail provider
> degrades to 2 s, throughput on that row collapses to 0.5/sec and the transaction pool exhausts.
>
> **Blast radius.** Postgres connections are consumed by transactions blocked on a lock, so the
> pool starves and *browse* traffic — 100× the volume — starts failing too, violating [NFR-2].
> First observed as a spike in `pg_stat_activity` `Lock:transactionid` waits and 500s on unrelated
> endpoints, which is what makes it hard to diagnose live.
>
> **Fix.** Transactional outbox. Inside the transaction, insert an `outbox` row instead of sending.
> A relay process (`SELECT … FOR UPDATE SKIP LOCKED` over unpublished rows, or Postgres logical
> decoding) publishes to Celery after commit. The lock is now held only for the two local writes —
> sub-millisecond — so the same row sustains thousands of bookings/sec.
>
> **Trade-off accepted.** Confirmation emails become eventually delivered, typically within a second. The
> outbox and relay are new components to monitor, and delivery is at-least-once, so the email task
> needs a dedupe key.
>
> **How you'd verify.** Lock-wait time on `class_occurrence` under a load test that opens 5,000
> concurrent bookings against one row; confirm p99 booking latency stays flat when SMTP latency is
> injected at 2 s.

> **Bottleneck 2 — `COUNT(*)` per occurrence on the browse path**
>
> **Where.** `studios/serializers.py:48`. `remaining_capacity` is a `SerializerMethodField` running
> `Booking.objects.filter(occurrence=obj, state='confirmed').count()` for every row rendered.
>
> **Why it breaks.** Page size is 20 (`studios/views.py:41`), so one browse request issues 1 + 20
> queries. At the projected 550 browse requests/sec peak that is **11,550 queries/sec** against a
> primary whose practical ceiling for simple indexed reads is ~15,000 QPS — and each `COUNT` scans
> the `booking` FK index for a popular class, so these are not cheap point reads. Browse alone
> consumes the entire database before booking traffic is counted.
>
> **Blast radius.** Saturates the same primary the booking path needs for [NFR-1], so a browse
> spike and a booking burst — which happen at the same moment, by definition — compound.
>
> **Fix.** Two layers. (a) Denormalise: keep `booked_count` authoritative on `class_occurrence`,
> incremented in the same transaction as the booking insert — it already exists in the schema at
> `studios/models.py:68` and is simply not being read. Browse becomes a single indexed range scan,
> 1 query per request instead of 21. (b) Mirror the counter into Redis and serve browse from there
> with a 5-second TTL, so display capacity costs no database work at all.
>
> **Trade-off accepted.** Displayed remaining capacity can lag by up to 5 seconds — users may attempt a
> booking for a class that just filled. That is acceptable because [NFR-1] is enforced at commit
> time by the `FOR UPDATE` check, so a stale read produces a clean "class full" response, never an
> oversell. **Approximate on the read path, exact on the write path** is the whole design here.
>
> **How you'd verify.** Queries-per-request asserted in a test (must be O(1) in page size);
> `pg_stat_statements` calls on the `booking` count query should drop to zero; browse p99 under a
> simultaneous booking burst.

**Follow-ups an interviewer would ask next:**

1. A member cancels while the waitlist promotion job is mid-flight — how do you avoid promoting two
   people into one spot?
2. The Redis counter and `booked_count` diverge after a Redis failover. How do you detect it, and
   what is the reconciliation strategy?
3. Studios want to overbook by 10% to account for no-shows. Where does that rule live, and what
   does it do to [NFR-1]?
