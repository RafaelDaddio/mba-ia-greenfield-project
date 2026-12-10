# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 2/13 completed

### SI-03.1 — Infra: storage, fila e FFmpeg no Compose + configuração
- **Status:** completed
- **Tests:** 13 passing (`src/config/env.validation.integration-spec.ts`); `tsc --noEmit` exit 0; eslint clean on touched files
- **Observations:**
  - Images pinned: `valkey/valkey:9.2`, `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (still the newest release tag on 2026-12-10), `pgsty/mc:RELEASE.2026-12-07T07-00-00Z`.
  - MinIO root credentials are interpolated in `compose.yaml` from `S3_ACCESS_KEY`/`S3_SECRET_KEY` of `nestjs-project/.env` (single source for API and storage); `docker compose` fails fast with a message when either key is missing. The MinIO healthcheck uses `curl` against `/minio/health/ready` (the image ships `curl`).
  - Compose-level checks verified on the real stack: `valkey` and `minio` healthy, `minio-init` exited 0 and is idempotent on rerun, bucket `streamtube` private (`mc anonymous get` → `private`; anonymous GET → 403), `ffmpeg`/`ffprobe` 5.1.9 (Debian bookworm) exit 0 inside `nestjs-api`.
  - Local `nestjs-project/.env` (gitignored) received the new storage/queue keys; it still lacks `MAIL_FROM`, which was already noted as a separate task.

### SI-03.2 — Implementar o serviço de armazenamento (S3/MinIO)
- **Status:** completed
- **Tests:** 8 passing (`src/storage/storage.module.spec.ts`, `src/storage/storage.service.integration-spec.ts` against real MinIO); `tsc --noEmit` exit 0; eslint clean on `src/storage`
- **Observations:**
  - Installed `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` at `^3.1189.0`; `library-refs.md` recorded 3.1188.0 (same 3.x line, no API difference for the commands used). `NoSuchUpload` detection follows the SDK error-handling guide (match on `error.name`), checked via context7.
  - `listParts` takes an optional `maxPartsPerPage` so the integration test can force pagination with 3 parts; production callers omit it (server default of 1000 per page).
  - The integration test points `S3_PUBLIC_ENDPOINT` at `S3_ENDPOINT` for the round-trip cases (public part URLs must be reachable from inside Docker) and keeps a separate block with the real public endpoint to assert host and `X-Amz-Expires`.
  - `StorageService.onModuleDestroy` destroys both S3 clients so test modules close without open handles.

### SI-03.3 — Criar a entidade Video e a migration da tabela `videos`
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.4 — Endpoint POST /videos (rascunho + início do upload)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.5 — Endpoint POST /videos/{public_id}/upload/parts (assinatura de partes)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.6 — Endpoint POST /videos/{public_id}/upload/complete (conclusão + enfileiramento)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.7 — Endpoints GET /videos/{public_id} e GET /channels/me/videos (leitura do dono)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.8 — Implementar o wrapper de FFmpeg/ffprobe
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.9 — Criar o worker de processamento (`video-worker`)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.10 — Implementar a limpeza de rascunhos abandonados
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.11 — Endpoints públicos de entrega: stream, download e thumbnail
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.12 — Pipeline ponta a ponta e upload automatizado de 10 GiB
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.13 — Documentar vídeos no CLAUDE.md, README e OpenAPI
- **Status:** pending
- **Tests:** —
- **Observations:** none
