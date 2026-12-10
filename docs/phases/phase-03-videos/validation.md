---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-10T14:04:32-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-10T14:02:55-03:00"
issues:
  - id: AMB-6
    status: resolved
    summary: "Own-videos list (added by AMB-2) has no pagination, page size or sort order"
    resolved_by: phase-03-videos/TD-07
  - id: AMB-7
    status: resolved
    summary: "Accepted content types at upload init and handling of non-video files"
    resolved_by: phase-03-videos/TD-07
  - id: AMB-8
    status: resolved
    summary: "Delivery URLs for stream/download/thumbnail: exposure shape and expiry"
    resolved_by: phase-03-videos/TD-14
  - id: AMB-5
    status: resolved
    summary: "Stale-draft cleanup outcome and its status transition are unspecified"
    resolved_by: phase-03-videos/TD-09
  - id: AMB-1
    status: resolved
    summary: "'Sem impacto na performance' (upload 10GB) has no verifiable criterion"
    resolved_by: phase-03-videos/TD-06
  - id: AMB-2
    status: resolved
    summary: "Draft pre-registration: input fields and Phase 03/04 management boundary"
    resolved_by: phase-03-videos/TD-07
  - id: AMB-3
    status: resolved
    summary: "'Metadados' extracted by processing are not enumerated"
    resolved_by: phase-03-videos/TD-10
  - id: AMB-4
    status: resolved
    summary: "Who may stream/download in Phase 03, before Phase 04 visibility exists"
    resolved_by: phase-03-videos/TD-14
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — Message Queue Technology"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — Video Worker Runtime"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — MinIO Distribution in Docker Compose"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — S3 Client Library"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — Storage Layout and Endpoints"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — Upload Protocol for Files up to 10GB"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — Draft Pre-registration and Processing Trigger"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — Video Status Lifecycle Model"
    resolved_by: phase-03-videos/TD-08
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — Processing Failure Handling and Abandoned Uploads"
    resolved_by: phase-03-videos/TD-09
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — FFmpeg Integration"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — How the Worker Reads the Original File"
    resolved_by: phase-03-videos/TD-11
  - id: OQ-12
    status: resolved
    summary: "TD-12 pending — Thumbnail Frame Selection and Format"
    resolved_by: phase-03-videos/TD-12
  - id: OQ-13
    status: resolved
    summary: "TD-13 pending — Unique Short Video Identifier for the URL"
    resolved_by: phase-03-videos/TD-13
  - id: OQ-14
    status: resolved
    summary: "TD-14 pending — Media Delivery for Streaming and Download"
    resolved_by: phase-03-videos/TD-14
  - id: OQ-15
    status: resolved
    summary: "TD-15 pending — Testing Strategy for Storage, Queue and Worker"
    resolved_by: phase-03-videos/TD-15
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **AMB-1** _(resolved_by phase-03-videos/TD-06)_ — 'Sem impacto na performance' (upload 10GB) has no verifiable criterion. Clarified: structural (the API never receives video bytes) + measured (the automated 10 GiB e2e upload asserts a regular API endpoint keeps responding); recorded as a Revisions entry on TD-06.
- **AMB-2** _(resolved_by phase-03-videos/TD-07)_ — Draft pre-registration: input fields and Phase 03/04 management boundary. Clarified: file name, size, content type and optional title (defaults to file name without extension); Phase 03 delivers create+start, sign parts, complete, get own video, list own channel videos; edit/delete stay in Phase 04. Recorded as a Revisions entry on TD-07.
- **AMB-3** _(resolved_by phase-03-videos/TD-10)_ — 'Metadados' extracted by processing are not enumerated. Clarified: typed columns — duration, width, height, video codec, audio codec (nullable), container format, size in bytes; no raw ffprobe JSON. Recorded as a Revisions entry on TD-10.
- **AMB-4** _(resolved_by phase-03-videos/TD-14)_ — Who may stream/download in Phase 03, before Phase 04 visibility exists. Clarified: any visitor, including anonymous, for `ready` videos only; other statuses answer 404; Phase 04 restricts by visibility. Recorded as a Revisions entry on TD-14.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 pending — Message Queue Technology. Decided: A (BullMQ on Valkey — new Compose service).
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 pending — Video Worker Runtime. Decided: A (Same codebase, separate entrypoint and `video-worker` Compose service).
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 pending — MinIO Distribution in Docker Compose. Decided: B (Community fork `pgsty/minio`, pinned by release tag); divergence from the Recommendation recorded as a Revisions entry.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 pending — S3 Client Library. Decided: A (AWS SDK v3).
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 pending — Storage Layout and Endpoints. Decided: A (Single private bucket, per-video prefixes, internal + public endpoints).
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 pending — Upload Protocol for Files up to 10GB. Decided: A (S3 multipart upload with presigned part URLs).
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 pending — Draft Pre-registration and Processing Trigger. Decided: A (Single init call + API-driven completion).
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 pending — Video Status Lifecycle Model. Decided: A (Single status column `draft → processing → ready | failed`).
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 pending — Processing Failure Handling and Abandoned Uploads. Decided: A (Bounded retries, terminal failure, idempotent processing, stale-draft cleanup).
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 pending — FFmpeg Integration. Decided: A (Debian FFmpeg + thin `child_process.spawn` wrapper).
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 pending — How the Worker Reads the Original File. Decided: A (FFmpeg reads a presigned GET URL via HTTP range requests).
- **OQ-12** _(resolved_by phase-03-videos/TD-12)_ — TD-12 pending — Thumbnail Frame Selection and Format. Decided: A (Single frame at 10% of duration, JPEG 1280 px wide).
- **OQ-13** _(resolved_by phase-03-videos/TD-13)_ — TD-13 pending — Unique Short Video Identifier for the URL. Decided: B (Separate random 11-char base64url `public_id`).
- **OQ-14** _(resolved_by phase-03-videos/TD-14)_ — TD-14 pending — Media Delivery for Streaming and Download. Decided: A (Presigned GET URLs served by MinIO).
- **OQ-15** _(resolved_by phase-03-videos/TD-15)_ — TD-15 pending — Testing Strategy for Storage, Queue and Worker. Decided: D (Option A with the 10 GiB upload automated in the e2e suite).
- **AMB-5** _(resolved_by phase-03-videos/TD-09)_ — Stale-draft cleanup outcome and its status transition are unspecified. Clarified: drafts still in `draft` 24h after creation have their multipart upload aborted and move to `failed` with `failure_reason = upload_expired` (row kept). Recorded as Revisions entries on TD-09 (cleanup behavior) and TD-08 (new `draft → failed` edge).
- **AMB-6** _(resolved_by phase-03-videos/TD-07)_ — Own-videos list (added by AMB-2) has no pagination, page size or sort order. Clarified: offset pagination (`page` 1-based, `limit` default 20 / max 100), newest first, response `items` + `total`. Recorded as a Revisions entry on TD-07.
- **AMB-7** _(resolved_by phase-03-videos/TD-07)_ — Accepted content types at upload init and handling of non-video files. Clarified: init accepts only declared `video/*` (400 domain error otherwise); ffprobe in the worker is authoritative and a non-decodable file / no video stream is a terminal `failed` without retries. Recorded as Revisions entries on TD-07 (init validation) and TD-09 (failure classification).
- **AMB-8** _(resolved_by phase-03-videos/TD-14)_ — Delivery URLs for stream/download/thumbnail: exposure shape and expiry. Clarified: stable public API routes answer `302` to a presigned GET URL signed per request (download with `attachment` disposition); one expiry for all delivery URLs, env-configurable (Joi-validated), default 6h. Recorded as a Revisions entry on TD-14.
