# Numbers to know

Load before writing section 4. Use these constants instead of guessing — a back-of-envelope with
made-up numbers is worse than no estimate.

**The rule that matters most:** only estimate when the number changes a decision. If the answer is
"one Postgres, comfortably" either way, skip the arithmetic and say so. Capacity theatre — computing
five years of storage in a system where storage was never the constraint — reads as junior.

---

## Traffic conversions

Memorise these three; everything else is derived.

| Conversion | Value |
| :-- | :-- |
| 1 million/day | ≈ **12 / sec** |
| 100 million/day | ≈ **1,200 / sec** |
| 1 billion/day | ≈ **12,000 / sec** |
| Seconds in a day | 86,400 (`≈ 10^5`) |
| Seconds in a month | 2.6M | 
| Seconds in a year | 31.5M (`≈ π × 10^7`) |

**Peak-to-average.** Use **2–3×** for a global consumer product, **5–10×** for a single-timezone or
event-driven one (ticket drops, flash sales, sports). State which you chose and why.

**DAU → RPS.** `DAU × actions-per-user-per-day ÷ 86,400 × peak-factor`.
Example: 10M DAU × 20 actions = 200M/day ≈ 2,300/sec average ≈ **7,000/sec peak** at 3×.

**Read:write ratio.** Social feeds and content sites: 100:1 to 1000:1. Messaging: closer to 1:1.
Transactional or internal tools: 10:1. This ratio decides whether you scale reads with replicas and
caches or scale writes with partitioning — it is usually the single most load-bearing assumption in
the brief, so state it explicitly.

---

## Latency

| Operation | Time | In context |
| :-- | :-- | :-- |
| L1 cache reference | 1 ns | |
| Branch mispredict | 3 ns | |
| Main memory reference | 100 ns | |
| Compress 1 KB (Snappy) | 2 µs | |
| Send 1 KB over 1 Gbps | 10 µs | |
| SSD random read | 100 µs | ~1,000× slower than RAM |
| Read 1 MB sequentially from memory | 250 µs | |
| Round trip within a datacenter | 500 µs | The unit of cost for a service hop |
| Read 1 MB sequentially from SSD | 1 ms | |
| Disk seek (spinning) | 10 ms | |
| Read 1 MB from network | 10 ms | |
| Read 1 MB from disk (spinning) | 20 ms | |
| **Same-region network RTT** | **1–2 ms** | |
| **Cross-country RTT (US)** | **50–70 ms** | Why you put a CDN in front |
| **Cross-Atlantic RTT** | **80–120 ms** | |
| **Global RTT (worst case)** | **150–250 ms** | |
| TLS handshake (new connection) | 2 RTT | Reuse connections |

Derived rules:
- **Memory is ~1000× faster than SSD; SSD is ~10× faster than a network hop to another region.**
- A cross-region synchronous write costs you 100 ms+ before any work happens. That single fact
  drives most multi-region designs.
- Every added service hop on a synchronous path costs ~1 ms plus that service's own p99. Five hops
  is a latency budget you have already spent.

## Latency budgets people actually expect

| Interaction | Budget |
| :-- | :-- |
| Feels instant | < 100 ms |
| Acceptable UI response | < 300 ms |
| Attention starts to break | > 1 s |
| Hard abandon | > 3 s |
| Typical API p99 target | 200–500 ms |
| Typical API p50 target | 20–80 ms |

Design to **p99**, not average. Averages hide the failure mode; the tail is what users report.

---

## Throughput per node

Rough single-node ceilings on commodity hardware. Use them to justify — or refuse — a distributed
design.

| System | Throughput |
| :-- | :-- |
| Application server (I/O-bound) | 1,000–5,000 RPS |
| **Postgres / MySQL — simple indexed reads** | **10,000–20,000 QPS** |
| Postgres / MySQL — writes | 1,000–10,000 TPS (depends on fsync, indexes, row width) |
| Postgres — max useful connections | ~a few hundred; use a pooler (PgBouncer) beyond that |
| **Redis** | **100,000+ ops/sec**, sub-ms p99 |
| Memcached | 100,000+ ops/sec |
| Kafka — per broker | ~1 GB/s aggregate; **~10 MB/s per partition** as a planning figure |
| Kafka — per cluster | Millions of messages/sec |
| Cassandra / DynamoDB — per node | ~10,000 writes/sec, linear with nodes |
| Elasticsearch — query | 100–1,000 QPS/node, highly query-dependent |
| S3 | 3,500 PUT/s and 5,500 GET/s **per prefix**; scale by spreading prefixes |
| Nginx / envoy proxy | 50,000+ RPS |
| WebSocket connections per node | ~50,000–100,000 (memory- and FD-bound) |

**The most useful number here is 10,000 QPS on one Postgres.** Most repos this skill runs against
are two orders of magnitude below it. Saying "a single primary handles this until roughly 10k
reads/sec, so I'm not sharding" is a stronger answer than a sharding scheme nobody needs.

---

## Storage

| Item | Size |
| :-- | :-- |
| UUID | 16 bytes binary, 36 chars as text |
| Timestamp | 8 bytes |
| int64 / bigint | 8 bytes |
| Typical relational row | 100 bytes – 1 KB |
| Tweet-length text record | ~300 bytes |
| Small JSON document | 1–10 KB |
| Thumbnail image | 10–50 KB |
| Web photo | 200 KB – 2 MB |
| Minute of 1080p video | ~50 MB |
| Minute of audio (128 kbps) | ~1 MB |

| Magnitude | Scale |
| :-- | :-- |
| 1 KB × 1M rows | 1 GB |
| 1 KB × 1B rows | 1 TB |
| 1 GB/day | 365 GB/year |
| 1 TB/day | 365 TB/year |

Practical thresholds:
- **A single Postgres table is comfortable to ~100M rows** with good indexes; beyond that,
  partitioning or archival becomes the conversation.
- **A single node handles a few TB** happily. Sharding for size alone before ~10 TB usually
  indicates a missing archival strategy rather than a scaling need.
- Indexes commonly add 20–50% on top of table size; budget for it.
- RAM matters more than disk: if the working set fits in the buffer pool, throughput is a different
  number entirely.

---

## Availability

| Nines | Downtime/year | Downtime/month |
| :-- | :-- | :-- |
| 99% | 3.65 days | 7.2 hours |
| 99.9% | 8.76 hours | 43 minutes |
| 99.99% | 52.6 minutes | 4.3 minutes |
| 99.999% | 5.3 minutes | 26 seconds |

- **Serial dependencies multiply.** Five services at 99.9% each yields 99.5% — 1.8 days/year. This
  is the argument for graceful degradation over adding more synchronous hops.
- 99.99% requires multi-AZ and automated failover. 99.999% requires multi-region active-active and
  is almost never worth the consistency cost — say so unless the problem is payments or telecom.
- Pick availability per subsystem, not per system. "Reads 99.99%, writes 99.9%, analytics
  best-effort" is a Staff-level answer.

---

## Cost anchors

Useful when the trade-off is money rather than latency. Order-of-magnitude, US regions, 2026.

| Resource | Rough cost |
| :-- | :-- |
| Object storage | ~$0.02 / GB / month |
| Block storage (SSD) | ~$0.10 / GB / month |
| Egress to internet | ~$0.05–0.09 / GB — usually the surprise line item |
| Intra-region transfer | ~$0.01 / GB |
| Managed cache memory | ~$15 / GB / month |
| Mid-size managed DB instance | $200–2,000 / month |

The pattern worth knowing: **egress and cross-AZ transfer dominate at scale**, which is why CDNs and
AZ-aware routing pay for themselves long before compute optimisation does.

---

## Writing an estimate that earns points

```
[Assumed] 10M DAU, 20 actions/day, 100:1 read:write, 3× peak.
  Writes: 10M × 20 / 86,400 ≈ 2,300/s avg → ~7,000/s peak
  Reads:  ~700,000/s peak
  → Reads need a cache + read replicas. Writes fit one primary with room to spare.
  → Therefore: the design problem is read fan-out, not write scaling.
```

Four lines, and it justifies the entire shape of section 5. That last arrow is the point of the
exercise — an estimate that does not end in a design decision should not have been computed.
