# The Staff-level bar

Load in `interview` mode, or when the user asks how their own design would be graded.

---

## What is actually being measured

Four dimensions, weighted roughly as interviewers weight them:

| Dimension | Weight | The question behind it |
| :-- | :-- | :-- |
| Problem navigation | 15% | Did you scope before you built? Did you find the hard part? |
| High-level design | 25% | Does it satisfy the requirements with the least machinery? |
| Depth / deep dives | 35% | Can you go three levels down on the part that matters? |
| Trade-offs & failure | 25% | Do you know what you gave up and what breaks? |

Depth is the largest bucket, and it is where mid-level candidates lose. A broad, correct, shallow
design scores below a narrower design with one genuinely deep dive.

---

## The five things that separate Staff from Senior

Distilled from Hello Interview's *5 Keys to Staff-Level System Design Interviews*.

**1. Calibrate to your audience.** Do not explain what a load balancer is. Over-explaining costs
time, signals you learned the concept recently, and suggests you have not spent much time talking to
other Staff engineers. Mention a component only where it carries a decision.

**2. Find the crux.** Every problem has one part that is genuinely hard and a lot of parts that are
CRUD. Staff candidates identify the hard part early, say so out loud — *"the tricky bit is holding
a reservation across a multi-minute checkout; I'll come back to it"* — and spend their time there.
Dwelling on the user table is the clearest anti-signal there is.

**3. Cut complexity ruthlessly.** Having seen the operational cost of over-engineering, Staff
engineers reach for the boring solution and defend it. 10,000 rarely-changing rows needing location
lookup? Load them in memory and refresh periodically — not a geospatial cluster. YAGNI is a
seniority signal, not a shortcut.

**4. Show depth from real experience.** "When we ran this, the reconciliation job was the thing that
actually broke" beats a textbook recitation. Transferring a specific lesson to a new problem is
what the level is paid for.

**5. Have instincts, not option lists.** Weak: *"we could use Postgres, or DynamoDB, or Cassandra —
what do you prefer?"* Strong: *"Postgres. I need transactions across two tables and I'm nowhere near
its write ceiling. If we get to 50k writes/sec I'd revisit."* Decide, justify in one clause, name
the condition that would change your mind, move on.

---

## Time allocation (45-minute interview)

| Phase | Minutes | Failure mode |
| :-- | :-- | :-- |
| Requirements — functional then non-functional | 5 | Spending 15 minutes here. Three FRs is enough. |
| Core entities | 2 | Designing the full schema. Nouns only. |
| API / interface | 5 | Enumerating every endpoint. Three to five that matter. |
| High-level design | 10–15 | Adding components you never justify. |
| Deep dives | 10 | Running out of time — this is the highest-scoring section. |

**Capacity estimation is usually skippable.** Do it only where a number changes a decision. Doing it
by ritual burns the deep-dive budget you needed.

---

## Anti-signals, in rough order of how much damage they do

1. **The architecture diagram nobody asked for.** Kafka, a service mesh, five microservices and a
   CQRS layer for a system doing 50 requests/sec.
2. **No depth anywhere.** Every box gets one sentence. Breadth without depth reads as having read a
   summary rather than built a system.
3. **Buzzwords without mechanism.** Saying "eventually consistent" without stating the staleness
   window, or "we'll shard it" without naming the shard key.
4. **Ignoring failure.** Not one sentence on what happens when a component dies, a call times out,
   or a message is delivered twice.
5. **Option paralysis.** Listing alternatives and asking the interviewer to choose.
6. **Not driving.** Waiting to be asked about failure modes rather than raising them. At Staff, the
   candidate is expected to run the session.
7. **Premature sharding.** Distributing before establishing that one node is insufficient.
8. **Handwaving the crux.** Designing everything except the hard part.

---

## Positive signals

- Names the crux in the first five minutes and structures around it.
- States requirements *as numbers*, then designs to those numbers.
- Justifies every component with a requirement — and deletes one when asked to simplify.
- Volunteers a trade-off before being asked to defend a choice.
- Gives the staleness window in seconds, the shard key by name, the index by column order.
- Says "I don't need that here" about a technology they clearly know.
- Distinguishes what breaks at 10× from what breaks at 1000×.
- Ends a deep dive with how they would verify the fix in production.

---

## `interview` mode protocol

1. Emit sections 1–4 only. Stop.
2. Ask: *"Take five minutes. What's your high-level design, and where do you think it breaks
   first?"* Then wait — do not fill the silence with the answer.
3. When the user answers, critique against the table below. Be direct and specific; vague
   encouragement is not useful to someone preparing for a real interview.
4. Then reveal sections 5–7 as the reference answer, explicitly noting where the user's design was
   *better* than the reference. Frequently it will be — they know their codebase.

### Scoring

| Band | What it looks like |
| :-- | :-- |
| **Strong hire (Staff)** | Found the crux unprompted. Simplest design that satisfies the requirements. Two deep dives with numbers. Volunteered failure modes and trade-offs. Drove the conversation. |
| **Hire (Senior)** | Correct design, sound reasoning. Depth on prompting rather than unprompted. Some trade-offs named. Occasionally over-built. |
| **Mixed** | Design works but is over- or under-engineered. Depth is shallow. Trade-offs only when pushed. |
| **No hire** | Requirements skipped. Components unjustified. No failure discussion. Waited to be led. |

Give the band, the single strongest thing they did, and the **one** change that would move them up a
band. One change — a list of six is not actionable.
