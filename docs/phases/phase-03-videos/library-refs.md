---
libs:
  "bullmq":
    version: "^6.x (npm latest 6.7.13 on 2026-12-10)"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-10T13:18:37-03:00"
  "@nestjs/bullmq":
    version: "^12.x (npm latest 12.0.2; peers: @nestjs/common|core ^10 || ^11 || ^12, bullmq ^3 || ^4 || ^5 || ^6)"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-10T13:18:37-03:00"
  "@aws-sdk/client-s3":
    version: "^3.x (npm latest 3.1188.0)"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-10T13:18:37-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.x (npm latest 3.1188.0)"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-10T13:18:37-03:00"
  "ffmpeg":
    version: "5.1.x (Debian 12 bookworm apt package; API image base is Debian 12.13)"
    context7_id: "/websites/ffmpeg_ffmpeg-all"
    fetched_at: "2026-12-10T13:18:37-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-10T14:02:55-03:00"
---

# Library References — Phase 03 (phase-03-videos)

Distilled from Context7 for the surfaces this phase uses. Each section names the TD that introduces the library and flags any mismatch between the documentation served and the version that will be installed.

### bullmq

_Introduced by `phase-03-videos/TD-01` (queue) and used by `TD-09` (retries, terminal failure, cleanup scheduler)._

**Version note:** Context7 has no index pinned to 6.7.13 and served the current (master) documentation. The APIs below are stable across 5.x/6.x, but verify each against the installed version's typings during implementation.

- **Retries with exponential backoff** — set per job (or as `defaultJobOptions` on the queue):
  ```typescript
  await queue.add('process-video', data, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
  });
  ```
  Without `attempts` a failed job is not retried (default `attempts` is 1); without `backoff` it is retried immediately.
- **Idempotent enqueue via `jobId`** — `jobId` overrides the generated id and must be unique; "if you attempt to add a job with an id that already exists, it will not be added." This is what makes `jobId = videoId` (TD-09) safe against double completion calls.
- **Terminal failure** — throwing `UnrecoverableError` (exported from `bullmq`) moves the job to the failed set without retries, overriding `attempts`. Use for invalid media (TD-09).
- **Connections** — blocking connections used by `Worker` and `QueueEvents` force `maxRetriesPerRequest: null`; without explicit options BullMQ connects to `127.0.0.1:6379`, so the Compose service name (`valkey`) must always be passed (Docker networking rule in `CLAUDE.md`).
- **Periodic jobs (stale-draft cleanup, TD-09)** — job schedulers:
  ```typescript
  await queue.upsertJobScheduler(
    'stale-draft-cleanup',
    { every: 60 * 60 * 1000 },
    { name: 'cleanup-stale-drafts', data: {}, opts: {} },
  );
  ```
  `upsertJobScheduler` is idempotent by scheduler id, so it can run at every worker start.
- **Job retention** — `removeOnComplete` / `removeOnFail` accept `true`, a count, or `{ age (seconds), count, limit }`; removal is lazy (happens when a job completes or fails).
- **Graceful shutdown** — `await worker.close()` waits for active jobs (no built-in timeout); hook it to `SIGTERM`/`SIGINT` in the worker entrypoint to minimise stalled jobs. Jobs that exceed the grace period become stalled and are retried by stalled-job detection.

### @nestjs/bullmq

_Introduced by `phase-03-videos/TD-01`; hosts the worker in `TD-02` (same codebase, separate entrypoint)._

**Version note:** the NestJS docs site (`/nestjs/docs.nestjs.com`) shows a `BullModule.forRootAsync` example with a `redis:` key — that is the legacy `@nestjs/bull` (Bull v3) shape. The package repository (`/nestjs/bull`, which contains `@nestjs/bullmq`) shows the correct BullMQ shape with `connection:`. Use the repository form.

- **Root registration with config injection** (`connection`, not `redis`):
  ```typescript
  BullModule.forRootAsync({
    inject: [queueConfig.KEY],
    useFactory: (config: ConfigType<typeof queueConfig>) => ({
      connection: { host: config.host, port: config.port },
    }),
  });
  ```
  (The project convention injects a `registerAs` factory via `ConfigType` — see context.md `## Inherited Conventions`.)
- **Queue registration** — `BullModule.registerQueue({ name, defaultJobOptions })` or `registerQueueAsync({ name, useFactory, inject })`; the DI token is `BullQueue_${name}`, injected with `@InjectQueue(name)`. `RegisterQueueOptions` also accepts `prefix`, `limiter`, `forceDisconnectOnShutdown` (default `false`); `sharedConnection` is deprecated.
- **Consumer** — a class decorated with `@Processor('<queue>')` that `extends WorkerHost` and implements `async process(job: Job<T>)`. Worker events via `@OnWorkerEvent('active' | 'completed' | 'failed' …)` inside the same class; queue-wide events via a `@QueueEventsListener` class extending `QueueEventsHost`.
- **Worker process (TD-02)** — the processor must be registered only in the worker's module graph so the API process does not consume jobs; the worker boots with `NestFactory.createApplicationContext(WorkerModule)` (no HTTP listener).

### @aws-sdk/client-s3

_Introduced by `phase-03-videos/TD-04`; carries the layout of `TD-05`, the multipart protocol of `TD-06`/`TD-07`, and the worker writes of `TD-12`._

**Version note:** Context7 serves the monorepo `main` branch; the commands used here are long-stable in 3.x.

- **Client for MinIO** — custom `endpoint` plus `forcePathStyle: true` (bucket in the path, not the hostname), explicit `region` and `credentials`:
  ```typescript
  const client = new S3Client({
    endpoint: 'http://minio:9000',
    forcePathStyle: true,
    region: 'us-east-1',
    credentials: { accessKeyId, secretAccessKey },
  });
  ```
  Two clients are needed (TD-05): one with the internal endpoint for server-side calls and for URLs consumed inside Docker, one with the public endpoint used only to presign URLs for the browser — the SigV4 signature covers the host.
- **Multipart sequence (TD-06/TD-07)** — `CreateMultipartUploadCommand` → (client uploads parts to presigned `UploadPartCommand` URLs) → `ListPartsCommand` (paginated, max 1000 parts per page; follow `NextPartNumberMarker`) → `CompleteMultipartUploadCommand` with `{ PartNumber, ETag }` pairs. `AbortMultipartUploadCommand` discards an upload.
- **ETag and CORS** — the SDK itself errors with "Missing Bucket CORS configuration for ETag header?" when an UploadPart response lacks `ETag`; browser uploads need the bucket/server CORS to expose `ETag`. Because the API reads ETags via `ListParts` (TD-07), the client is not required to collect them, but the frontend slice will still need CORS for the PUT requests.
- **GetObject response overrides** — `ResponseContentDisposition` / `ResponseContentType` (query `response-content-disposition`, …) are honoured only on signed requests (presigned URL or Authorization header): this is how download (`attachment; filename=…`) is served without proxying bytes (TD-14).
- **Streams** — a `GetObject` `Body` is an `SdkStream` that must be consumed or destroyed to free the socket (`transformToByteArray()`, pipe, or `.destroy()`); `ContentLength` is on the output. `PutObjectCommand` accepts a `Buffer` or stream body (thumbnail upload, TD-12).

### @aws-sdk/s3-request-presigner

_Introduced by `phase-03-videos/TD-04`; used by `TD-06` (part URLs), `TD-11` (worker read URL) and `TD-14` (stream/download URLs)._

- `getSignedUrl(client, command, { expiresIn })` presigns any command — `UploadPartCommand` (with `Bucket`, `Key`, `UploadId`, `PartNumber`) or `GetObjectCommand`. `expiresIn` is in seconds and **defaults to 900** when omitted, so every call must set it explicitly (1 h for parts per TD-06; the streaming URL lifetime must cover a viewing session).
- The host used to sign must be the host that will consume the URL: sign with the public-endpoint client for the browser and with the internal-endpoint client for the worker and for tests running inside Docker (TD-05, TD-15).

### ffmpeg

_Introduced by `phase-03-videos/TD-10`; read strategy `TD-11`, thumbnail `TD-12`, metadata fields per the TD-10 revision (AMB-3)._

**Version note:** Context7 serves the current `ffmpeg-all` manual, while the image installs Debian bookworm's 5.1.x. The options below exist in 5.1; confirm with `ffmpeg -h` / `ffprobe -h` inside the worker image during implementation. The ffprobe JSON field names were **not** returned by Context7 in this fetch (only the writer list: `default, compact, csv, flat, ini, json, xml`) — verify them against real `ffprobe -of json` output of the generated fixtures before coding the parser.

- **Input seeking** — `-ss <position>` before `-i` seeks the input to the closest seek point before `position`, then (when transcoding, `-accurate_seek` default) decodes and discards up to the exact time. This is the cheap way to grab the frame at 10% of the duration (TD-12) without decoding from the start.
- **Single image** — `-frames:v 1` with an image output (`-f image2` or a `.jpg` name) writes exactly one frame.
- **Scaling** — `scale=1280:-2` keeps the aspect ratio and makes the computed height divisible by 2 (if one dimension is `-n`, the other is derived and rounded to a multiple of `n`).
- **HTTP input (TD-11)** — the `http` protocol's `seekable` option (default `-1`, autodetect) lets ffmpeg/ffprobe seek inside a presigned URL with range requests instead of downloading the whole object (verified earlier in this phase's research).
