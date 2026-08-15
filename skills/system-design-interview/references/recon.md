# Recon patterns

Per-stack lookup tables for Phase 1. Find the stack first, then jump to its row — do not run every
pattern. Prefer the structured tools your client provides (Glob / Grep) over shelling out; the
commands below are written for a POSIX shell as a fallback.

---

## Never open these

Applies to every step below, and to any command you construct yourself. `save` mode writes
full-fidelity output into the user's repository, so a value you read can end up committed. The only
safe handling is not to read it.

| Never open | Read instead |
| :-- | :-- |
| `.env`, `.env.local`, `.env.production`, `.env.*` | `.env.example`, `.env.sample`, `.env.template` |
| `*.pem`, `*.key`, `*.p12`, `*.jks`, `*.keystore` | — |
| `id_rsa*`, `id_ed25519*`, `.ssh/`, `.netrc`, `.npmrc`, `.pypirc` | — |
| `credentials`, `credentials.json`, `*service-account*.json`, `.aws/`, `.gcloud/` | — |
| `terraform.tfstate`, `terraform.tfstate.backup`, `*.tfvars` | `*.tf` — the resource definitions, not the values |
| `secrets.yml`, `secrets.yaml`, `*.secret.*`, sealed-secret manifests | Kubernetes manifests other than `kind: Secret` |
| Anything in a directory named `secrets/`, `private/`, `vault/` | — |
| Database dumps: `*.sql.gz`, `*.dump`, `*.bak`, fixture files with real rows | Migration files and `schema.sql` |

When a glob or `git ls-files` result includes one of these, skip it silently — do not open it to
check what it is. The filename is enough.

**If you encounter a credential anyway** — hardcoded in source, pasted in a comment, committed by
mistake — that is a genuine finding and worth reporting. Report it as a location only:

> Credentials appear to be hardcoded at `config/settings.py:12`. Flagged, not reproduced.

Never quote the value, never paste the surrounding lines, never include it in a saved file. This
holds even if the user asks — a secret in a brief becomes a secret in a git commit.

---

## Step 1 — Inventory

```bash
git ls-files | head -400
```

If the repo is not a git checkout:

```bash
find . -type f \
  -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/venv/*' \
  -not -path '*/.venv/*' -not -path '*/vendor/*' -not -path '*/dist/*' \
  -not -path '*/build/*' -not -path '*/target/*' -not -path '*/__pycache__/*' \
  | head -400
```

Useful signal, cheap to get:

```bash
git ls-files | sed 's|/[^/]*$||' | sort | uniq -c | sort -rn | head -30   # densest directories
git log --oneline -15                                                      # what's being worked on
git ls-files | wc -l                                                       # rough size
```

The densest directory is usually where the domain logic lives. The commit log tells you which part
of the system is under active pressure — that is often the crux.

---

## Step 2 — Stack detection

| Manifest | Stack | What to read in it |
| :-- | :-- | :-- |
| `package.json` | Node / TypeScript | `dependencies` — the framework, ORM, queue and cache libs |
| `pyproject.toml`, `requirements.txt`, `Pipfile` | Python | `django`, `fastapi`, `flask`, `sqlalchemy`, `celery` |
| `go.mod` | Go | `gin`, `echo`, `chi`, `gorm`, `sqlc`, `grpc` |
| `pom.xml`, `build.gradle(.kts)` | Java / Kotlin | `spring-boot-starter-*`, `hibernate`, `kafka-clients` |
| `Gemfile` | Ruby | `rails`, `sidekiq`, `puma` |
| `composer.json` | PHP | `laravel/framework`, `symfony/*`, `doctrine` |
| `Cargo.toml` | Rust | `axum`, `actix-web`, `sqlx`, `diesel`, `tokio` |
| `*.csproj`, `*.sln` | .NET | `Microsoft.AspNetCore.*`, `EntityFrameworkCore` |
| `pubspec.yaml` | Dart / Flutter | client-only — look for a separate backend |
| `mix.exs` | Elixir | `phoenix`, `ecto`, `oban`, `broadway`, `absinthe` |
| `build.sbt` | Scala | `play`, `akka-http`, `http4s`, `slick`, `doobie` |
| `deno.json`, `deno.jsonc` | Deno | imports map — `oak`, `hono`, `fresh` |
| `bun.lockb` + `package.json` | Bun | `elysia`, `hono`, or standard Node frameworks |
| `project.clj`, `deps.edn` | Clojure | `ring`, `compojure`, `pedestal`, `next.jdbc` |
| `next.config.*`, `nuxt.config.*` | Full-stack JS | check `app/api/` or `pages/api/` for the server half |

**Read the dependency list carefully.** `bullmq` means there is a queue. `ioredis` means there is a
cache or a lock. `@aws-sdk/client-s3` means blobs live outside the database. `socket.io` means
stateful connections, which means horizontal scaling is already a problem. The manifest is the
fastest architectural summary in the repo.

---

## Step 3 — Entrypoints

| Stack | Where to look | Grep |
| :-- | :-- | :-- |
| Express / Fastify / Koa | `routes/`, `src/api/`, `app.js` | `app\.(get\|post\|put\|patch\|delete)\|router\.(get\|post)` |
| NestJS | `*.controller.ts` | `@(Get\|Post\|Put\|Patch\|Delete\|MessagePattern)\(` |
| Next.js | `app/api/**/route.ts`, `pages/api/` | `export (async )?function (GET\|POST\|PUT\|DELETE)` |
| FastAPI | `main.py`, `routers/`, `api/` | `@(app\|router)\.(get\|post\|put\|patch\|delete)` |
| Django | `urls.py`, `views.py` | `path\(\|re_path\(\|class .*(View\|ViewSet)` |
| Flask | `app.py`, `views/`, `blueprints/` | `@(app\|bp)\.route` |
| Rails | `config/routes.rb`, `app/controllers/` | `resources :\|get '\|post '` |
| Spring | `*Controller.java` | `@(RestController\|GetMapping\|PostMapping\|RequestMapping)` |
| Go | `main.go`, `router.go`, `handlers/` | `HandleFunc\|r\.(GET\|POST)\|mux\.` |
| gRPC | `*.proto` | `^\s*rpc ` |
| GraphQL | `*.graphql`, `schema.ts`, `resolvers/` | `type (Query\|Mutation\|Subscription)` |
| Phoenix | `lib/*_web/router.ex` | `get "\|post "\|live "\|scope "\|resources "` |
| Laravel | `routes/web.php`, `routes/api.php` | `Route::(get\|post\|put\|delete\|resource)` |
| Play / http4s | `conf/routes`, `*Routes.scala` | `^(GET\|POST\|PUT\|DELETE)\s\|HttpRoutes.of` |
| Hono / Oak / Elysia | `src/index.ts`, `main.ts` | `app\.(get\|post\|put\|delete)\(` |
| Serverless | `serverless.yml`, `template.yaml`, `functions/` | `handler:\|events:` |
| Event consumers | anywhere | `@KafkaListener\|consumer\.\|subscribe(\|\.on\('message'` |

Count the entrypoints. Then pick the 3–5 that carry product value — the ones a user's action flows
through, not health checks, migrations, or admin CRUD.

---

## Step 4 — Data models

| Stack / ORM | Files | Notes |
| :-- | :-- | :-- |
| Prisma | `schema.prisma` | Best case — the whole model in one file, with indexes and relations |
| Django | `**/models.py`, `**/migrations/` | `class X(models.Model)`; migrations show the evolution |
| SQLAlchemy | `models.py`, `alembic/versions/` | `Column(`, `relationship(`, `__tablename__` |
| TypeORM | `*.entity.ts` | `@Entity`, `@Column`, `@ManyToOne`, `@Index` |
| Sequelize | `models/` | `sequelize.define(`, `DataTypes.` |
| Drizzle | `schema.ts`, `db/schema/` | `pgTable(`, `index(` |
| Mongoose | `models/` | `new Schema({` — note the absence of joins |
| ActiveRecord | `db/schema.rb`, `app/models/` | `schema.rb` is the authoritative snapshot |
| Hibernate / JPA | `*.java` | `@Entity`, `@Table`, `@ManyToOne(fetch = …)` |
| GORM | `models/`, `*.go` | struct tags: `gorm:"index"` |
| Ecto | `lib/**/schema/*.ex`, `priv/repo/migrations/` | `schema "table" do`, `create index(` |
| Eloquent | `app/Models/`, `database/migrations/` | `class X extends Model`, `$table->index(` |
| Slick / doobie | `*.scala` | `class X(tag: Tag) extends Table`, `sql"""` |
| Raw SQL | `migrations/`, `*.sql`, `schema.sql` | `CREATE TABLE`, `CREATE INDEX` |

Extract for each core entity: table name, the fields that matter (identifiers, foreign keys,
timestamps, status enums, counters, blobs), and **every declared index**. Missing indexes on hot
filter columns are the single richest source of section-7 material.

Also grep for the things that reveal access patterns:

```
ORDER BY | LIMIT | OFFSET | GROUP BY | COUNT( | JOIN | LIKE '%    # query shape
select_related | prefetch_related | includes( | .populate(        # N+1 mitigations (or their absence)
```

---

## Step 5 — Infrastructure

| File | What it tells you |
| :-- | :-- |
| `docker-compose.yml` | The complete list of stateful dependencies. Read the `services:` keys first. |
| `Dockerfile` | Runtime, whether it's one process or many, exposed ports |
| `k8s/`, `helm/`, `*.yaml` with `kind:` | Replica counts, resource limits, HPA thresholds, probes |
| `*.tf`, `*.tfvars` | Managed services: RDS, ElastiCache, SQS, MSK, CloudFront, instance classes |
| `.env.example`, `.env.sample` | The honest dependency list. `REDIS_URL`, `S3_BUCKET`, `KAFKA_BROKERS`. |
| `Procfile` | Process types — `web:`, `worker:`, `clock:` — reveals the async story instantly |
| `.github/workflows/`, `.gitlab-ci.yml` | Deploy target, test surface, migration strategy |
| `nginx.conf`, `Caddyfile` | Rate limits, timeouts, caching headers, TLS termination |

Absence is signal too. No `docker-compose`, no `.env.example` and one process type means a single
deployable with a single database — which is usually the correct design at the repo's current scale
and the honest starting point for section 5's as-built.

---

## Step 6 — Async and scheduled work

```
celery | @shared_task | @task            # Python
sidekiq | ActiveJob | perform_later      # Ruby
bullmq | bull | agenda | @nestjs/bull    # Node
@Scheduled | @Async | @KafkaListener     # Java
cron | node-cron | APScheduler | schedule
temporal | inngest | trigger.dev
oban | broadway | genserver | quantum        # Elixir
horizon | queue:work | ShouldQueue           # Laravel
sqs | sns | pubsub | rabbitmq | amqp
```

Two questions to answer:

1. **What is deferred?** Everything here is off the hot path already.
2. **What *should* be deferred but isn't?** Grep the hot-path handler for email sends, webhook
   posts, image processing, third-party SDK calls, or report generation happening inline. This is
   the most common and most defensible section-7 bottleneck.

Also check for scheduled jobs doing full-table scans — a nightly `for user in User.objects.all()`
is a time bomb with a visible fuse.

---

## Step 7 — External dependencies

```
stripe | braintree | paypal | razorpay          # payments — needs idempotency
sendgrid | ses | mailgun | postmark | resend    # email
twilio | vonage                                 # SMS
openai | anthropic | cohere | bedrock           # LLM — slow, rate-limited, expensive
s3 | gcs | cloudinary | uploadthing             # blobs
elasticsearch | opensearch | algolia | typesense | meilisearch
firebase | supabase | auth0 | clerk | okta
segment | mixpanel | amplitude | posthog
```

For each: is the call synchronous on a user-facing path? Is there a timeout? A retry? A circuit
breaker? An idempotency key? Missing timeouts on outbound calls are a cascading-failure story that
writes itself.

---

## Step 8 — Archaeology

Two commands, and they are worth more than most of the static reading above. The code tells you
what the system *is*; the history tells you where it *hurts*.

```bash
git log --format= --name-only | sort | uniq -c | sort -rn | head -20
git log --oneline -i --grep='fix\|perf\|hotfix\|revert\|timeout\|slow\|leak\|deadlock\|retry' | head -30
```

How to read the result:

| Signal | What it means |
| :-- | :-- |
| One file far above the rest in churn | The system's centre of gravity. Almost always where the hot path lives. |
| High churn **and** repeated fix commits on the same file | A structural problem the team keeps patching. This is a section-7 bottleneck with evidence attached. |
| `revert` commits clustered on one area | A change that could not be made safely — usually a missing seam or a migration hazard. |
| `timeout`, `slow`, `deadlock`, `retry` in messages | Free bottleneck candidates. Read the diff of one and you often find the mechanism already named by whoever fixed it. |
| A file with many commits but no fixes | Actively developed, healthy. Not a bottleneck. |

A bottleneck backed by history is far stronger than one inferred from reading. *"This has been
patched four times in eighteen months — `bookings/services.py`, commits `a3f`, `9c1`, `44e`, `d02`"*
is evidence a candidate cannot handwave.

Costs two tool calls. Do it even in `scan`.

## Step 9 — The hot path

Pick the endpoint or job with the highest production call rate. Heuristics for finding it, in
order of reliability:

1. The file at the top of the churn ranking from step 8.
2. The endpoint the product's primary noun is fetched or created through (feed, search, checkout,
   send, upload).
3. The route with the most `LIMIT`/pagination logic — pagination exists because the result set got
   big.
4. The handler with the most database calls in one function body.

Read it top to bottom. Count the queries, the network calls, and the loops that contain either.
Both section-7 bottlenecks usually live in this one function.

---

## Stop condition

You have enough when you can complete this sentence without hedging:

> This is a `<product category>` built on `<stack>`, serving `<N>` entrypoints against
> `<datastores>`, where the hot path is `<file:line>` and the hard part is `<crux>`.

If you can, stop reading and start writing. If you can't, you are missing exactly one of: the
category, the hot path, or the crux — go get that one thing.
