---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-05T08:44:15-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-10T14:02:55-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-05T08:44:15-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-05T08:44:15-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-05T08:44:15-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-05T08:44:15-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-05T08:44:15-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

> Depende de: Fase 01, Fase 02

Upload de arquivos grandes sem travar o sistema, processamento automático do vídeo e geração de URL única.

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified._
**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.
**Affected subprojects:** _None explicitly mentioned in the Phase 03 section of `docs/project-plan.md`._
**Deferred subprojects:** _None._
**Sequencing notes:** "> Depende de: Fase 01, Fase 02" (dependency only; no deferred-pass or ordering notes within the phase).

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta — "Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha." (Depende de: Fase 01)
- **Phase 04:** Gerenciamento de Vídeos e Canal — "> Depende de: Fase02, Fase 03"

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | decided | A (BullMQ on Valkey — new Compose service) | `bullmq@^6.x`, `@nestjs/bullmq@^12.x` |
| phase-03-videos/TD-02 | phase | Backend | Video Worker Runtime | decided | A (Same codebase, separate entrypoint and `video-worker` Compose service) | — |
| phase-03-videos/TD-03 | phase | Repo-wide | MinIO Distribution in Docker Compose | decided | B (Community fork `pgsty/minio`, pinned by release tag) | — |
|     └─ Last revision: 2026-12-10 — Decision diverges from the Recommendation: Option B is adopted — the community… | | | | | | |
| phase-03-videos/TD-04 | phase | Backend | S3 Client Library | decided | A (AWS SDK v3) | `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x` |
| phase-03-videos/TD-05 | phase | Cross-layer | Storage Layout and Endpoints | decided | A (Single private bucket, per-video prefixes, internal + public endpoints) | — |
| phase-03-videos/TD-06 | phase | Cross-layer | Upload Protocol for Files up to 10GB | decided | A (S3 multipart upload with presigned part URLs) | — |
|     └─ Last revision: 2026-12-10 — Scope clarification (validation AMB-1): "sem impacto na performance" is verified… | | | | | | |
| phase-03-videos/TD-07 | phase | Cross-layer | Draft Pre-registration and Processing Trigger | decided | A (Single init call + API-driven completion) | — |
|     └─ Last revision: 2026-12-10 — Scope clarification (validation AMB-7): draft creation accepts only declared… | | | | | | |
| phase-03-videos/TD-08 | phase | Cross-layer | Video Status Lifecycle Model | decided | A (Single status column `draft → processing → ready \| failed`) | — |
|     └─ Last revision: 2026-12-10 — Scope clarification (validation AMB-5): the cycle also has the edge `draft →… | | | | | | |
| phase-03-videos/TD-09 | phase | Backend | Processing Failure Handling and Abandoned Uploads | decided | A (Bounded retries, terminal failure, idempotent processing, stale-draft cleanup) | — |
|     └─ Last revision: 2026-12-10 — Scope clarification (validation AMB-7): ffprobe in the worker is the… | | | | | | |
| phase-03-videos/TD-10 | phase | Backend | FFmpeg Integration | decided | A (Debian FFmpeg + thin `child_process.spawn` wrapper) | `ffmpeg` (Debian bookworm apt package 5.1.x; system binary providing ffmpeg and ffprobe) |
|     └─ Last revision: 2026-12-10 — Scope clarification (validation AMB-3): the metadata persisted from ffprobe are… | | | | | | |
| phase-03-videos/TD-11 | phase | Backend | How the Worker Reads the Original File | decided | A (FFmpeg reads a presigned GET URL via HTTP range requests) | — |
| phase-03-videos/TD-12 | phase | Backend | Thumbnail Frame Selection and Format | decided | A (Single frame at 10% of duration, JPEG 1280 px wide) | — |
| phase-03-videos/TD-13 | phase | Cross-layer | Unique Short Video Identifier for the URL | decided | B (Separate random 11-char base64url `public_id`) | — |
| phase-03-videos/TD-14 | phase | Cross-layer | Media Delivery for Streaming and Download | decided | A (Presigned GET URLs served by MinIO) | — |
|     └─ Last revision: 2026-12-10 — Scope clarification (validation AMB-8): delivery goes through stable public API… | | | | | | |
| phase-03-videos/TD-15 | phase | Backend | Testing Strategy for Storage, Queue and Worker (incl. 10GB …) | decided | D (Option A with the 10 GiB upload automated in the e2e suite) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03, phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-09, phase-03-videos/TD-15 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-02, phase-03-videos/TD-15 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-06, phase-03-videos/TD-15 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-09 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-09, phase-03-videos/TD-10, phase-03-videos/TD-11, phase-03-videos/TD-15 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-11, phase-03-videos/TD-12, phase-03-videos/TD-15 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-13 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-14 |
| Download do vídeo pelo usuário | phase-03-videos/TD-14 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** gives the phase retries, backoff and crash recovery out of the box through the official Nest module, and keeps the queue as a distinct Compose service as the architecture diagram and scope require. Valkey is recommended over Redis only for its permissive BSD license; BullMQ treats both identically, so the choice of image does not affect application code.
**Libraries:** `bullmq@^6.x`, `@nestjs/bullmq@^12.x`

### phase-03-videos/TD-02

**Recommendation:** the separate container keeps processing off the API as the diagram and the non-blocking requirement demand, while a shared codebase avoids duplicating the videos domain and its tests.
**Libraries:** —

### phase-03-videos/TD-03

**Recommendation:** it is MinIO built from upstream source by a vendor that patches CVEs, which keeps the project literally on "MinIO" while avoiding an abandoned image. The missing healthcheck is covered by the bucket-bootstrap container (TD-05), which retries until MinIO answers. Option B is a reasonable alternative if versioned tags and the web console matter more than vendor backing.
**Libraries:** —

**Revisions:**
- 2026-12-10 — Decision diverges from the Recommendation: Option B is adopted — the community fork `pgsty/minio`, pinned by an explicit release tag (the newest at implementation time; research observed `RELEASE.2026-08-04T00-00-00Z`), with the bundled web console. Rationale: user choice in /plan-resolve — a versioned, human-readable tag and the console were preferred over a `latest`-only image pinned by digest.

### phase-03-videos/TD-04

**Recommendation:** presigned multipart is the core of the upload strategy (TD-06) and is a first-class operation there, and staying on the plain S3 API keeps the storage swappable.
**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

### phase-03-videos/TD-05

**Recommendation:** one private bucket keyed by video id is enough for this phase and keeps a single access model (presigned URLs, TD-14); per-type buckets or public thumbnails can be introduced when Phase 04/05 define visibility and caching needs. Storage cost stays bounded because only the original and one thumbnail are stored per video (no transcoded copies — see TD-14).
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** it is the only option where no application server carries the video bytes, and resumability comes from the storage protocol. Suggested parameters: maximum size 10 GiB (10 × 2³⁰ bytes) declared at init and verified at completion; fixed part size of 64 MiB (160 parts for 10 GiB, well under 10,000); part URLs signed in batches on demand with a 1h expiry; resume window bounded by MinIO's 24h stale-upload expiry.
**Libraries:** —

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-1): "sem impacto na performance" is verified structurally and by measurement — the API never receives video bytes (only control calls: draft/multipart init, part-URL signing, completion), and the automated 10 GiB e2e upload (TD-15 Option D) asserts that a regular API endpoint keeps responding while the upload is in progress. Rationale: scope clarified by the user in /plan-resolve.

### phase-03-videos/TD-07

**Recommendation:** the draft is created atomically with the upload start, exactly as the capability states, and completion stays inside the API where the status lifecycle (TD-08) and the 10GB check (TD-06) live. Draft title defaults to the original filename without extension.
**Libraries:** —

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-2): draft creation receives file name, size and content type, with an optional title that defaults to the file name without extension. Phase 03 delivers: create draft + start upload, sign part URLs, complete upload, get one of the caller's own videos (status and URLs), and list the caller's own channel videos. Editing and deleting videos remain in Phase 04. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-6): listing the caller's own channel videos uses offset pagination — query `page` (1-based) and `limit` (default 20, maximum 100), ordered newest first (`created_at` desc) — and returns `items` plus `total`. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-7): draft creation accepts only declared content types matching `video/*`, rejecting others with a 400 domain error before any upload starts; the declared type is a first filter only, and the real media validation is ffprobe in the worker (TD-09). Rationale: scope clarified by the user in /plan-resolve.

### phase-03-videos/TD-08

**Recommendation:** the four states are exactly the cycle required by the phase, and keeping publication out of this column leaves Phase 04 free to model "rascunho → publicação" as its own field.
**Libraries:** —

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-5): the cycle also has the edge `draft → failed`, taken only by the stale-draft cleanup (TD-09) with `failure_reason = upload_expired`; allowed transitions are `draft → processing`, `draft → failed`, `processing → ready`, `processing → failed`. Rationale: scope clarified by the user in /plan-resolve.

### phase-03-videos/TD-09

**Recommendation:** automatic retries cover the transient failures that would otherwise force a 10GB re-upload, `UnrecoverableError` prevents pointless retries on broken files, and the cleanup job keeps storage cost aligned with the resume window. Manual reprocessing (Option C) can be added when a product need appears.
**Libraries:** —

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-5): the periodic cleanup selects videos still in `draft` 24h after creation (aligned with TD-06's resume window), aborts their multipart upload in storage and moves them to `failed` with `failure_reason = upload_expired`; the row is kept, so the owner sees the expired upload when listing their videos. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-7): ffprobe in the worker is the authoritative media check — a file with no video stream, or that ffprobe cannot decode, is a terminal failure (`UnrecoverableError`, no retries) that moves the video to `failed`; only transient errors (storage, network, process crash) are retried. Rationale: scope clarified by the user in /plan-resolve.

### phase-03-videos/TD-10

**Recommendation:** the OS package keeps FFmpeg patched with the base image, avoids a deprecated wrapper, and the spawn wrapper is small enough to unit-test.
**Libraries:** `ffmpeg` (Debian bookworm apt package 5.1.x; system binary providing ffmpeg and ffprobe)

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-3): the metadata persisted from ffprobe are typed columns — duration, width, height, video codec, audio codec (nullable when there is no audio stream), container format and size in bytes; no raw ffprobe JSON is stored. Rationale: scope clarified by the user in /plan-resolve.

### phase-03-videos/TD-11

**Recommendation:** it reads only the bytes FFmpeg needs and handles every MP4 layout without provisioning disk for 10GB files.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** constant, predictable cost on 10GB files and a simple, testable rule; Phase 04's custom thumbnail covers the cases where the automatic frame is poor.
**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** it satisfies both "curta" and "única" with a database guarantee, adds no dependency, and keeps ids non-guessable, which matters for Phase 04's unlisted videos.
**Libraries:** —

### phase-03-videos/TD-14

**Recommendation:** streaming and download come from the storage server's native range support with no bytes through the API, exactly as the architecture diagram draws it. Only `ready` videos are deliverable in this phase; visibility rules are added in Phase 04/05.
**Libraries:** —

**Revisions:**
- 2026-12-10 — Scope clarification (validation AMB-4): streaming, download and thumbnail are available to any visitor, including anonymous ones, only for videos in `ready`; videos in `draft`, `processing` or `failed` answer 404 on these routes. Phase 04 restricts access by visibility. Rationale: scope clarified by the user in /plan-resolve.
- 2026-12-10 — Scope clarification (validation AMB-8): delivery goes through stable public API routes — `GET /videos/{public_id}/stream`, `/download` and `/thumbnail` — that answer `302` to a presigned GET URL signed at request time (download signed with `ResponseContentDisposition: attachment`); the API never proxies bytes, and non-`ready` videos answer 404 per AMB-4. Delivery URLs share one expiry, configurable through an environment variable validated by the Joi schema, default 6h, so HTTP range requests (seek) keep working across a whole playback session. Rationale: scope clarified by the user in /plan-resolve.

### phase-03-videos/TD-15

**Recommendation:** it keeps Option A's real-infrastructure coverage and removes the only manual step, so the 10 GiB claim is re-proven automatically in every development cycle; updating the testing guide's storage section is tracked as a separate task.
**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).

**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.

**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.

**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.

**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.

**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.

**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.

**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** **Option A (`@nestjs/swagger`)** — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.

**Libraries:** @nestjs/swagger

**Revisions:**

- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** **Option C (Ambos)** — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** **Option B (Apenas em dev/staging)** — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## UI Inventory

_No screen inventory — UI↔API sync deferred. Run /screen-inventory phase-03-videos and then rerun /plan-context phase-03-videos to activate UI checks._

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

_Source: `testing-guide-nestjs-project` § 3 Feature Implementation Checklist._

### next-frontend

_Not in scope for this phase — the frontend for video upload, playback and download belongs to a later slice (see the subprojects note in `docs/decisions/technical-decisions-phase-03-videos.md`)._
