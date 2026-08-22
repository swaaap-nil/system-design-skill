---
title: Free-threaded language runtime
slug: free-threaded-python-runtime
category: infrastructure-and-platform
stack: [rust, python, wasm]
crux: A cycle collector must snapshot the whole heap across every interpreter in the process, with no GIL to serialise mutators and no pause long enough to notice
difficulty: staff
source: open-source
contributed_by: "@swaaap-nil"
added: 2026-08-22

# How this brief was produced. Self-reported.
effort: standard
files_read: 14
tool_calls: 21
---

**Shape.** The standard system-design brief assumes a request-serving backend: routes, a datastore,
a hot endpoint, a latency budget per request. RustPython has none of those. It is a managed language
runtime, which on paper is closer to a library — and a library usually has no system design problem
worth posing. This brief proceeds anyway, because unlike a typical library this repo *does* have a
runtime topology: threads, a shared heap, a global collector, a stop-the-world protocol, and an
isolation boundary. Three sections are reframed rather than dropped — §5's hot-path walkthrough
becomes the allocate-and-execute path, §6's data models become the object memory layout, and §4's
NFRs become throughput, pause time and isolation instead of RPS and durability.

Recon ran at the `standard` cap: 14 repository files read, 21 tool calls, scoped to `crates/`.

---

## 1. The Question

Design a **free-threaded Python runtime** — a CPython-compatible interpreter (the real-world
analogue is CPython 3.14's free-threaded build, PEP 703, plus PEP 734 sub-interpreters) that
executes Python bytecode on many OS threads simultaneously with no global interpreter lock, and that
can also be embedded in a host process or compiled to WASM. The constraint that makes it hard:
**there is no GIL to serialise access to the object graph, yet a cycle collector must still be able
to observe a consistent snapshot of every heap object — across every interpreter in the process —
without pausing threads long enough to be noticed.**

**Grounded in:** Rust workspace, 20 crates, ~150k lines in `crates/vm` alone; the framing is anchored
by `crates/common/src/atomic.rs:14` — the `threading` feature is what decides whether every reference
count in the process is atomic.

---

## 2. Core Requirements

1. **Users should be able to execute CPython-compatible Python source** — parse, compile to
   bytecode, and run it through an adaptive-specialising interpreter loop.
   `crates/vm/src/frame.rs:3636` (`execute_instruction`, a ~3,700-line dispatch match), with inline-cache
   guards at `crates/vm/src/frame.rs:5367`.
2. **Users should be able to run Python on multiple OS threads with real parallelism, with no GIL.**
   There is no GIL anywhere in the tree — the only concurrency primitive is a compile-time switch
   between atomic and non-atomic reference counts at `crates/common/src/atomic.rs:14`, backed by the
   packed refcount word at `crates/common/src/refcount.rs:3`.
3. **Users should be able to create isolated sub-interpreters inside one process.**
   `crates/vm/src/vm/interpreter.rs:496` (`create_subinterpreter`), with the PEP 734 capability flag
   still reporting false at `crates/vm/src/vm/runtime.rs:104`.
4. **Users should be able to embed the runtime in a host application or a browser.**
   `crates/vm/src/vm/interpreter.rs:402` (`Interpreter::builder`) for native hosts;
   `crates/wasm/src/vm_class.rs:190` for the `wasm-bindgen` surface.

---

## 3. Below the Line

- **The parser and code generator.** `crates/codegen/src/compile.rs` is the single highest-churn file
  in the repo (157 commits in 18 months) but it is a correctness problem, not a scaling one. Compile
  once, run forever.
- **Standard-library breadth.** 2,315 vendored Python files in `Lib/` plus 66 native modules in
  `crates/stdlib`. Enormous surface, zero architectural content.
- **The JIT.** `crates/jit`, 3,347 lines, and deliberately not in `default` features
  (`crates/vm/Cargo.toml`, `jit = ["rustpython-jit"]`). A separate interview.
- **C-API / ABI compatibility.** `crates/capi`, 43 files. Binary-compatibility work, orthogonal to
  the crux.
- **TLS backend selection.** Six mutually exclusive `ssl-*` features in `Cargo.toml`. Packaging, not
  design.
- **Unicode and WTF-8 correctness.** `crates/wtf8`, `crates/unicode`. Hard, well-scoped, and
  irrelevant to concurrency.

---

## 4. Non-Functional Requirements

**Assumed scale and its evidence trail.** The repo is tuned for one interpreter and modest thread
counts: the gen-0 collection threshold is **2000** (`crates/vm/src/gc_state.rs:1239`), and the only
performance harness in the tree runs a single thread head-to-head against CPython via pyo3
(`benches/execution.rs:22`). `[Assumed]` The interview assumes a 64-core host running **32 concurrent
Python threads**, each sustaining ~3M tracked-object allocations/sec — roughly a 30x jump in
concurrency over what the current tuning implies. That jump is the whole of section 7.

1. **System should scale throughput near-linearly with threads — >=20x aggregate on 32 threads of
   embarrassingly parallel Python.** Anything less and the absence of a GIL bought nothing;
   sub-linear scaling is the only way this requirement can fail, and it is the reason to remove a
   GIL at all.
2. **System should keep stop-the-world pauses bounded — p99 < 1 ms, max < 10 ms, total stopped time
   < 5% of wall clock.** Chosen because the embedding targets are a host event loop and a browser
   main thread (`crates/wasm/src/vm_class.rs:190`); a 100 ms pause is a dropped frame or a blown
   request budget, not a statistic.
3. **System should stay within 2x of CPython on single-thread throughput.** This is the project's own
   declared bar — `benches/execution.rs:22` exists specifically to measure it, so it is an
   observation about intent, not an assumption.
4. **System should isolate interpreters — one sub-interpreter's collection must not stop another's
   threads.** This is the contract of PEP 734, and `crates/vm/src/vm/runtime.rs:104` documents the
   flag as false until it holds.
5. **System should have zero use-after-free under concurrency.** Non-negotiable rather than numeric:
   refcounting + QSBR (`crates/vm/src/object/qsbr.rs:1`) + stop-the-world is the *entire* safety
   story, and commits `2ed082a51`, `c85b83f97` and `86d9407b3` show fuzzers actively finding holes in
   it.

**Consistency/availability analogue — pick a side per subsystem.** Reference counts are **strongly
consistent** (atomic RMW on every incref/decref, `crates/common/src/refcount.rs:3`) because a lost
decrement is a leak and a lost increment is a use-after-free. Everything advisory is deliberately
**eventually consistent**: the per-generation object counters are relaxed atomics and explicitly
documented as advisory (`crates/vm/src/gc_state.rs:305`), which is the right call — putting them on
the barrier path would cost more than the precision is worth.

**Back-of-envelope — only the numbers that decide something:**

```
Contended cache-line transfer between cores        ~100 ns   [numbers.md: main memory ref]
=> ceiling on any single global mutable structure  ~10M ops/sec, process-wide, core count irrelevant

Demand at target: 32 threads x 3M tracked allocs/s = 96M/sec
Supply through one global list head                = ~10M/sec
                                                     ---------
Shortfall                                            ~10x

Collection triggers: 96M allocs/s / gen0 threshold 2000 = 48,000 stop-the-world requests/sec
```

Storage math is skipped: nothing in this design is decided by heap size.

---

## 5. High-Level Architecture

### Core entities and API

| Entity | What it is | Cited |
| :-- | :-- | :-- |
| `PyObjectRef` / `PyInner<T>` | The universal one-word object handle; manual vtable to stay pointer-width | `crates/vm/src/object/core.rs:403`, `crates/vm/src/object/core.rs:1376` |
| `RefCount` | Strong + weak counts and three flags packed into one `usize` | `crates/common/src/refcount.rs:3` |
| `ExecutingFrame` | One activation record; owns the bytecode loop | `crates/vm/src/frame.rs:3083` |
| `GcState` | Three generational intrusive lists + advisory counters | `crates/vm/src/gc_state.rs:300` |
| `Interpreter` / `PyGlobalState` | One interpreter instance; parent of sub-interpreters | `crates/vm/src/vm/interpreter.rs:385` |
| `StopTheWorldState` | The pause protocol and its instrumentation | `crates/vm/src/vm/mod.rs:177` |

The embedding "endpoints" — the five calls that matter:

```
Interpreter::builder(Settings) -> InterpreterBuilder     interpreter.rs:402   configure, add modules
Interpreter::enter(|vm| ...)   -> R                      interpreter.rs:538   attach this thread, run
Interpreter::create_subinterpreter() -> Interpreter      interpreter.rs:496   PEP 734 isolation
vm.compile(src, Mode, name)    -> PyRef<PyCode>          benches/execution.rs:33
vmStore.init(id) / VirtualMachine.addToScope(k, v)       wasm/src/vm_class.rs:149, wasm/src/vm_class.rs:255
```

### Target design

Every box carries the requirement that forces it. A box with no tag would be deleted.

```
        Thread 1              Thread 2              Thread N
  +--------------+      +--------------+      +--------------+
  | Eval loop    |      | Eval loop    |      | Eval loop    |   [FR-1]
  | + inline     |      | + inline     |      | + inline     |   [NFR-3]
  |   caches     |      |   caches     |      |   caches     |
  +--+--------+--+      +--+--------+--+      +--+--------+--+
     |        |            |        |            |        |
     |   +----v-----+      |   +----v-----+      |   +----v-----+
     |   | safepoint|      |   | safepoint|      |   | safepoint|  [NFR-2]
     |   |  poll    |      |   |  poll    |      |   |  poll    |  [NFR-4]
     |   +----+-----+      |   +----+-----+      |   +----+-----+
     |        |            |        |            |        |
+----v----+   |       +----v----+   |       +----v----+   |
| gen0    |   |       | gen0    |   |       | gen0    |   |        * TARGET
| segment |   |       | segment |   |       | segment |   |        [NFR-1]
| (local, |   |       | (local, |   |       | (local, |   |        one per thread,
|  unlocked)  |       |  unlocked)  |       |  unlocked)  |        no shared lock
+----+----+   |       +----+----+   |       +----+----+   |
     |        |            |        |            |        |
     |   +----v------------v----------------------v---+   |
     |   |  Stop-the-world protocol                   |   |        [NFR-2]
     |   |  countdown + condvar, per interpreter      |   |        [NFR-4]
     |   |  vm/mod.rs:428                             |   |
     |   +--------------------+-----------------------+   |
     |                        |                           |
     +----------->+-----------v-----------+<--------------+
                  |  Cycle collector      |                        [FR-1]
                  |  splices thread       |                        [NFR-2]
                  |  segments only while  |
                  |  world is stopped     |
                  |  gen1 / gen2 shared   |
                  +-----------+-----------+
                              |
                  +-----------v-----------+
                  |  QSBR retire queue    |                        [NFR-5]
                  |  object/qsbr.rs:1     |  deferred free for
                  +-----------------------+  lock-free cache readers

  Per-object refcount (atomic under `threading`)   [FR-2][NFR-5]  common/src/refcount.rs:3
  Interpreter registry: one PyGlobalState each     [FR-3][NFR-4]  vm/runtime.rs:264
  Embedding surface: native builder + wasm-bindgen [FR-4]         interpreter.rs:402, wasm/src/vm_class.rs:190
```

**Hot path walkthrough — one Python loop iteration that builds a tuple:**

1. The eval loop reads the next opcode and stores `lasti` (`crates/vm/src/frame.rs:3090`).
2. It checks the eval breaker — once per instruction (`crates/vm/src/frame.rs:3168` ->
   `crates/vm/src/vm/mod.rs:2916`). This is the safepoint, and it is the *only* one.
3. Adaptive specialisation may rewrite the instruction to a fast variant guarded by `tp_version_tag`
   (`crates/vm/src/frame.rs:3668`, guard at `crates/vm/src/frame.rs:5367`).
4. The opcode allocates a tuple. `PyRef::new_ref` initialises the header
   (`crates/vm/src/object/core.rs:1288`).
5. Because tuples implement `Traverse`, the object must be GC-tracked
   (`crates/vm/src/object/core.rs:2575`) -> `track_new_object` (`crates/vm/src/gc_state.rs:1373`).
6. **Target:** the object is pushed onto this thread's own gen-0 segment. No shared lock. **This step
   is the whole design.**
7. If the thread's local allocation budget trips, it requests a collection: stop the world for *this
   interpreter only*, splice the thread segments, mark, sweep, restart.
8. Freed memory belonging to lock-free caches goes to the QSBR retire queue rather than the allocator
   (`crates/vm/src/object/qsbr.rs:1`).

### As-built

The repository is further along than that diagram suggests — most of the protocol exists, correctly,
and only the sharding is missing.

- Reference counts are already atomic-or-not by feature flag, with strong/weak/destructed/published/
  leaked packed into one word (`crates/common/src/refcount.rs:3`).
- QSBR is implemented and mirrors `_Py_qsbr` from CPython's free-threaded build, including the
  eval-breaker quiescent point (`crates/vm/src/object/qsbr.rs:1`).
- Stop-the-world is real, correct, and unusually well instrumented — ten separate counters including
  max and total wait (`crates/vm/src/vm/mod.rs:191`), with a documented deadlock analysis on the
  exclusion acquire (`crates/vm/src/vm/mod.rs:372`).
- Every object header already carries a `gc_owner` field "read to scope a collection to one
  interpreter," placed in existing padding so it costs nothing (`crates/vm/src/object/core.rs:412`).
- **But** the three generational lists are one process-wide array of `PyRwLock<LinkedList<...>>`
  (`crates/vm/src/gc_state.rs:302`), every tracked allocation takes the gen-0 *write* lock
  (`crates/vm/src/gc_state.rs:403`), and a collection stops the world on **every live interpreter**
  (`crates/vm/src/gc_state.rs:256`).

Be fair about this: commit `5c13fa1e2` — *"Per-interpreter runtime state and a process-wide GC
stop-the-world"* — shows the split is deliberate and in progress. Per-interpreter state landed first;
per-interpreter *heap* is the harder half and hasn't. That is exactly the right order to do it in.

| Concern | As-built | Target | Why it matters |
| :-- | :-- | :-- | :-- |
| GC tracking list | One process-wide `PyRwLock` list per generation, `crates/vm/src/gc_state.rs:302` | Per-thread gen-0 segments, shared gen1/gen2 | Caps aggregate allocation at ~10M/sec regardless of core count |
| Allocation barrier | Write lock on every tracked alloc, `crates/vm/src/gc_state.rs:403` | Lock-free local push | Turns NFR-1 from ~3x into ~20x |
| STW scope | Every live interpreter, `crates/vm/src/gc_state.rs:256` | One interpreter | NFR-4 / PEP 734 is unachievable until this changes |
| Collection trigger | Global count vs. fixed 2000, `crates/vm/src/gc_state.rs:1239` | Per-thread budget, scaled by live threads | 48,000 STW requests/sec at target load |
| Safepoints | Once per bytecode op only, `crates/vm/src/frame.rs:3168` | Also inside long-running native builtins | Pause time is bounded by the slowest builtin, not by bytecode |
| Object ownership | `gc_owner` field present but lists unsharded, `crates/vm/src/object/core.rs:412` | Owner drives which list and which STW | The header is already ready; the collector isn't |

---

## 6. Data Models

The "schema" here is the object header. Every allocation pays for it, so field placement is the
equivalent of an index decision.

```rust
// crates/vm/src/object/core.rs:403
#[repr(C)]
struct PyInner<T> {
    ref_count:     RefCount,             // 8B  packed, see below
    vtable:        &'static PyObjVTable, // 8B  manual vtable: keeps PyObjectRef one word wide
    gc_bits:       PyAtomic<u8>,         // 1B  ob_gc_bits equivalent
    gc_generation: PyAtomic<u8>,         // 1B  0-2 | GC_PERMANENT | GC_UNTRACKED
    gc_owner:      PyAtomic<GcOwner>,    //     which interpreter tracked it - free, sits in padding
    gc_refs:       PyAtomic<u32>,        // 4B  candidate-set count, or GC_REACHABLE
    gc_pointers:   Pointers<PyObject>,   // 16B intrusive prev/next
    typ:           PyAtomicRef<PyType>,  // 8B  __class__
    ...payload
}

// crates/common/src/refcount.rs:3  - one usize, 64-bit layout
// [1: DESTRUCTED][1: PUBLISHED][1: LEAKED][30: weak_count][31: strong_count]
//   PUBLISHED is sticky: set when an object enters a lock-free cache, which
//   routes its final free through QSBR instead of the allocator.
```

| Entity | Optimised for | Partition-key candidate | Field that goes hot |
| :-- | :-- | :-- | :-- |
| `PyInner<T>` header | Single-word handle, zero-indirection payload access after a typeid check (`crates/vm/src/object/core.rs:46`) | `gc_owner` — already present, unused for partitioning | `ref_count`: every incref/decref is an atomic RMW; shared immutable objects (`None`, small ints, interned strs) turn into one contended cache line per process |
| `GcState.generation_lists[0]` | O(1) intrusive insert/remove | **thread id** — this is the missing shard key | The list *head*: mutated by every tracked allocation (`crates/vm/src/gc_state.rs:403`) |
| `GcState.counts[]` | Cheap approximate counting | none needed | Already relaxed and documented advisory (`crates/vm/src/gc_state.rs:305`) — correct as-is |
| `PyType.tp_version_tag` | Inline-cache guard validation (`crates/vm/src/frame.rs:5367`) | per-type, already sharded | Read on every specialised attribute access; any class mutation invalidates |
| `Qsbr.wr_seq` / `rd_seq` | Global epoch advance on retirement (`crates/vm/src/object/qsbr.rs:53`) | none — must be global | `wr_seq`: one atomic increment per retirement, process-wide |

**Access-pattern table for the hot path:**

| Operation | Current structure | Verdict at 32 threads |
| :-- | :-- | :-- |
| Track a new tracked object | `generation_lists[0].write()` — process-wide exclusive | **Fails.** Serialises all 32 threads onto one cache line |
| Untrack on free | Same lock, O(1) removal by node pointer | **Fails, same lock.** Doubles the traffic through it |
| Incref/decref a shared immutable | Atomic RMW on one word | **Degrades.** Needs deferred or immortal refcounts; the `LEAKED` flag is the beginning of an answer |
| Read `counts[gen]` for the threshold | Relaxed atomic | **Fine.** Correctly advisory |
| Validate an inline cache | `tp_version_tag.load(Acquire)` | **Fine.** Read-mostly, naturally per-type |
| Reach a safepoint | One check per bytecode op | **Fine in Python code; fails inside native builtins** — see Bottleneck 2 |

**Missing for the target design:**

1. A per-thread gen-0 segment list, spliced into the shared generation only under an existing
   stop-the-world.
2. A per-thread allocation budget replacing the global count-vs-2000 trigger.
3. Immortal or deferred reference counts for the interned/singleton objects that every thread
   touches (`crates/vm/src/intern.rs` is where these live).

---

## 7. Deep Dive / Bottlenecks

Selected by blast radius x proximity x ubiquity. The standard catalogue of scaling bottlenecks is
written for request backends — N+1 queries, unbounded result sets, synchronous fan-out on the write
path — and none of those patterns exist in a language runtime, so the ranking method transfers but
the catalogue does not.

> **Bottleneck 1 — Every tracked allocation takes one process-wide write lock**
>
> **Where.** `crates/vm/src/gc_state.rs:403` — `self.generation_lists[0].write().push_front(obj)`,
> reached from `crates/vm/src/object/core.rs:2575` on every allocation of anything that implements
> `Traverse`, has an instance dict, or is a heap type. That is: every tuple, list, dict, set,
> generator, and user-defined class instance. `crates/vm/src/gc_state.rs:302` shows the structure
> being locked is a single process-wide array.
>
> **Why it breaks.** `push_front` mutates the shared list head, so a read-write lock buys nothing —
> every tracked allocation is a writer. The lock word and the head pointer live on one cache line; a
> contended transfer between cores costs ~100 ns, which puts a hard ceiling of **~10M tracked
> allocations/sec on the entire process, independent of core count**. At the target of 32 threads x
> 3M allocs/sec = **96M/sec demanded against ~10M/sec available — a 10x shortfall.** Concretely:
> aggregate throughput on allocation-heavy Python stops improving somewhere around **3 threads**, so a
> 64-core box delivers roughly 3x and NFR-1 (>=20x) misses by an order of magnitude.
>
> **Blast radius.** Total. This is not one slow operation, it is the allocation path, so it degrades
> every workload that creates objects — which is all of them. First observed in production as the
> thing that makes free-threaded RustPython *no faster than* GIL'd RustPython on a parallel workload,
> which is the worst possible way to discover it: the feature appears to work and delivers nothing.
>
> **Fix.** Shard gen 0 per thread. Give each `ThreadSlot` its own `LinkedList<GcLink, PyObject>` with
> no lock at all — only the owning thread ever pushes to it — and splice all thread segments into the
> shared generation at the start of a collection, when the world is already stopped and the splice is
> therefore free. Gen 1 and gen 2 stay shared and locked; they are only touched during collection,
> which is already serialised. This is the same move CPython made for its free-threaded build, where
> it went further and deleted the linked list outright in favour of walking per-thread mimalloc heaps.
> The header work is already done: `gc_owner` exists at `crates/vm/src/object/core.rs:412` and is
> documented as being there to "scope a collection to one interpreter."
>
> **Trade-off accepted.** `gc.get_count()` becomes an approximation until the next collection splices
> segments in — acceptable, because `crates/vm/src/gc_state.rs:305` already documents these counters
> as advisory, so the precision is not being spent. Collection must now walk N segments instead of one
> list, and thread teardown must splice its segment into the shared generation before the slot dies,
> which is a new lifetime obligation on an already delicate path.
>
> **How you'd verify.** A scaling benchmark the repo does not currently have — an allocation-heavy
> loop run on 1...64 threads, plotting aggregate objects/sec. Today it should flatten near 3 threads;
> after the fix it should track core count to ~32. Independently, `perf c2c` on the current build
> should name the `generation_lists[0]` cache line as the top HITM source, and that line should
> disappear from the profile afterwards.

> **Bottleneck 2 — Stop-the-world is requested constantly, spans every interpreter, and is bounded by the slowest native builtin**
>
> **Where.** Three interacting sites. `crates/vm/src/gc_state.rs:256` iterates
> `live_interpreter_states()` and stops the world on *each* one. `crates/vm/src/vm/mod.rs:428` is the
> stop protocol, whose wait loop polls with a 1 ms condvar timeout. `crates/vm/src/frame.rs:3168` is
> the only safepoint in the runtime — checked once per bytecode instruction, and nowhere else.
>
> **Why it breaks.** Two multipliers compound. **Frequency:** the gen-0 threshold is 2000
> (`crates/vm/src/gc_state.rs:1239`), so at the target allocation rate the runtime requests **96M /
> 2000 = 48,000 collections/sec**. Even at a generous 10 us per stop-the-world round trip, that is
> **480 ms of stopped time per second of wall clock** — the process is halted roughly half the time
> before a single object has been marked, against NFR-2's 5% budget. **Duration:** because the
> safepoint sits in the bytecode loop, a thread inside a long native operation — `list.sort` on
> primitives, an `sre_engine` match, a `zlib` decompress, a large `bytes` join — never reaches one. A
> one-second sort holds every other thread parked in the 1 ms poll loop at
> `crates/vm/src/vm/mod.rs:449` for that entire second. Max pause is therefore unbounded, not 10 ms.
>
> **Blast radius.** Process-wide and cross-interpreter, which is the part that matters:
> `crates/vm/src/gc_state.rs:256` means one sub-interpreter's collection stops the threads of every
> other sub-interpreter in the process. That directly falsifies the isolation promise of
> `create_subinterpreter` (`crates/vm/src/vm/interpreter.rs:496`), and it is very likely why
> `supports_isolated_interpreters` still reports false at `crates/vm/src/vm/runtime.rs:104`. In the
> WASM embedding (`crates/wasm/src/vm_class.rs:190`) the same pause is a frozen browser tab.
>
> **Fix.** Three changes, in dependency order. **(a)** Replace the global count-vs-2000 trigger with a
> per-thread allocation budget scaled by live thread count, so collection frequency stays roughly
> constant as threads are added rather than growing linearly with them. **(b)** Scope the stop to one
> interpreter by keying the generation lists on `gc_owner` (`crates/vm/src/object/core.rs:412`) and
> dropping the `live_interpreter_states()` loop at `crates/vm/src/gc_state.rs:256` — this is the
> change that lets the PEP 734 flag flip. **(c)** Add safepoint polls inside the long-running native
> builtins, calling the same `eval_breaker_tripped` path as `crates/vm/src/frame.rs:3168`, starting
> with sort, regex, and the compression and large-buffer paths.
>
> **Trade-off accepted.** (a) trades promptness for pause budget: collections happen less often, so
> peak RSS rises and cycle garbage lives longer. (b) is the expensive one — per-interpreter heaps mean
> an object may no longer be freely shared across interpreters, which constrains a design that
> currently allows it, and needs an explicit rule for genuinely shared immortals. (c) means those
> builtins can now raise `KeyboardInterrupt` partway through, changing observable exception semantics;
> each one has to be audited for re-entrancy before it gets a poll, and a half-completed sort must
> leave the list in a defined state.
>
> **How you'd verify.** The instrumentation already exists and is not being read — `stats_stop_calls`,
> `stats_total_wait_ns` and `stats_max_wait_ns` at `crates/vm/src/vm/mod.rs:191`. Export them as
> gauges and assert, under a 32-thread allocation benchmark: `total_wait_ns / wall_ns < 0.05` and
> `max_wait_ns < 10ms`. For (b) specifically, the test is two sub-interpreters where one runs a tight
> allocation loop and the other runs a latency-sensitive loop — the second one's p99 must not move
> when the first one collects.

**Follow-ups an interviewer would ask next:**

1. Shared immortal objects — `None`, small ints, interned strings — are touched by every thread and
   refcounted atomically. Do you make them immortal, use biased/deferred reference counting, or
   something else? What does each cost on the single-thread path that NFR-3 protects?
2. Per-interpreter heaps forbid sharing objects across interpreters. What is the migration story for
   code that currently shares them, and how do you detect a violation at runtime rather than in a
   fuzzer?
3. The inline-cache guard reads `tp_version_tag` on every specialised access
   (`crates/vm/src/frame.rs:5367`). What happens to the specialisation caches when a class is mutated
   from one thread while 31 others are executing guarded code against the old version — and what
   keeps QSBR's retire queue from growing without bound if no thread reaches a quiescent point?
