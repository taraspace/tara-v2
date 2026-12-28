# Deploying TaraSpace: a proposal

Status: a proposal from 2026-12-06 for growing. What runs in production today is in `docs/deployment-notes.md`. It covers the core, the API, the web, HQ, and everything
they lean on, from one machine to a billion members, on AWS (we have AWS credits). Numbers marked *assumed* are
planning guesses, not measurements; the only measured figures are in `docs/benchmarks/2026-12-06-core-capacity.md`.

## What we are deploying

| Piece | What it is | Runs as | State it keeps |
|---|---|---|---|
| core | Rust (`services/core`): every product API, the chat workers, Tara Gateway, HQ API | one binary; port 4870 public, 4872 HQ | none in memory (rule) |
| api | Bun + Better Auth (`services/api`), booking until it moves to the core | port 4871 | none |
| web | Next.js 16 (`apps/web`) | Node server | none |
| hq | Next.js 16 (`apps/hq`), staff only | Node server, its own deployment | none |
| Postgres | `core.*` and the sign-in tables; one migration command, `bun run db:migrate` | managed | everything that lasts |
| Redis | pieces of replies being made, queues' fast paths | managed | short-lived only |
| Object storage | Spaces files and code snapshots (`SPACES_R2_*`, S3-compatible) | managed | files |
| Outside services | E2B (sandboxes), LiveKit (calls), Bedrock and NVIDIA (models), Openverse, Exa | theirs | theirs |

Both servers already have what a deploy needs: `/health`, a bind address from the environment (`CORE_BIND`,
`CORE_HQ_BIND`), and a clean stop on SIGTERM. A core copy that dies loses only its unfinished step (leases and
heartbeats), so copies can be replaced at any time.

## How v1 did it, and what changes

`D:/tara_workspace` was one Next.js app on **Vercel** (`vercel.json`: region `syd1`, one cron). Simple, but every
feature lived in the web app, Vercel functions cannot hold a reply open for an hour, and nothing was ours to scale.

v2 is already split the right way (apps only show, the core decides, any copy serves any request). So v2 runs as
**containers we build and own**, on AWS, in **Singapore (`ap-southeast-1`)**: our Neon database and the Lightsail
Servers we sell are already there, and the benchmark showed the core's ceiling is round trips to the database,
so the core must sit beside it.

## Decisions

1. **EC2, not Lightsail, for Tara itself.** Lightsail is cheaper per box but cannot attach an IAM role, so the core
   would need long-lived AWS keys for Bedrock and S3; it has no autoscaling, no private link to RDS or ElastiCache
   beyond peering, and no path to ECS. Lightsail stays what it is today: the product we resell (Servers). Use
   Graviton (arm64): about 20% cheaper for the same work, and Rust, Bun and Node all build for it.
2. **Separate AWS accounts** under AWS Organizations: `prod`, `staging`, and `customer-servers` (the Lightsail
   machines members rent; AGENTS.md already warns that the provider account holds other machines). Credits apply
   across the organization. A mistake in staging, or a customer's server, cannot touch production.
3. **Docker for every piece, from day one.** One image per service, tagged with the git commit, stored in ECR. The
   same image runs on a laptop, in staging and in production.
4. **Caddy at the edge while we are small** (stages 0 and 1): automatic HTTPS, HTTP/3, one small config file, and
   it streams server-sent events without buffering (`flush_interval -1`), which chat needs. From stage 2, an
   Application Load Balancer with certificates from ACM and CloudFront in front take that job, and Caddy goes away.
5. **ECS from stage 1, not Kubernetes.** ECS runs our images with no control plane to keep, scales on our own
   metrics, and does rolling deploys with health checks. Kubernetes (EKS) only earns its keep when we run many
   cells across many regions (stage 4) and want one way to describe them all.
6. **Infrastructure as code with OpenTofu** (the open Terraform), in `infra/`. We use providers beyond AWS
   (Cloudflare R2, Neon, Supabase, LiveKit, E2B, GitHub), and OpenTofu has providers for most of them; AWS CDK
   would cover AWS only. Every change is a pull request with a plan attached.
7. **Postgres: move from Neon to Aurora PostgreSQL for production at stage 1.** Credits pay for Aurora; they do
   not pay for Neon. Aurora is in the same VPC (well under a millisecond a round trip), fails over across zones in
   under a minute, and grows read replicas when reads need them. Keep Neon for what it is best at: a throwaway
   branch per test run and per pull request (the load tests already do this).
8. **Redis: ElastiCache for Valkey** (the open Redis), from stage 1. The core uses only Redis commands Valkey has.
9. **Files: stay S3-compatible.** The code takes any S3 endpoint. Keep R2 while member downloads are a large share
   of traffic (R2 charges nothing to download); move to S3 behind CloudFront if credits make that cheaper. It is
   one set of environment variables.
10. **Secrets in AWS Secrets Manager**, given to each task by ECS at start. Never in images, never in git, never in
    logs.

## The images

| Image | Built from | Base | Notes |
|---|---|---|---|
| `core` | `cargo build --release` in a builder stage, dependencies cached with cargo-chef | `debian:bookworm-slim` (or distroless) | about 30 MB; runs as a non-root user |
| `api` | `oven/bun` | `oven/bun:distroless` | |
| `web`, `hq` | `next build` with `output: "standalone"` | `node:22-slim` | static files go to S3 and CloudFront from stage 2 |
| `migrate` | the repo's migration command | `oven/bun` | runs once per deploy, before new code serves |

CI must finish in 2 minutes, and building images does not change that rule: images build in the **deploy**
workflow, which runs only after CI passes on `main`, with the Docker layer cache and cargo-chef so an ordinary
change rebuilds in about a minute. Building arm64 on an arm64 runner avoids emulation.

## How a deploy goes

1. CI passes on `main`.
2. The deploy workflow builds and pushes the images, tagged with the commit.
3. It runs the `migrate` image once as a one-off task and waits for it. Migrations only ever add (AGENTS.md:
   removing a column takes two releases), so old code still running is safe.
4. ECS replaces tasks a few at a time. A new task must pass `/health` before it gets traffic. An old one gets
   SIGTERM, stops taking new work, and finishes or hands back what it holds; any step it cannot finish is taken by
   another copy when its lease runs out.
5. If the new tasks fail their health checks, ECS rolls back to the last good image by itself.
6. Staging gets every commit; production gets a tagged release, promoted by a button.

## Stages

Users means registered members. *Assumed* for planning: at the busiest minute, about 2% of members have a reply
running. That share is a guess until we have real traffic, and it is the number to watch.

| Stage | Members | Replies running at peak (*assumed*) |
|---|---|---|
| 0 | 0 – 1,000 | up to 20 |
| 1 | 1,000 – 10,000 | up to 200 |
| 2 | 10,000 – 100,000 | up to 2,000 |
| 3 | 100,000 – 1 million | up to 20,000 |
| 4 | 1 million – 100 million | up to 2 million, in many cells |
| 5 | 100 million – 1 billion | up to 20 million, in many regions |

The benchmark's honest figure for one core copy, measured from a laptop 37 ms from its database, is about 50
replies running at once with no CPU or memory pressure. In the same region as the database that should rise
many times over, but **it is not measured**: the first job after the first server exists is to repeat the load test
from it.

### Stage 0: 0 to 1,000 members. One machine.

- **One EC2 instance** (`t4g.large`: 2 vCPU, 8 GB) running Docker Compose: Caddy, web, hq, api, one core, Redis.
- **Postgres: Neon**, in Singapore, as today, on a paid plan with point-in-time restore.
- Files on R2. Images from ECR. Logs to CloudWatch through the Docker log driver.
- A second, smaller instance for staging.
- Backups: Neon's restore window, plus a nightly `pg_dump` to S3 that we restore into a scratch database once a
  month to prove it works.
- Cost: roughly $60 to $100 a month before models and outside services.
- What breaks it: the one machine. A reboot is a short outage. taraspace.space has had real
  members since 2026-12-12 and still runs on one machine (`docs/deployment-notes.md`), so this is the next thing to fix.

### Stage 1: 1,000 to 10,000 members. No single machine.

- **ECS on Fargate, two Availability Zones**, at least two copies of every service, behind an Application Load
  Balancer. Caddy retires here, or stays only on staging.
- **Aurora PostgreSQL** (one writer, one reader in the other zone for failover), credits paying. Neon stays for
  tests.
- **ElastiCache for Valkey**, with a replica in the second zone.
- **CloudFront** in front of the web for static files and the landing page.
- **Settings for streams:** chat holds connections open (`/v1/turns/{id}/events`). Set the load balancer's idle
  timeout well above the longest gap between events, and send a keep-alive comment every 15 seconds.
- **Before this stage opens to the public**, from `docs/plan.md`: the tool and admin routes still use development
  keys with no limit on wrong guesses. Replace them, add rate limits per person and per IP (AWS WAF at the edge,
  plus the core's own limits), and turn on two-factor sign-in for staff.
- Alarms: 5xx rate, reply failures, queue wait, database CPU and connections, credit holds left open.

### Stage 2: 10,000 to 100,000 members. Scale the core on its own work.

- **Split the core by role, same binary:** `api` copies serve HTTP and streams; `worker` copies take turn jobs.
  Today one process does both; a flag chooses (to build). Workers scale on **queue wait** (how long jobs wait to be
  claimed); API copies scale on requests and open streams.
- **Fix the ceilings the benchmark found** (`docs/benchmarks/2026-12-06-core-capacity.md`): the account row locked
  across a whole send, the wallet's hold and settle on the same lock, and the one global advisory lock in `claim`
  (replace it with `FOR UPDATE SKIP LOCKED` per job). These, not CPU, decide how far a copy goes.
- **RDS Proxy** in front of Aurora, so hundreds of core copies share a bounded number of database connections.
- **Read replicas** for what can be a moment stale: lists, leaderboards, search, profiles.
- **Partition the biggest tables by month** (turns, tool calls, turn profiles, ledger), so old months stay cheap to
  keep and fast to skip.
- **Tara Gateway as its own service.** Chat already reaches it over HTTP like a customer, so it can get its own
  copies, its own scaling and its own limits.
- Observability: OpenTelemetry from every service (traces carry the request id that already crosses web, api and
  core), metrics and traces in CloudWatch or Grafana Cloud.
- Model capacity: ask AWS early for higher Bedrock quotas; per-model limits, not our servers, will be the first
  wall here.

### Stage 3: 100,000 to 1 million members. Make every part independent.

- **Aurora at its largest writer**, more readers, and Aurora Serverless v2 for the readers so they follow the day's
  load.
- **Queue and stream fan-out** stay in Valkey, now a cluster (sharded), not one primary.
- **Our own realtime.** Done: inbox pings run on our Redis (`crates/realtime`), no per-message bill.
- **Search** for Spaces, reviews and notes moves out of Postgres into OpenSearch.
- **Sandboxes and calls**: our E2B and LiveKit plans must grow to thousands at once, or we run E2B's open
  infrastructure and LiveKit ourselves on EC2. Decide on cost when we get here.
- **Every table already has an account id.** Keep it so, and stop adding queries that join across accounts in hot
  paths: that is what makes stage 4 possible.
- A second region (Tokyo or Mumbai) for disaster recovery: Aurora Global Database copies within a second, and a
  stand-by stack can take over.

### Stage 4: 1 million to 100 million members. Cells.

One database cannot hold this, however large. Split the whole stack into **cells**:

- A **cell** is a complete copy of the core, its Postgres, its Valkey and its queues, for a slice of accounts (say
  1 to 5 million members each). Cells share nothing. A bad deploy or a broken database harms one cell, not all.
- A **cell router** at the edge reads the caller's account and sends the request to its cell. The map of which
  account lives where is small and global (DynamoDB Global Tables).
- **Global things stay global and small:** sign-in, the account-to-cell map, public profiles and handles (so People
  can find anyone), and the price list. Anything between two members in different cells (a message, an
  invitation) goes through a small cross-cell service that writes a copy into each side's cell.
- **The ledger stays inside a cell.** Money never needs a cross-cell transaction, because a wallet belongs to one
  account.
- **Several regions**: Singapore, Tokyo, Mumbai, Frankfurt, Virginia, with each member's cell in the region nearest
  them, which is also how data residency is met.
- This is where Kubernetes (EKS) pays for itself: one description of a cell, stamped out many times.
- Moving an account between cells (for balance or residency) must be a tool we have built and tested before we
  need it.

### Stage 5: 100 million to 1 billion members.

The shape does not change from stage 4; the count does. Hundreds of cells, in every large region, with:

- **Our own model capacity**: Bedrock provisioned throughput or our own GPU fleet for the busiest models, because
  shared quotas will not cover it, and at this size owning it is cheaper.
- **The edge does more**: sign-in checks, rate limits and the cell router at CloudFront's edge.
- **Cold storage**: old turns and files move to S3 Glacier, still readable, at a fraction of the cost.
- A team per area: no plan written now survives contact with this size. What matters today is not blocking it.

## What to do now so no later stage needs a rewrite

These cost little today and are expensive to add later:

1. **No state in memory** (already a rule). Keep it.
2. **An account id on every row**, and no hot-path query across accounts.
3. **Idempotency keys on every write that matters** (already true for money and tools).
4. **IDs that sort by time** (UUIDv7) for new tables, so partitions and indexes stay healthy.
5. **Every outside service behind our own interface** (models, sandboxes, storage, realtime, calls), so any one can
   be swapped by configuration.
6. **One request id from web to api to core to worker**, carried into traces.
7. **The load test runs before every stage change**, from a server in the region, and its result is written into
   `docs/benchmarks/`.

## First steps, in order

1. Write the Dockerfiles and a `docker-compose.yml` that runs the whole stack on a laptop.
2. `infra/` with OpenTofu: the AWS Organization's accounts, a VPC in `ap-southeast-1`, ECR, one EC2 instance for
   stage 0, Secrets Manager entries, Route 53 for the domain.
3. The deploy workflow: build, push, migrate, roll out to staging.
4. Repeat the capacity benchmark from the EC2 instance against the database in the same region, and replace the
   *assumed* figures above with measured ones.
5. Close the security gaps in `docs/plan.md` before anything is public.
6. Then move to stage 1 when the first of these comes: about 1,000 members, the first paying customers, or the
   first outage we could have avoided with a second machine.

## Open questions

- Do AWS credits cover everything we plan to use (Aurora, ElastiCache, ECS, CloudFront, Bedrock)? Check the
  credit terms; Marketplace products such as Neon are usually not covered.
- Web on AWS, or keep it on Vercel? AWS keeps it all in one place and on credits; Vercel is less work for the web
  alone. This proposal assumes AWS.
- How long to keep chat history and tool results, and where (Postgres, then S3)?
- Which region comes second, given where the first members are?
