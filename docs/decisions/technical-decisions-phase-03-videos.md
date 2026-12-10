---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-09
scope_description: "Backend foundation for video upload and processing: object storage (MinIO) distribution, layout and client, message queue and worker runtime, resumable direct-to-storage upload of files up to 10GB, draft pre-registration and processing trigger, status lifecycle and failure handling, FFmpeg-based metadata extraction and thumbnail generation, unique short video URL, streaming and download delivery, and the real-infrastructure testing strategy."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers every capability of this phase: the videos domain (entity, migration, endpoints), the S3 integration with MinIO, the queue producer, the video worker process (FFmpeg) and the new Compose services (object storage, queue, worker).
- `next-frontend/` — Frontend deferred: this phase is delivered backend-only. The upload, player and download screens belong to a later frontend slice. Cross-layer contracts decided here (upload handshake in TD-06/TD-07, public video id in TD-13, media delivery in TD-14) are the contract that slice will consume; no frontend-only decision is open in this document.

> Cross-doc anchors (already decided — do NOT reopen):
> - **Strict BFF:** `next-frontend-config-base/TD-03` routes every browser → NestJS call through Next.js Route Handlers, and explicitly anticipates that large video payloads use "presigned URLs from object storage, NOT the backend URL". Any option below that sends video bytes through the API (or the BFF) contradicts that anchor and the phase's non-blocking requirement.
> - **Error envelope:** `{ statusCode, error, message }` with domain error codes (`phase-02-auth/TD-07`). New video errors extend the same catalog.
> - **Auth:** global `JwtAuthGuard` with `@Public()` opt-out (`phase-02-auth/TD-02`). Uploading requires an authenticated user with a channel; watching is anonymous (project-plan §1).
> - **Config:** `@nestjs/config` + Joi + namespaced `registerAs` (`phase-01-configuracao-base/TD-01..TD-03`). New env keys (storage, queue) follow that pattern.
> - **Object storage technology is fixed** by the project scope: S3-compatible API served by MinIO in Docker. TDs below decide how to distribute, organize and use it — not whether to use it.

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** Video processing (metadata extraction, thumbnail) is heavy and must run outside the HTTP request cycle (project-plan §4). The API publishes one job per uploaded video; the worker consumes it. The queue must support retries with backoff, survive worker crashes (re-deliver in-flight jobs) and run as real infrastructure in `nestjs-project/compose.yaml`. Installed stack: NestJS 11.1, PostgreSQL 17, no queue library yet. Current npm releases: `bullmq` 6.7, `@nestjs/bullmq` 12.0 (peer: NestJS 10–12, bullmq 3–6). BullMQ 6 ships two backends: Redis-protocol servers (Redis ≥ 6.2, Valkey, Dragonfly) and PostgreSQL ≥ 13.

**Options:**

### Option A: BullMQ on a Redis-protocol server (Valkey or Redis) — new Compose service
- `@nestjs/bullmq` registers the queue in the API (producer) and a `@Processor` class extending `WorkerHost` in the worker. Jobs live in a dedicated `valkey`/`redis` container.
- **Pros:** Official NestJS integration with the most documentation and examples. Built-in `attempts` + exponential `backoff`, `UnrecoverableError` to skip retries, stalled-job detection that re-queues jobs of a crashed worker, deterministic `jobId` for idempotent enqueue. Queue is a visible, separate container — matches the C4 diagram's "Message Queue" box.
- **Cons:** One more service to run and keep healthy. Enqueue is not transactional with the PostgreSQL write (needs an idempotent completion step — see TD-09). Valkey/Redis persistence settings matter if the container restarts mid-job.

### Option B: BullMQ on the PostgreSQL backend — no new service
- Same BullMQ API, but jobs are stored in a `bullmq` schema of the existing `db` service.
- **Pros:** No extra infrastructure; jobs live next to the `videos` rows. Same retry/backoff/stalled semantics as Option A.
- **Cons:** Newest BullMQ backend (lower throughput than Redis per BullMQ's own docs); `@nestjs/bullmq` documentation and examples target the Redis connection, so the Postgres wiring through the Nest module is unverified. The queue does not appear as its own container — risky against a scope that demands a real queue running in Compose.

### Option C: RabbitMQ — new Compose service
- AMQP broker (`rabbitmq:4-management`), consumed through `@golevelup/nestjs-rabbitmq` or the Nest microservices RMQ transport.
- **Pros:** Mature broker with management UI, acknowledgements and dead-letter exchanges. Language-agnostic if a non-Node worker ever appears.
- **Cons:** Retries with delay require hand-built DLX/TTL topologies. `@golevelup/nestjs-rabbitmq` 9.3 requires `@nestjs/core` ≥ 11.1.24 (installed: 11.1.16), forcing a framework bump. Heavier operational model for a single job type.

**Recommendation:** **Option A (BullMQ on Valkey)** — gives the phase retries, backoff and crash recovery out of the box through the official Nest module, and keeps the queue as a distinct Compose service as the architecture diagram and scope require. Valkey is recommended over Redis only for its permissive BSD license; BullMQ treats both identically, so the choice of image does not affect application code.

**Decision:** A (BullMQ on Valkey — new Compose service)
**Libraries:** `bullmq@^6.x`, `@nestjs/bullmq@^12.x`

---

## TD-02: Video Worker Runtime

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The C4 diagram defines a separate "Video Worker (FFmpeg)" container that consumes jobs, reads/writes storage and updates the database. The worker needs the `Video` entity, TypeORM config, the S3 client and FFmpeg binaries. `nestjs-project/CLAUDE.md` keeps the API container idle (`tail -f /dev/null`) until a developer starts the server explicitly; the worker, however, must be running for uploads to be processed. Depends on TD-01.

**Options:**

### Option A: Same codebase, separate entrypoint and Compose service
- A second bootstrap (`NestFactory.createApplicationContext(WorkerModule)`, no HTTP server) lives in `nestjs-project/src`, and a `video-worker` Compose service runs it from the same dev image (with FFmpeg installed).
- **Pros:** Reuses entities, config namespaces, migrations and tests — no duplication. Matches the diagram's separate container and isolates CPU-heavy FFmpeg work from the API. Officially documented NestJS pattern for background jobs.
- **Cons:** Two processes share one `package.json`/image, so the image carries FFmpeg for the API too. Needs a second npm script and clear module boundaries so the API never loads the processor.

### Option B: Processor inside the API process
- The `@Processor` is registered in the API's `AppModule`; the API container both serves HTTP and processes videos.
- **Pros:** Simplest wiring — no extra service or entrypoint.
- **Cons:** FFmpeg runs compete with HTTP requests for CPU, contradicting "sem impacto na performance". Contradicts the C4 diagram. Processing would stop whenever the API container is idle (the default state per `nestjs-project/CLAUDE.md`).

### Option C: Separate subproject (`video-worker/`)
- A new Node project at the repo root with its own `package.json`, Dockerfile and Compose service.
- **Pros:** Strongest isolation; independent dependencies and release cadence.
- **Cons:** Duplicates entity, config and S3 code (or forces a shared package — a monorepo-tooling decision not taken so far). Adds a third subproject to CLAUDE.md, tests and docs for a single job type.

**Recommendation:** **Option A** — the separate container keeps processing off the API as the diagram and the non-blocking requirement demand, while a shared codebase avoids duplicating the videos domain and its tests.

**Decision:** A (Same codebase, separate entrypoint and `video-worker` Compose service)

---

## TD-03: MinIO Distribution in Docker Compose

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** MinIO stopped publishing free community images in October 2025 and the community edition was later declared unmaintained. As of 2026-12-09, `docker manifest inspect` fails for `minio/minio:latest`, for pinned `minio/minio:RELEASE.2025-*` tags and for `quay.io/minio/minio:latest` — the image most tutorials reference cannot be pulled. Two MinIO builds remain pullable: `cgr.dev/chainguard/minio:latest` and the community fork `pgsty/minio` (latest tag `RELEASE.2026-08-04T00-00-00Z`; the fork has since been renamed Silo). The phase requires MinIO running in `nestjs-project/compose.yaml`.

**Options:**

### Option A: Chainguard MinIO image (`cgr.dev/chainguard/minio`), pinned by digest
- Chainguard rebuilds MinIO from source with security patches and offers it free. The free tier only publishes `latest`, so reproducibility comes from pinning the image digest. Its entrypoint is the bare `minio` binary (Compose passes `server /data --console-address :9001`).
- **Pros:** Closest to upstream MinIO, maintained by a security-focused vendor. Matching `minio-client` image available for bucket bootstrap.
- **Cons:** No version tags on the free tier — updating means changing a digest by hand. Minimal (distroless-style) image: no shell or curl for a Compose healthcheck, so readiness must be checked from another container.

### Option B: Community fork `pgsty/minio`, pinned by release tag
- A community-maintained fork that keeps publishing versioned images (`RELEASE.2026-08-04T00-00-00Z`), with security fixes and the admin console restored.
- **Pros:** Versioned tags, drop-in replacement for the old `minio/minio` invocation, console available for the human test (Etapa 6). Matching `pgsty/mc` client image.
- **Cons:** Small maintainer base; the project was renamed (Silo) and may diverge from MinIO over time. Trust rests on a single community maintainer.

### Option C: Build MinIO from the archived AGPL source
- A project Dockerfile compiles the last upstream MinIO source.
- **Pros:** Full control and exact provenance.
- **Cons:** Go toolchain in the build, slow first `compose up`, and no security patches beyond the archived source. Maintenance burden disproportionate to a dev environment.

**Recommendation:** **Option A (Chainguard, pinned by digest)** — it is MinIO built from upstream source by a vendor that patches CVEs, which keeps the project literally on "MinIO" while avoiding an abandoned image. The missing healthcheck is covered by the bucket-bootstrap container (TD-05), which retries until MinIO answers. Option B is a reasonable alternative if versioned tags and the web console matter more than vendor backing.

**Decision:** B (Community fork `pgsty/minio`, pinned by release tag)

**Revisions:**
- 2026-12-10 — Decision diverges from the Recommendation: Option B is adopted — the community fork `pgsty/minio`, pinned by an explicit release tag (the newest at implementation time; research observed `RELEASE.2026-08-04T00-00-00Z`), with the bundled web console. Rationale: user choice in /plan-resolve — a versioned, human-readable tag and the console were preferred over a `latest`-only image pinned by digest.

---

## TD-04: S3 Client Library

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage itself is not open: the challenge statement fixes it as S3-compatible object storage, run locally as MinIO in Docker and swapped for AWS S3 in production. This TD only picks the Node client library; both options speak the S3 API to MinIO. The API must create multipart uploads, presign part/GET URLs, list parts, complete uploads and read object metadata; the worker must read objects and write thumbnails. The library is shared by API and worker (TD-02). Current npm releases: `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` 3.1188 (published 2026-12-09); `minio` 8.0.7 (last published 2026-02-27).

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- Modular S3 client; `getSignedUrl(client, command)` presigns any command (`UploadPartCommand`, `GetObjectCommand`, …). MinIO is reached with a custom `endpoint` and `forcePathStyle: true`.
- **Pros:** Vendor-neutral: the same code works against MinIO locally and AWS S3 in production, as the challenge statement anticipates, and protects the project from MinIO's uncertain future (TD-03). Presigning of multipart part uploads is first-class. Actively released, typed.
- **Cons:** Verbose command-object API. Larger dependency tree than the MinIO SDK.

### Option B: MinIO JavaScript SDK (`minio`)
- MinIO's own client with helpers such as `presignedGetObject` and `fPutObject`.
- **Pros:** Compact API tailored to MinIO.
- **Cons:** Multipart presigning of individual parts is not a first-class helper. Tied to a vendor that withdrew from its community edition; the package's release cadence slowed in 2026.

**Recommendation:** **Option A (AWS SDK v3)** — presigned multipart is the core of the upload strategy (TD-06) and is a first-class operation there, and staying on the plain S3 API keeps the storage swappable.

**Decision:** A (AWS SDK v3)
**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

---

## TD-05: Storage Layout and Endpoints

**Scope:** Cross-layer

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The phase stores originals (up to 10GB) and thumbnails. Bucket names, key layout and access policy are a contract across the API, the worker, the Compose bootstrap and the future frontend. A second contract is the **endpoint**: inside Docker the API reaches MinIO as `http://minio:9000` (service name, per CLAUDE.md), but presigned URLs are consumed by a client outside Docker (browser, `curl` on the host) that only reaches `http://localhost:9000`. Signature V4 signs the host, so a URL signed for `minio:9000` fails from the host. Every option below therefore uses two keys — an internal endpoint for server-side calls and a public endpoint used only to sign client-facing URLs — and a one-shot bootstrap container that creates the bucket(s). Project-plan §4 asks to plan storage growth and cost from the start.

**Options:**

### Option A: Single private bucket, per-video prefixes
- One bucket (`videos`) with keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`. Nothing is public; every client access uses presigned URLs.
- **Pros:** Smallest surface: one bucket, one policy, deleting a video means deleting one prefix. Keys never use user-supplied filenames.
- **Cons:** Thumbnails also need presigned URLs (short-lived, not CDN-cacheable as-is).

### Option B: Two private buckets (`videos`, `thumbnails`)
- Originals and thumbnails in separate buckets, both private.
- **Pros:** Independent lifecycle and quota per asset type; easier to account storage cost per type.
- **Cons:** Two buckets to bootstrap and configure for the same access pattern; no functional gain in this phase.

### Option C: Private originals + public-read thumbnails bucket
- Originals stay private; thumbnails go to a bucket with anonymous read.
- **Pros:** Thumbnail URLs are stable and cacheable; listing pages need no presigning.
- **Cons:** Thumbnails of drafts or (in Phase 04) unlisted videos become readable by anyone who guesses or keeps the URL. Mixes two access models before the visibility rules exist.

**Recommendation:** **Option A** — one private bucket keyed by video id is enough for this phase and keeps a single access model (presigned URLs, TD-14); per-type buckets or public thumbnails can be introduced when Phase 04/05 define visibility and caching needs. Storage cost stays bounded because only the original and one thumbnail are stored per video (no transcoded copies — see TD-14).

**Decision:** A (Single private bucket, per-video prefixes, internal + public endpoints)

---

## TD-06: Upload Protocol for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** The bytes of a 10GB file must not pass through the API (non-blocking requirement and `next-frontend-config-base/TD-03`), and project-plan §4 requires resuming after a connection failure. S3 caps a single PUT at 5GB, so a single presigned PUT/POST cannot carry 10GB and cannot resume. S3 multipart limits: parts of 5 MiB–5 GiB (last part exempt), at most 10,000 parts, `ListParts` returns up to 1,000 parts per page. MinIO deletes incomplete multipart uploads older than `stale_uploads_expiry` (default 24h). Depends on TD-04.

**Options:**

### Option A: S3 multipart upload with presigned part URLs
- The API creates the multipart upload and returns presigned `UploadPart` URLs; the client `PUT`s each part straight to MinIO. To resume, the client asks the API which parts are already stored (`ListParts`) and requests fresh URLs only for the missing ones.
- **Pros:** Bytes go client → storage only; the API handles small JSON calls. Resume and parallel parts come from the S3 protocol itself. No extra server component; works the same against AWS S3.
- **Cons:** Custom handshake (init, sign parts, list parts, complete) that the frontend must implement. Presigned URLs expire, so long uploads need on-demand re-signing. Part sizes cannot be enforced per presigned URL; the total size is verified at completion.

### Option B: tus resumable protocol via a dedicated tus server container
- A separate Node service (`@tus/server` 2.4 + `@tus/s3-store`) speaks the tus protocol to the client and writes to MinIO.
- **Pros:** Open standard for resumable uploads with mature clients (tus-js-client, Uppy); resume semantics are built in.
- **Cons:** Every byte flows through the tus server, which becomes a second ingress service to scale and secure (it must also validate JWTs and create drafts). Adds a fourth new container. Running it inside the API instead would route 10GB through the API — excluded by the phase scope.

**Recommendation:** **Option A (presigned multipart)** — it is the only option where no application server carries the video bytes, and resumability comes from the storage protocol. Suggested parameters: maximum size 10 GiB (10 × 2³⁰ bytes) declared at init and verified at completion; fixed part size of 64 MiB (160 parts for 10 GiB, well under 10,000); part URLs signed in batches on demand with a 1h expiry; resume window bounded by MinIO's 24h stale-upload expiry.

**Decision:** A (S3 multipart upload with presigned part URLs)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-1): "sem impacto na performance" is verified structurally and by measurement — the API never receives video bytes (only control calls: draft/multipart init, part-URL signing, completion), and the automated 10 GiB e2e upload (TD-15 Option D) asserts that a regular API endpoint keeps responding while the upload is in progress. Rationale: scope clarified by the user in /plan-resolve.

---

## TD-07: Draft Pre-registration and Processing Trigger

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The video must exist as a draft as soon as the upload starts, and processing must start automatically once the upload ends. Two moments need a contract: when the draft row is created, and how the system learns the upload finished in order to enqueue the job. Title, description and category editing belong to Phase 04, so the draft starts with defaults. Depends on TD-01 and TD-06.

**Options:**

### Option A: Single init call + API-driven completion
- `POST /videos` (filename, size, MIME type) creates the draft in the caller's channel and the multipart upload in one step. After the last part, the client calls a completion endpoint; the API lists the parts, completes the upload, checks the final size, sets the status to processing and enqueues the job.
- **Pros:** Every state change goes through the API, so authorization, validation and status transitions sit in one place and are testable via HTTP. The client never handles ETags (the API reads them with `ListParts`), which avoids exposing the `ETag` header via CORS.
- **Cons:** If the client never calls completion, the upload sits as a draft until cleanup (TD-09).

### Option B: Single init call + storage-event completion
- Same init call, but MinIO bucket notifications (`s3:ObjectCreated:CompleteMultipartUpload`) trigger processing; the client completes the multipart upload directly against MinIO.
- **Pros:** Processing starts even if the client disappears right after the last byte.
- **Cons:** Requires configuring MinIO notification targets and translating MinIO's event format into queue jobs. Size and ownership checks move out of the API. Couples the flow to MinIO-specific features at the moment its future is uncertain (TD-03).

### Option C: Two-step creation + API-driven completion
- `POST /videos` creates the draft (with optional title), and a separate `POST /videos/{id}/uploads` starts the multipart upload; completion as in Option A.
- **Pros:** Separates the video resource from the upload session; a failed upload can be restarted on the same draft.
- **Cons:** One extra round trip, and a draft can exist with no upload ever started — the plan's "ao iniciar o upload" becomes a client convention instead of an API guarantee.

**Recommendation:** **Option A** — the draft is created atomically with the upload start, exactly as the capability states, and completion stays inside the API where the status lifecycle (TD-08) and the 10GB check (TD-06) live. Draft title defaults to the original filename without extension.

**Decision:** A (Single init call + API-driven completion)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-2): draft creation receives file name, size and content type, with an optional title that defaults to the file name without extension. Phase 03 delivers: create draft + start upload, sign part URLs, complete upload, get one of the caller's own videos (status and URLs), and list the caller's own channel videos. Editing and deleting videos remain in Phase 04. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-6): listing the caller's own channel videos uses offset pagination — query `page` (1-based) and `limit` (default 20, maximum 100), ordered newest first (`created_at` desc) — and returns `items` plus `total`. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-7): draft creation accepts only declared content types matching `video/*`, rejecting others with a 400 domain error before any upload starts; the declared type is a first filter only, and the real media validation is ffprobe in the worker (TD-09). Rationale: scope clarified by the user in /plan-resolve.

---

## TD-08: Video Status Lifecycle Model

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The phase requires the cycle draft → processing → ready/error persisted in the database. The frontend will render the status, and Phase 04 adds a separate "rascunho → publicação" flow and public/unlisted visibility, so the model chosen here must not block those additions. If stored as a PostgreSQL enum, the new type must be added to `MANAGED_ENUM_TYPES` in `migrations.integration-spec.ts` (see the rule added to `.claude/rules/typeorm-migrations.md`).

**Options:**

### Option A: Single status column `draft → processing → ready | failed`
- One enum column; `draft` covers "created, upload in progress", plus a nullable `failure_reason` when `failed`.
- **Pros:** Mirrors the phase scope literally; one field to query and display. Phase 04 adds publication/visibility as separate columns without touching this one.
- **Cons:** `draft` mixes "upload in progress" and "upload abandoned"; the distinction comes from timestamps.

### Option B: Single status with explicit upload states
- `draft → uploading → uploaded → processing → ready | failed`.
- **Pros:** Finer-grained progress for the UI and for diagnosing stuck uploads.
- **Cons:** `uploaded` only lasts between completion and enqueue, and the API cannot observe part uploads, so `uploading` is set on trust. More transitions to test with little behavioral gain.

### Option C: Two columns — upload status and processing status
- `upload_status` (pending/completed) and `processing_status` (pending/processing/ready/failed).
- **Pros:** Each column has one meaning; easy to extend independently.
- **Cons:** Invalid combinations become possible and need guarding. Drifts from the single "status cycle" the phase describes.

**Recommendation:** **Option A** — the four states are exactly the cycle required by the phase, and keeping publication out of this column leaves Phase 04 free to model "rascunho → publicação" as its own field.

**Decision:** A (Single status column `draft → processing → ready | failed`)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-5): the cycle also has the edge `draft → failed`, taken only by the stale-draft cleanup (TD-09) with `failure_reason = upload_expired`; allowed transitions are `draft → processing`, `draft → failed`, `processing → ready`, `processing → failed`. Rationale: scope clarified by the user in /plan-resolve.

---

## TD-09: Processing Failure Handling and Abandoned Uploads

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** Processing can fail transiently (storage or database unavailable, worker restart) or permanently (file is not a decodable video). Drafts can be abandoned mid-upload, leaving rows in the database and parts in storage (project-plan §4: storage growth and cost). Enqueue and database write are not atomic (TD-01). Depends on TD-01, TD-07 and TD-08.

**Options:**

### Option A: Bounded retries, terminal failure, idempotent processing, stale-draft cleanup
- Jobs use `jobId = videoId`, 3 attempts with exponential backoff; invalid media throws `UnrecoverableError` and goes straight to `failed`. The video becomes `failed` (with `failure_reason`) only after the last attempt. Processing is idempotent (outputs are overwritten by key), so re-calling completion or a worker crash is safe. A periodic job aborts multipart uploads and marks drafts older than the resume window as `failed` (`upload_expired`).
- **Pros:** Transient errors heal automatically; permanent ones fail fast with a reason. Storage and database stay consistent with the 24h resume window.
- **Cons:** Most moving parts: retry policy, two failure classes and a scheduled cleanup job to test.

### Option B: No retries, fail fast, storage-side expiry only
- Any processing error marks the video `failed`; abandoned parts are left to MinIO's stale-upload expiry; draft rows stay.
- **Pros:** Simplest to implement and test.
- **Cons:** A brief storage or database outage permanently fails videos and forces a 10GB re-upload. Orphaned drafts accumulate.

### Option C: Option A plus manual reprocess endpoint and dead-letter queue
- Adds `POST /videos/{id}/reprocess` for owners and a dead-letter queue for exhausted jobs.
- **Pros:** Operators and owners can recover failed videos without re-uploading.
- **Cons:** New endpoint and authorization rules not required by the phase; dead-letter handling has no consumer yet.

**Recommendation:** **Option A** — automatic retries cover the transient failures that would otherwise force a 10GB re-upload, `UnrecoverableError` prevents pointless retries on broken files, and the cleanup job keeps storage cost aligned with the resume window. Manual reprocessing (Option C) can be added when a product need appears.

**Decision:** A (Bounded retries, terminal failure, idempotent processing, stale-draft cleanup)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-5): the periodic cleanup selects videos still in `draft` 24h after creation (aligned with TD-06's resume window), aborts their multipart upload in storage and moves them to `failed` with `failure_reason = upload_expired`; the row is kept, so the owner sees the expired upload when listing their videos. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-7): ffprobe in the worker is the authoritative media check — a file with no video stream, or that ffprobe cannot decode, is a terminal failure (`UnrecoverableError`, no retries) that moves the video to `failed`; only transient errors (storage, network, process crash) are retried. Rationale: scope clarified by the user in /plan-resolve.

---

## TD-10: FFmpeg Integration

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The worker runs `ffprobe` for duration and metadata and `ffmpeg` for the thumbnail (TD-12). The dev image (`node:25.6.0-slim`, Debian 12) has no FFmpeg; the Debian 12 package is FFmpeg 5.1.9. `fluent-ffmpeg`, the historically common Node wrapper, has been deprecated on npm ("Package no longer supported") since May 2025. Depends on TD-02.

**Options:**

### Option A: System FFmpeg from Debian + thin `child_process.spawn` wrapper
- `apt install ffmpeg` in the dev image; a small service spawns `ffprobe -print_format json -show_format -show_streams` and `ffmpeg` with explicit arguments and parses the JSON.
- **Pros:** No wrapper dependency to go stale; full control of arguments; FFmpeg is available to tests running in the same image. Debian security updates cover the binaries.
- **Cons:** The project owns argument building, process timeout and error parsing (a small amount of code to test).

### Option B: `fluent-ffmpeg`
- Fluent JavaScript API over the FFmpeg CLI (`ffprobe()` helper, `screenshots()`).
- **Pros:** Concise API and many examples online.
- **Cons:** Deprecated and unsupported on npm; adopting an abandoned dependency in a new phase contradicts long-term maintainability.

### Option C: npm-bundled static binaries (`ffmpeg-static` + `ffprobe-static`) + `spawn`
- Binaries are downloaded by npm packages instead of the OS package manager.
- **Pros:** No Dockerfile change; same binary on host and container.
- **Cons:** `ffprobe-static` was last published in 2022; binaries are fetched at install time and bypass OS security updates. Still needs the same spawn wrapper as Option A.

**Recommendation:** **Option A** — the OS package keeps FFmpeg patched with the base image, avoids a deprecated wrapper, and the spawn wrapper is small enough to unit-test.

**Decision:** A (Debian FFmpeg + thin `child_process.spawn` wrapper)
**Libraries:** `ffmpeg` (Debian bookworm apt package 5.1.x; system binary providing ffmpeg and ffprobe)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-3): the metadata persisted from ffprobe are typed columns — duration, width, height, video codec, audio codec (nullable when there is no audio stream), container format and size in bytes; no raw ffprobe JSON is stored. Rationale: scope clarified by the user in /plan-resolve.

---

## TD-11: How the Worker Reads the Original File

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Originals can reach 10GB. Extracting metadata and one frame needs only a small part of the file (container header, index and a few frames), but MP4 files may keep their index (`moov` atom) at the end. Depends on TD-04 and TD-10.

**Options:**

### Option A: FFmpeg reads a presigned GET URL directly (HTTP range requests)
- The worker presigns a short-lived GET URL with the internal endpoint and passes it as the FFmpeg/ffprobe input; FFmpeg's HTTP input seeks with range requests.
- **Pros:** Downloads only what FFmpeg needs; no local disk proportional to file size; works for `moov`-at-end files because HTTP input is seekable.
- **Cons:** Processing depends on network reads from MinIO during the run; a storage hiccup fails the attempt (covered by retries, TD-09).

### Option B: Download to a temporary file, then process
- The worker streams the object to a local file and runs FFmpeg on it.
- **Pros:** FFmpeg works on a local seekable file; simplest to reason about.
- **Cons:** Up to 10GB of disk and transfer time per concurrent job just to read a few MB; needs a sized volume and cleanup on failure.

### Option C: Pipe the object stream into FFmpeg's stdin
- `GetObject` body piped to `ffmpeg -i pipe:0`.
- **Pros:** No disk usage.
- **Cons:** stdin is not seekable: files with the index at the end fail or force reading the whole file. Unreliable for arbitrary uploads.

**Recommendation:** **Option A** — it reads only the bytes FFmpeg needs and handles every MP4 layout without provisioning disk for 10GB files.

**Decision:** A (FFmpeg reads a presigned GET URL via HTTP range requests)

---

## TD-12: Thumbnail Frame Selection and Format

**Scope:** Backend

**Capability:** Geração automática de thumbnail a partir de um frame do vídeo

**Context:** One thumbnail per video is generated automatically from a frame. Custom thumbnails are Phase 04. The choice affects processing cost on large files and the stored asset (TD-05). Depends on TD-10 and TD-11.

**Options:**

### Option A: Single frame at a relative offset
- Seek to 10% of the duration (clamped to the video length; first frame for very short videos) and export one JPEG scaled to 1280 px wide, keeping aspect ratio.
- **Pros:** One seek and one decoded frame — constant cost regardless of file size. Avoids black intro frames in most videos. Deterministic and easy to test.
- **Cons:** May still hit a transition or dark frame.

### Option B: FFmpeg `thumbnail` filter (representative frame)
- FFmpeg's `thumbnail` filter picks the most representative frame from a batch of consecutive frames.
- **Pros:** Usually a more meaningful image than a fixed offset.
- **Cons:** Decodes a batch of frames sequentially (cost grows with batch size and resolution). Result is less predictable to assert in tests.

### Option C: Several candidate frames
- Extract e.g. three frames (25/50/75%) and store all.
- **Pros:** Gives Phase 04 options to pick from.
- **Cons:** Triples processing and storage; "choose among candidates" is not a Phase 03 or Phase 04 capability (Phase 04 is custom upload).

**Recommendation:** **Option A** — constant, predictable cost on 10GB files and a simple, testable rule; Phase 04's custom thumbnail covers the cases where the automatic frame is poor.

**Decision:** A (Single frame at 10% of duration, JPEG 1280 px wide)

---

## TD-13: Unique Short Video Identifier for the URL

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a URL that never collides with another video; project-plan §4 asks for a **short** and unique URL. The project uses UUID primary keys everywhere. The identifier appears in frontend routes and in every video endpoint, so it is a backend ↔ frontend contract.

**Options:**

### Option A: Reuse the UUID primary key
- URLs use the 36-character UUID (`/videos/3f2b…`).
- **Pros:** Zero new code; globally unique by construction.
- **Cons:** Not short — fails the "URL curta" attention point. Exposes the internal key.

### Option B: Separate random short id (11 chars, base64url)
- A `public_id` column with a unique index, filled with 64 random bits encoded as 11 URL-safe characters using `node:crypto` (no new dependency). On the improbable unique-violation, generate again (same retry idea as channel nicknames in `phase-02-auth/TD-10`).
- **Pros:** Short, URL-safe and non-enumerable; the database constraint guarantees uniqueness. Internal UUID stays private.
- **Cons:** One extra column and index; lookups by `public_id` instead of primary key.

### Option C: Sqids/Hashids encoding of a sequential number
- A sequence number per video encoded into a short string.
- **Pros:** Very short ids; unique by construction from the sequence.
- **Cons:** Reversible and enumerable (reveals upload volume, allows scraping); needs a new dependency and a sequence column besides the UUID.

**Recommendation:** **Option B** — it satisfies both "curta" and "única" with a database guarantee, adds no dependency, and keeps ids non-guessable, which matters for Phase 04's unlisted videos.

**Decision:** B (Separate random 11-char base64url `public_id`)

---

## TD-14: Media Delivery for Streaming and Download

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Playback must start without downloading the whole file, which requires HTTP range requests (`206 Partial Content`). The C4 diagram has the frontend streaming directly from object storage, and `next-frontend-config-base/TD-03` anticipates presigned storage URLs for video payloads. Download needs the same bytes with `Content-Disposition: attachment`. Anonymous users can watch (project-plan §1); public/unlisted visibility arrives in Phase 04/05. Depends on TD-05 and TD-13.

**Options:**

### Option A: Presigned GET URLs served by MinIO
- The API authorizes the request and returns (or redirects `302` to) a short-lived presigned GET URL; MinIO answers range requests with `206`. Download uses the same mechanism with `response-content-disposition=attachment` signed into the URL.
- **Pros:** Video bytes never pass through the API; range/206 handled by the storage server; one mechanism for both capabilities. Matches the C4 diagram.
- **Cons:** URLs expire — the expiry must exceed realistic playback sessions or the player must refresh the URL. Range handling is not implemented by the project, so it is verified end-to-end rather than unit-tested.

### Option B: API streaming proxy with Range support
- `GET /videos/{id}/stream` parses `Range`, fetches the byte range from MinIO and pipes it with `206`; download is the same endpoint with `attachment`.
- **Pros:** Stable URLs; authorization on every byte range; full control of headers.
- **Cons:** Every byte of every playback flows through the API — the CPU/network load the phase forbids for uploads moves to playback. Contradicts the C4 diagram.

### Option C: HLS adaptive streaming
- The worker transcodes each video into HLS renditions and segments; the player fetches playlists and segments.
- **Pros:** Adaptive bitrate and faster start on slow networks.
- **Cons:** Transcoding a 10GB file is far heavier than metadata extraction, multiplies storage (project-plan §4 cost concern), and download still needs the original. Beyond the phase's capabilities.

**Recommendation:** **Option A** — streaming and download come from the storage server's native range support with no bytes through the API, exactly as the architecture diagram draws it. Only `ready` videos are deliverable in this phase; visibility rules are added in Phase 04/05.

**Decision:** A (Presigned GET URLs served by MinIO)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-4): streaming, download and thumbnail are available to any visitor, including anonymous ones, only for videos in `ready`; videos in `draft`, `processing` or `failed` answer 404 on these routes. Phase 04 restricts access by visibility. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-8): delivery goes through stable public API routes — `GET /videos/{public_id}/stream`, `/download` and `/thumbnail` — that answer `302` to a presigned GET URL signed at request time (download signed with `ResponseContentDisposition: attachment`); the API never proxies bytes, and non-`ready` videos answer 404 per AMB-4. Delivery URLs share one expiry, configurable through an environment variable validated by the Joi schema, default 6h, so HTTP range requests (seek) keep working across a whole playback session. Rationale: scope clarified by the user in /plan-resolve.

---

## TD-15: Testing Strategy for Storage, Queue and Worker (including 10GB evidence)

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Serviço de processamento em segundo plano (filas)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The phase must be exercised by tests against real storage, queue and worker in Compose. The project's testing guide (`testing-guide-nestjs-project/references/external-systems.md`) still describes object storage as "local filesystem in tests", which conflicts with that requirement. A real 10 GiB upload in an automated suite costs a transient ~10 GiB write to the MinIO volume and an estimated few minutes per run (to be measured during implementation; the development host has ~85 GB free). Tests run inside the `nestjs-api` container on the shared dev database with `--runInBand`; presigned URLs used by tests are consumed from inside Docker, so tests sign with the internal endpoint (TD-05).

**Options:**

### Option A: Real Compose services in integration and e2e, small generated fixtures, 10GB proven by limits + manual script
- Integration and e2e tests talk to the real MinIO, queue and FFmpeg in the image. Fixtures are short videos generated with FFmpeg's test sources. Multipart tests upload 2–3 real 5 MiB parts, including an interrupted-and-resumed upload. The 10GB support is proven by tests of the size rules at the 10 GiB boundary (part count, rejection of 10 GiB + 1 byte) plus a documented manual script that uploads a sparse 10 GiB file in the human test.
- **Pros:** Tests exercise the actual protocols (presign, multipart, range, job delivery). The 10GB claim is backed by automated boundary tests and one real end-to-end run.
- **Cons:** Slower suites; tests depend on the Compose services being up. Contradicts the current testing guide until it is updated.

### Option B: Testcontainers per test run
- Each suite starts its own MinIO and queue containers via Testcontainers.
- **Pros:** Hermetic tests independent of the running Compose stack.
- **Cons:** Needs Docker access from inside the `nestjs-api` container (Docker-in-Docker or socket mount). Diverges from how the project already tests PostgreSQL (shared Compose service).

### Option C: Local-filesystem storage adapter and in-memory queue in tests; real services only in e2e
- Follows the current testing guide: integration tests use a filesystem adapter and in-memory queue; only e2e hits MinIO and the queue.
- **Pros:** Fast unit/integration tests; aligned with the existing guide text.
- **Cons:** Presigning, multipart and range behavior are never tested below e2e. Weakens the "exercised by real infrastructure" requirement.

### Option D: Option A with the 10 GiB upload automated in the e2e suite
- Same as Option A, but the manual script is replaced by an e2e test in `npm run test:e2e` that uploads a real 10 GiB object: the payload is generated in memory as a stream (no 10 GiB fixture on disk), sent as 160 parts of 64 MiB to presigned part URLs with bounded concurrency, completed through the API, and checked by asserting the stored object size and the video status transition. The payload is not a valid video, so the job ends in `failed` as invalid media, which also exercises the terminal-failure path (TD-09). The object is deleted in teardown.
- **Pros:** Every full run of the suite (and therefore every Definition of Done check) proves the 10 GiB path end to end; no manual step.
- **Cons:** Adds minutes to `test:e2e` and needs ~10 GiB of free disk for the MinIO volume during the run; the test needs a larger per-test timeout.

**Recommendation:** **Option D** — it keeps Option A's real-infrastructure coverage and removes the only manual step, so the 10 GiB claim is re-proven automatically in every development cycle; updating the testing guide's storage section is tracked as a separate task.

**Decision:** D (Option A with the 10 GiB upload automated in the e2e suite)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | BullMQ on Valkey (new Compose service) | A |
| TD-02 | Backend | Video Worker Runtime | Same codebase, separate entrypoint and Compose service | A |
| TD-03 | Repo-wide | MinIO Distribution in Docker Compose | Chainguard MinIO image pinned by digest | B |
| TD-04 | Backend | S3 Client Library | AWS SDK v3 (client-s3 + s3-request-presigner) | A |
| TD-05 | Cross-layer | Storage Layout and Endpoints | Single private bucket, per-video prefixes, internal + public endpoints | A |
| TD-06 | Cross-layer | Upload Protocol for Files up to 10GB | S3 multipart with presigned part URLs | A |
| TD-07 | Cross-layer | Draft Pre-registration and Processing Trigger | Single init call + API-driven completion | A |
| TD-08 | Cross-layer | Video Status Lifecycle Model | Single status `draft → processing → ready \| failed` | A |
| TD-09 | Backend | Processing Failure Handling and Abandoned Uploads | Bounded retries, terminal failure, idempotent processing, stale-draft cleanup | A |
| TD-10 | Backend | FFmpeg Integration | System FFmpeg (Debian) + spawn wrapper | A |
| TD-11 | Backend | How the Worker Reads the Original File | FFmpeg reads presigned URL via HTTP ranges | A |
| TD-12 | Backend | Thumbnail Frame Selection and Format | Single frame at 10% of duration, JPEG 1280 px | A |
| TD-13 | Cross-layer | Unique Short Video Identifier for the URL | Separate random 11-char base64url id | B |
| TD-14 | Cross-layer | Media Delivery for Streaming and Download | Presigned GET URLs served by MinIO | A |
| TD-15 | Backend | Testing Strategy for Storage, Queue and Worker | Real Compose services + generated fixtures + automated 10 GiB e2e upload | D |
