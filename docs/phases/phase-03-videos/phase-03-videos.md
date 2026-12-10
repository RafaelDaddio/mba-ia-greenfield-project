---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-10T14:04:32-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-10T14:04:32-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-10T14:02:55-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Deliver large-file video upload (up to 10GB, never through the API) with automatic draft pre-registration, background processing on a real storage + queue + worker stack (duration and metadata extraction, thumbnail from a frame), a unique URL per video, and streaming plus download of processed videos.

---

## Step Implementations

### SI-03.1 — Infra: storage, fila e FFmpeg no Compose + configuração

**Description:** Sobe a infraestrutura real exigida pela fase (Valkey, MinIO com bucket privado, FFmpeg na imagem) e as variáveis de ambiente validadas que o restante das SIs consome.

**Technical actions:**

1. Adicionar ao `nestjs-project/compose.yaml` o serviço `valkey` (imagem `valkey/valkey` fixada em tag major.minor, healthcheck `valkey-cli ping`) (per `phase-03-videos/TD-01`).
2. Adicionar ao `compose.yaml` o serviço `minio` (imagem `pgsty/minio` fixada na release tag mais recente no momento da implementação — a pesquisa observou `RELEASE.2026-08-04T00-00-00Z` —, portas `9000` API e `9001` console, volume nomeado `minio-data`, credenciais `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`) e o container de bootstrap `minio-init` (cliente `mc` fixado por tag) que espera o MinIO responder e cria o bucket privado `S3_BUCKET` de forma idempotente (per `phase-03-videos/TD-03`, `phase-03-videos/TD-05`); `nestjs-api` passa a depender de `valkey` (healthy) e `minio-init` (`service_completed_successfully`).
3. Instalar `ffmpeg` (pacote Debian bookworm, fornece `ffmpeg` e `ffprobe`) no `Dockerfile.dev` (per `phase-03-videos/TD-10`).
4. Adicionar ao `src/config/env.validation.ts` e ao `.env.example`: `S3_ENDPOINT` (default `http://minio:9000`), `S3_PUBLIC_ENDPOINT` (default `http://localhost:9000`), `S3_REGION` (default `us-east-1`), `S3_ACCESS_KEY` (required), `S3_SECRET_KEY` (required), `S3_BUCKET` (default `streamtube`), `QUEUE_HOST` (default `valkey`), `QUEUE_PORT` (default `6379`), `MEDIA_URL_EXPIRATION_SECONDS` (integer ≥ 1, default `21600`) (per `phase-03-videos/TD-05`, `phase-03-videos/TD-14` AMB-8; Joi per `phase-01-configuracao-base/TD-02`).
5. Criar `src/config/storage.config.ts` e `src/config/queue.config.ts` com `registerAs('storage', …)` / `registerAs('queue', …)` e carregá-los no `ConfigModule.forRoot` do `AppModule` (per `phase-01-configuracao-base/TD-03`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: novas chaves obrigatórias e defaults (`S3_*`, `QUEUE_*`, `MEDIA_URL_EXPIRATION_SECONDS`) | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` deixa `valkey` e `minio` em `running (healthy)` e `minio-init` em `exited (0)`.
- Após o bootstrap, o bucket `S3_BUCKET` existe no MinIO e não tem política de leitura pública.
- `docker compose exec nestjs-api ffprobe -version` e `ffmpeg -version` retornam código 0.
- Iniciar a aplicação sem `S3_ACCESS_KEY` ou `S3_SECRET_KEY` falha na validação de ambiente; sem as demais chaves novas, a aplicação sobe com os defaults acima.

---

### SI-03.2 — Implementar o serviço de armazenamento (S3/MinIO)

**Description:** Encapsula todas as operações de storage num `StorageModule` próprio, com os dois clientes S3 (interno e público) que o upload, o worker e a entrega usam.

**Technical actions:**

1. Instalar `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner`; criar `src/storage/storage.module.ts` com dois providers `S3Client` a partir do `storageConfig` — interno (`S3_ENDPOINT`) e público (`S3_PUBLIC_ENDPOINT`) —, ambos com `forcePathStyle: true`, `region` e `credentials` explícitos (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`).
2. Criar `src/storage/storage.service.ts` — multipart: `createMultipartUpload(key, contentType)` → `UploadId`; `presignUploadPart(key, uploadId, partNumber, expiresInSeconds)` assinado com o cliente **público**; `listParts(key, uploadId)` seguindo `NextPartNumberMarker` até o fim; `completeMultipartUpload(key, uploadId, parts)`; `abortMultipartUpload(key, uploadId)` tratando `NoSuchUpload` como sucesso (per `phase-03-videos/TD-06`).
3. Em `StorageService` — objetos: `presignGetObject(key, { client: 'public' | 'internal', expiresInSeconds, contentDisposition? })` (sempre com `expiresIn` explícito, nunca o default de 900 s) e `putObject(key, body, contentType)` (per `phase-03-videos/TD-11`, `phase-03-videos/TD-14`).
4. Exportar `StorageService` pelo `StorageModule` (consumido pelo `VideosModule` e pelo worker).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration (MinIO real): multipart completo com 2 partes (5 MiB + resto), `listParts` paginado, `abort` idempotente, `putObject` + `presignGetObject` interno legível por `fetch`, host da URL pública igual a `S3_PUBLIC_ENDPOINT` | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilação do módulo com `ConfigModule` | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 — MinIO, bucket e `storageConfig` precisam existir.

**Acceptance criteria:**

- Um upload multipart de 2 partes enviado por URLs pré-assinadas e concluído resulta em um objeto no bucket com o tamanho igual à soma das partes.
- `abortMultipartUpload` sobre um upload já abortado ou inexistente não lança erro.
- Uma URL de `presignGetObject` com `client: 'public'` tem o host de `S3_PUBLIC_ENDPOINT` e `X-Amz-Expires` igual ao valor pedido.
- Uma URL de `presignGetObject` com `contentDisposition` devolve o header `Content-Disposition` correspondente ao ser baixada.

---

### SI-03.3 — Criar a entidade Video e a migration da tabela `videos`

**Description:** Materializa o Data Model da fase — a tabela `videos` vinculada ao canal, com os campos mínimos do enunciado e os metadados tipados.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` conforme `### Data Model → Video` — enums `videos_status_enum` e `videos_failure_reason_enum`, `size_bytes` `bigint` com transformer para `number`, `@ManyToOne(() => Channel)` com `@JoinColumn({ name: 'channel_id' })`, índices declarados (per `phase-03-videos/TD-08`, `phase-03-videos/TD-10`, `phase-03-videos/TD-13`).
2. Gerar a migration `CreateVideos` com `npm run migration:generate` e revisar o SQL (tipos enum, tabela, FK para `channels`, unique em `public_id`, índices compostos) e o `down()`.
3. Atualizar `src/database/migrations.integration-spec.ts`: `MANAGED_ENUM_TYPES` passa a incluir os dois enums novos, a lista esperada de tabelas inclui `videos`, a contagem de migrations aplicadas passa a 3 e o teste de revert verifica que a última migration remove `videos`.
4. Incluir `DELETE FROM "videos"` em `cleanAllTables` (`src/test/create-test-data-source.ts`) antes de `channels`.
5. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e registrá-lo no `AppModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unique `public_id`, default `status = draft`, `failure_reason` nulo por padrão, FK para canal inexistente rejeitada, `size_bytes` de 10 GiB lido como `number` | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: aplica 3 migrations, cria `videos`, revert remove `videos` | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação do módulo | `src/videos/videos.module.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Após `npm run migration:run`, a tabela `videos` existe com todas as colunas de `### Data Model → Video` e a FK `channel_id → channels.id`.
- Inserir dois vídeos com o mesmo `public_id` viola a constraint unique.
- Um vídeo inserido sem `status` é persistido como `draft`, com `failure_reason` nulo.
- Inserir um vídeo com `channel_id` inexistente viola a FK.
- `npm run migration:revert` remove a tabela `videos` e os dois tipos enum.

---

### SI-03.4 — Endpoint POST /videos (rascunho + início do upload)

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-create.plan.md`
**Authorization:** Authenticated (cria no canal do próprio usuário) — per `### Authorization Matrix`

**Description:** Pré-cadastra o vídeo como rascunho no mesmo instante em que o upload multipart começa, devolvendo o `public_id` e o plano de partes.

**Technical actions:**

1. Criar `src/videos/videos.constants.ts` (`MAX_VIDEO_SIZE_BYTES = 10737418240`, `PART_SIZE_BYTES = 67108864`, `PART_URL_EXPIRATION_SECONDS = 3600`) e `src/videos/public-id.util.ts` — gera 11 caracteres base64url a partir de `crypto.randomBytes(8)`; o serviço repete a inserção com um novo valor em caso de violação unique em `public_id` (per `phase-03-videos/TD-06`, `phase-03-videos/TD-13`).
2. Adicionar `ChannelsService.findByUserId(userId)` (o `ChannelsModule` continua dono da leitura de canais) e importar `ChannelsModule` + `StorageModule` no `VideosModule`.
3. Criar `VideosService.createDraft(userId, dto)` — valida `content_type` com prefixo `video/` (`UNSUPPORTED_CONTENT_TYPE`) e `size_bytes ≤ MAX_VIDEO_SIZE_BYTES` (`VIDEO_TOO_LARGE`); gera o `id` (uuid) na aplicação para montar `storage_key = videos/{id}/original`; chama `createMultipartUpload` e só então insere a linha `draft` com `upload_id`; `title` = `dto.title` ou `file_name` sem extensão (per `phase-03-videos/TD-07` AMB-2/AMB-7).
4. Criar `UnsupportedContentTypeException` e `VideoTooLargeException` em `src/common/exceptions/domain.exception.ts` (per `### Error Catalog`; envelope per `phase-02-auth/TD-07`); criar `CreateVideoDto`, `VideoResponseDto`, `CreateVideoResponseDto` e o mapper `toVideoResponse(video)` (URLs `null` fora de `ready`) conforme `### API Contracts → VideoResponse` e `POST /videos`.
5. Criar `src/videos/videos.controller.ts` (`@Controller('videos')`, `@SkipThrottle()`, `@ApiTags('videos')`, `@ApiBearerAuth`) com `POST /videos` → 201 e decorators explícitos `@ApiOperation` / `@ApiBody` / `@ApiResponse` para 201, 400 e 401 (per `openapi-docs-nestjs/TD-01`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.createDraft` | Unit: content type fora de `video/*`, tamanho acima de 10 GiB, título default sem extensão, `part_count` (exato e com resto) — repositório e storage mockados | `src/videos/videos.service.spec.ts` |
| `VideosService.createDraft` | Integration (Postgres + MinIO reais): linha `draft` com `upload_id` válido no MinIO, `storage_key` com o `id`, canal do usuário | `src/videos/videos.service.integration-spec.ts` |
| `generatePublicId` | Unit: 11 caracteres no alfabeto base64url | `src/videos/public-id.util.spec.ts` |
| `ChannelsService.findByUserId` | Integration: retorna o canal do usuário | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.2 — `StorageService.createMultipartUpload`; SI-03.3 — entidade `Video` e `VideosModule`.

**Acceptance criteria:**

- `POST /videos` com `{ file_name: "aula.mp4", size_bytes: 150000000, content_type: "video/mp4" }` retorna `201` com `status: "draft"`, `title: "aula"`, `public_id` de 11 caracteres e `upload: { part_size_bytes: 67108864, part_count: 3 }`.
- `POST /videos` com `content_type: "image/png"` retorna `400` com `error: "UNSUPPORTED_CONTENT_TYPE"` e nenhuma linha é criada.
- `POST /videos` com `size_bytes: 10737418241` retorna `400` com `error: "VIDEO_TOO_LARGE"`.
- `POST /videos` sem `file_name` retorna `400` de validação.
- `POST /videos` sem token retorna `401`.
- Após um `201`, existe um upload multipart aberto no MinIO para `videos/{id}/original`.

---

### SI-03.5 — Endpoint POST /videos/{public_id}/upload/parts (assinatura de partes)

**Route:** POST /videos/{public_id}/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** Owner (não-dono → 404) — per `### Authorization Matrix`

**Description:** Entrega ao dono do rascunho, sob demanda e em lotes, as URLs pré-assinadas para enviar as partes direto ao storage, sem bytes de vídeo passando pela API.

**Technical actions:**

1. Criar `VideosService.findOwnedByPublicId(userId, publicId)` — busca pelo `public_id` restrita ao canal do usuário; ausente ou de outro canal → `VIDEO_NOT_FOUND` (reutilizado por SI-03.6 e SI-03.7).
2. Criar `VideosService.signUploadParts(userId, publicId, partNumbers)` — exige `status = draft` (`VIDEO_NOT_IN_DRAFT`), cada número ≤ `part_count` calculado de `size_bytes` (`PART_NUMBER_OUT_OF_RANGE`), assina cada parte com `StorageService.presignUploadPart` (cliente público, `PART_URL_EXPIRATION_SECONDS`) (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`).
3. Criar `VideoNotFoundException`, `VideoNotInDraftException` e `PartNumberOutOfRangeException` (per `### Error Catalog`).
4. Criar `SignUploadPartsDto` (`part_numbers`: array de 1 a 100 inteiros únicos ≥ 1) e `SignUploadPartsResponseDto` (`parts[]`, `expires_in_seconds`) conforme `### API Contracts`.
5. Adicionar a rota ao `VideosController` com `@ApiParam('public_id')` e `@ApiResponse` para 200, 400, 401, 404 e 409.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.signUploadParts` | Unit: status diferente de `draft`, parte acima de `part_count`, lote válido — storage mockado | `src/videos/videos.service.spec.ts` |
| `VideosService.findOwnedByPublicId` | Integration: vídeo de outro canal e `public_id` inexistente → `VIDEO_NOT_FOUND`; vídeo próprio retornado | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — rascunho com `upload_id` e `VideosController`.

**Acceptance criteria:**

- `POST /videos/{public_id}/upload/parts` com `{ part_numbers: [1, 2] }` do dono de um rascunho retorna `200` com duas entradas `{ part_number, url }` e `expires_in_seconds: 3600`.
- Um `PUT` dos bytes da parte em cada `url` retornada é aceito pelo storage (status `200`).
- O mesmo pedido feito por outro usuário autenticado retorna `404` com `error: "VIDEO_NOT_FOUND"`.
- `part_numbers: [4]` para um vídeo com `part_count = 3` retorna `400` com `error: "PART_NUMBER_OUT_OF_RANGE"`.
- O pedido sobre um vídeo em `processing` retorna `409` com `error: "VIDEO_NOT_IN_DRAFT"`.
- `part_numbers: []` ou com 101 itens retorna `400` de validação.

---

### SI-03.6 — Endpoint POST /videos/{public_id}/upload/complete (conclusão + enfileiramento)

**Route:** POST /videos/{public_id}/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Owner (não-dono → 404) — per `### Authorization Matrix`

**Description:** Fecha o upload no storage, confere integridade e tamanho, e dispara o processamento assíncrono pela fila real — a fronteira entre o upload e o worker.

**Technical actions:**

1. Instalar `bullmq` e `@nestjs/bullmq`; criar `src/queue/queue.module.ts` com `BullModule.forRootAsync({ inject: [queueConfig.KEY], useFactory: … ({ connection: { host, port } }) })` (chave `connection`, nunca `redis`) e `src/queue/queue.constants.ts` com os nomes `video-processing` / `process-video` / `video-cleanup` / `cleanup-stale-drafts` / `stale-draft-cleanup` e as opções de job de `### Events/Messages` (`attempts: 3`, backoff exponencial de 5000 ms, retenção por idade) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-09`).
2. No `VideosModule`, importar `QueueModule` e `BullModule.registerQueue({ name: 'video-processing' })` — só produtor; nenhum processor é registrado no grafo da API (per `phase-03-videos/TD-02`).
3. Criar `VideosService.completeUpload(userId, publicId)` — `findOwnedByPublicId`; exige `draft` (`VIDEO_NOT_IN_DRAFT`); `listParts` e confere as partes `1..part_count` (`UPLOAD_INCOMPLETE`) e a soma dos tamanhos igual a `size_bytes` (`UPLOAD_SIZE_MISMATCH`); `completeMultipartUpload` com os pares `{ PartNumber, ETag }` lidos; transição condicional `draft → processing` com `upload_id = null` (quem perde a corrida recebe `VIDEO_NOT_IN_DRAFT`); `queue.add('process-video', { videoId }, { jobId: videoId, … })` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`).
4. Criar `UploadIncompleteException` e `UploadSizeMismatchException` (per `### Error Catalog`).
5. Adicionar a rota ao `VideosController` com `@HttpCode(202)` e `@ApiResponse` para 202, 401, 404 e 409.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.completeUpload` | Unit: status diferente de `draft`, parte faltando, soma de tamanhos diferente, transição perdida na corrida, sucesso enfileira com `jobId = videoId` — storage, repositório e fila mockados | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration (Postgres + MinIO + Valkey reais): partes enviadas → objeto completo no bucket, vídeo em `processing`, job `process-video` presente na fila com `jobId = videoId` e payload `{ videoId }` | `src/videos/videos.service.integration-spec.ts` |
| `QueueModule` | Unit: compilação do módulo com `queueConfig` | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.5 — partes enviadas por URL pré-assinada; SI-03.1 — Valkey e `queueConfig`.

**Acceptance criteria:**

- `POST /videos/{public_id}/upload/complete` após enviar todas as partes retorna `202` com `status: "processing"`, e o objeto `videos/{id}/original` existe no bucket com `size_bytes` bytes.
- A conclusão bem-sucedida deixa um job `process-video` na fila `video-processing` com `jobId` igual ao `id` do vídeo e payload `{ videoId }`.
- A conclusão com uma parte faltando retorna `409` com `error: "UPLOAD_INCOMPLETE"` e o vídeo continua em `draft`.
- A conclusão com partes cuja soma difere de `size_bytes` retorna `409` com `error: "UPLOAD_SIZE_MISMATCH"` e o vídeo continua em `draft`.
- Uma segunda chamada de conclusão retorna `409` com `error: "VIDEO_NOT_IN_DRAFT"` e não cria um segundo job.
- A chamada feita por outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`.

---

### SI-03.7 — Endpoints GET /videos/{public_id} e GET /channels/me/videos (leitura do dono)

**Route:** GET /videos/{public_id}, GET /channels/me/videos
**Test Specs:** see `nestjs-project/specs/videos-owner-read.plan.md`
**Authorization:** Owner / Authenticated (somente o próprio canal) — per `### Authorization Matrix`

**Description:** Permite ao dono acompanhar o ciclo de status de um vídeo e listar os vídeos do próprio canal, inclusive rascunhos expirados e falhas.

**Technical actions:**

1. Criar `VideosService.getOwned(userId, publicId)` sobre `findOwnedByPublicId` e `VideosService.listOwn(userId, page, limit)` — `findAndCount` filtrando `channel_id` do canal do usuário, `order: { created_at: 'DESC' }`, `skip = (page - 1) * limit`, `take = limit` (per `phase-03-videos/TD-07` AMB-6).
2. Criar `ListMyVideosQueryDto` (`page` inteiro ≥ 1, default 1; `limit` inteiro 1–100, default 20; conversão de query string para número) e `ListVideosResponseDto` (`items`, `total`) conforme `### API Contracts`.
3. Adicionar `GET /videos/{public_id}` ao `VideosController` (200, 401, 404).
4. Criar `src/videos/channel-videos.controller.ts` (`@Controller('channels/me/videos')`, `@SkipThrottle()`, `@ApiTags('videos')`) com o `GET` da listagem (200, 400, 401) e registrá-lo no `VideosModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.listOwn` | Integration: ordem `created_at` desc, paginação (`page`/`limit`), `total` correto, vídeos de outro canal ausentes, vídeos em todos os status presentes | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — vídeos criados e `VideoResponseDto`.

**Acceptance criteria:**

- `GET /videos/{public_id}` do dono retorna `200` com o `VideoResponse` e `stream_url`, `download_url` e `thumbnail_url` nulos enquanto o vídeo não está `ready`.
- `GET /videos/{public_id}` de um vídeo `ready` retorna as três URLs nos caminhos `/videos/{public_id}/stream`, `/download` e `/thumbnail`.
- `GET /videos/{public_id}` feito por outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`.
- `GET /channels/me/videos` com 25 vídeos próprios retorna `items` com 20 vídeos (mais recente primeiro) e `total: 25`; `?page=2` retorna os 5 restantes.
- `GET /channels/me/videos?limit=101` retorna `400` de validação.
- `GET /channels/me/videos` nunca inclui vídeos de outro canal.

---

### SI-03.8 — Implementar o wrapper de FFmpeg/ffprobe

**Description:** Isola as chamadas ao binário do sistema num `MediaModule` pequeno e testável, que lê o vídeo por URL (range requests) e classifica falhas de mídia inválida versus falhas transitórias.

**Technical actions:**

1. Criar `src/media/media-probe.service.ts` — `probe(url)` executa `ffprobe -v error -print_format json -show_format -show_streams <url>` via `child_process.spawn` (sem shell, argumentos em array) e converte a saída em `MediaInfo` tipado (`duration_seconds`, `width`, `height`, `video_codec`, `audio_codec | null`, `container_format`); os nomes de campo do JSON são conferidos contra a saída real do ffprobe dos fixtures antes de codificar o parser (per `phase-03-videos/TD-10` AMB-3, `phase-03-videos/TD-11`).
2. Em `media-probe.service.ts`, criar `extractThumbnail(url, atSeconds)` — `ffmpeg -ss <atSeconds> -i <url> -frames:v 1 -vf scale=1280:-2 -f image2 -c:v mjpeg pipe:1`, retornando o JPEG em `Buffer` (per `phase-03-videos/TD-12`).
3. Classificar falhas: arquivo sem stream de vídeo, ou ffprobe saindo com erro de dados inválidos (`Invalid data found when processing input`), → `InvalidMediaError`; qualquer outra falha (processo ausente, erro HTTP/rede, código de saída inesperado) → erro transitório comum (per `phase-03-videos/TD-09` AMB-7).
4. Criar `src/media/media.module.ts` exportando o serviço, e o helper de teste `src/test/video-fixtures.ts`, que gera fixtures pequenos com `ffmpeg -f lavfi` (vídeo com áudio, vídeo sem áudio) e um arquivo inválido (bytes aleatórios).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Parser de `MediaInfo` | Unit: JSON real de ffprobe com e sem stream de áudio, sem stream de vídeo → `InvalidMediaError` | `src/media/media-probe.service.spec.ts` |
| `MediaProbeService` | Integration (ffmpeg real + MinIO real): `probe` e `extractThumbnail` sobre URL pré-assinada interna de fixtures gerados; JPEG com 1280 px de largura; arquivo inválido → `InvalidMediaError` | `src/media/media-probe.service.integration-spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg na imagem; SI-03.2 — `putObject` / `presignGetObject` para servir os fixtures nos testes.

**Acceptance criteria:**

- `probe` sobre a URL de um MP4 de 3 s com áudio retorna `duration_seconds ≈ 3`, largura, altura, `video_codec`, `audio_codec` e `container_format` não nulos.
- `probe` sobre um vídeo sem áudio retorna `audio_codec: null`.
- `probe` sobre um arquivo de bytes aleatórios lança `InvalidMediaError`.
- `extractThumbnail` retorna um JPEG válido com 1280 px de largura e altura par, preservando a proporção.

---

### SI-03.9 — Criar o worker de processamento (`video-worker`)

**Description:** Entrega o container separado que consome a fila e leva cada vídeo de `processing` a `ready` (metadados + thumbnail) ou `failed`, sem nenhum processamento rodar no processo da API.

**Technical actions:**

1. Criar `src/video-processing/video-processing.service.ts` — `process(videoId)`: ignora se o vídeo não está em `processing` (idempotência); assina um `GetObject` **interno** do original; `probe`; grava `duration_seconds`, `width`, `height`, `video_codec`, `audio_codec`, `container_format`; extrai o frame em 10% da duração, faz `putObject` em `videos/{id}/thumbnail.jpg` (`image/jpeg`); grava `thumbnail_key` e faz a transição condicional `processing → ready`. Em `InvalidMediaError`: transição `processing → failed` com `failure_reason = invalid_media` e lança `UnrecoverableError` (per `phase-03-videos/TD-09` AMB-7, `phase-03-videos/TD-11`, `phase-03-videos/TD-12`).
2. Criar `src/video-processing/video-processing.processor.ts` — `@Processor('video-processing')` estendendo `WorkerHost`, `process(job)` delega ao serviço; `@OnWorkerEvent('failed')` faz a transição `processing → failed` com `failure_reason = processing_failed` quando `job.attemptsMade >= job.opts.attempts` (per `phase-03-videos/TD-09`).
3. Criar `src/worker/worker.module.ts` (`ConfigModule` + `TypeOrmModule` com a mesma `databaseConfig`, `QueueModule`, `registerQueue` de `video-processing`, `StorageModule`, `MediaModule`, `VideoProcessingModule`) e `src/worker/main.ts` com `NestFactory.createApplicationContext(WorkerModule)` + `enableShutdownHooks()` (o `worker.close()` do `@nestjs/bullmq` roda no `SIGTERM`/`SIGINT`) (per `phase-03-videos/TD-02`).
4. Adicionar os scripts `start:worker` (`node dist/worker/main`) e `start:worker:dev` (`nest start --watch --entryFile worker/main`) ao `package.json`.
5. Adicionar ao `compose.yaml` o serviço `video-worker` (mesmo build `Dockerfile.dev`, volume do código, comando `npm run start:worker:dev`, `depends_on` de `db`, `valkey` e `minio-init`, sem porta publicada) (per `phase-03-videos/TD-02`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Integration (Postgres + MinIO + ffmpeg reais): fixture válido → `ready` com metadados e thumbnail JPEG no bucket; fixture sem áudio → `audio_codec` nulo; arquivo inválido → `failed`/`invalid_media` + `UnrecoverableError`; vídeo já `ready` → nenhuma alteração | `src/video-processing/video-processing.service.integration-spec.ts` |
| `VideoProcessingProcessor` (evento `failed`) | Unit: última tentativa esgotada → `processing_failed`; tentativa intermediária → nenhuma transição | `src/video-processing/video-processing.processor.spec.ts` |
| `WorkerModule` | Unit: compilação do grafo do worker; `VideosController` e `ChannelVideosController` ausentes | `src/worker/worker.module.spec.ts` |

**Dependencies:** SI-03.6 — `QueueModule` e o job `process-video`; SI-03.8 — `MediaModule`.

**Acceptance criteria:**

- `docker compose up -d` deixa `video-worker` em `running` sem expor porta HTTP.
- Um vídeo válido concluído via `POST /videos/{public_id}/upload/complete` chega a `status: "ready"` com `duration_seconds`, `width`, `height`, `video_codec` e `container_format` preenchidos e `thumbnail_key` apontando para um JPEG de 1280 px de largura no bucket.
- Um arquivo que não é vídeo chega a `status: "failed"` com `failure_reason: "invalid_media"` sem novas tentativas do job.
- Um erro transitório na última das 3 tentativas deixa o vídeo em `status: "failed"` com `failure_reason: "processing_failed"`.
- Reprocessar um job de um vídeo já `ready` não altera a linha nem o thumbnail.
- Com o `video-worker` parado, um vídeo concluído permanece em `processing` e o job continua aguardando na fila — a API nunca consome jobs.

---

### SI-03.10 — Implementar a limpeza de rascunhos abandonados

**Description:** Fecha o ciclo dos uploads que nunca terminaram: após 24h o rascunho vira `failed`/`upload_expired` e o multipart é descartado no storage, mantendo o custo de armazenamento alinhado à janela de retomada.

**Technical actions:**

1. Criar `src/video-processing/video-cleanup.service.ts` — `cleanupStaleDrafts(now)`: seleciona vídeos em `draft` com `created_at` anterior a `now - 24h`; para cada um, `abortMultipartUpload` (upload já inexistente não é erro), depois transição condicional `draft → failed` com `failure_reason = upload_expired` e `upload_id = null`; a linha é mantida (per `phase-03-videos/TD-09` AMB-5, `phase-03-videos/TD-08` AMB-5).
2. Criar `src/video-processing/video-cleanup.processor.ts` — `@Processor('video-cleanup')` que delega ao serviço; registrar a fila `video-cleanup` e o processor no `WorkerModule`.
3. No bootstrap do worker (`OnApplicationBootstrap`), chamar `queue.upsertJobScheduler('stale-draft-cleanup', { every: 3600000 }, { name: 'cleanup-stale-drafts', data: {} })` (idempotente por id do scheduler) (per `phase-03-videos/TD-09`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoCleanupService` | Integration (Postgres + MinIO reais): rascunho de 25h → `failed`/`upload_expired` e multipart abortado no MinIO; rascunho de 1h intacto; vídeo em `processing` antigo intacto; segunda execução sem efeito | `src/video-processing/video-cleanup.service.integration-spec.ts` |
| Agendamento | Integration (Valkey real): após o bootstrap do worker, `getJobSchedulers()` da fila `video-cleanup` contém `stale-draft-cleanup` com intervalo de 1h, uma única vez mesmo após dois bootstraps | `src/worker/worker.module.integration-spec.ts` |

**Dependencies:** SI-03.9 — `WorkerModule`; SI-03.2 — `abortMultipartUpload`.

**Acceptance criteria:**

- Um vídeo em `draft` criado há mais de 24h, após uma execução da limpeza, aparece em `GET /channels/me/videos` com `status: "failed"` e `failure_reason: "upload_expired"`.
- Após a limpeza, o upload multipart desse vídeo não existe mais no MinIO.
- Um rascunho com menos de 24h e vídeos em `processing` ou `ready` não são alterados.
- Executar a limpeza duas vezes seguidas produz o mesmo estado que uma execução.
- Com o `video-worker` em execução, a fila `video-cleanup` tem exatamente um scheduler `stale-draft-cleanup` com intervalo de 3600000 ms.

---

### SI-03.11 — Endpoints públicos de entrega: stream, download e thumbnail

**Route:** GET /videos/{public_id}/stream, GET /videos/{public_id}/download, GET /videos/{public_id}/thumbnail
**Test Specs:** see `nestjs-project/specs/videos-delivery.plan.md`
**Authorization:** Anonymous (somente vídeos `ready`) — per `### Authorization Matrix`

**Description:** Expõe a URL única de cada vídeo para reprodução por streaming, download e thumbnail, redirecionando ao storage com URL pré-assinada — a API nunca repassa bytes.

**Technical actions:**

1. Criar `VideosService.getDeliveryUrl(publicId, kind: 'stream' | 'download' | 'thumbnail')` — busca por `public_id` com `status = ready` (senão `VIDEO_NOT_FOUND`); assina `GetObject` com o cliente **público** e `expiresIn = MEDIA_URL_EXPIRATION_SECONDS`; `download` usa `contentDisposition = attachment`; `thumbnail` assina `thumbnail_key` (per `phase-03-videos/TD-14` AMB-4/AMB-8, `phase-03-videos/TD-05`).
2. Criar `src/videos/content-disposition.util.ts` — monta `attachment; filename="<ascii>"; filename*=UTF-8''<percent-encoded>` a partir de `original_filename` (RFC 6266), neutralizando aspas e quebras de linha.
3. Criar `src/videos/video-delivery.controller.ts` (`@Controller('videos')`, `@Public()`, `@SkipThrottle()`, `@ApiTags('videos')`) com as três rotas `GET` respondendo `302` com `Location` igual à URL assinada e `@ApiResponse` para 302 e 404 (per `openapi-docs-nestjs/TD-01`); registrá-lo no `VideosModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `buildContentDisposition` | Unit: nome ASCII, nome com acentos, nome com aspas e quebra de linha | `src/videos/content-disposition.util.spec.ts` |
| `VideosService.getDeliveryUrl` | Integration (Postgres + MinIO reais): vídeo `ready` → URL com host de `S3_PUBLIC_ENDPOINT` e `X-Amz-Expires=21600`; `download` com `response-content-disposition`; vídeo `draft`/`processing`/`failed` e `public_id` inexistente → `VIDEO_NOT_FOUND` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — `VideosModule` e entidade com `public_id`; SI-03.2 — `presignGetObject` com cliente público.

**Acceptance criteria:**

- `GET /videos/{public_id}/stream` sem token, para um vídeo `ready`, retorna `302` com `Location` no host de `S3_PUBLIC_ENDPOINT` e `X-Amz-Expires=21600`.
- Seguindo o `Location` do stream com `Range: bytes=0-1023`, o storage responde `206` com 1024 bytes.
- `GET /videos/{public_id}/download` retorna `302`, e o `Location` devolve `Content-Disposition: attachment` com o nome original do arquivo.
- `GET /videos/{public_id}/thumbnail` retorna `302`, e o `Location` devolve `Content-Type: image/jpeg`.
- As três rotas, para um vídeo em `draft`, `processing` ou `failed`, ou um `public_id` inexistente, retornam `404` com `error: "VIDEO_NOT_FOUND"`.
- Com `MEDIA_URL_EXPIRATION_SECONDS=600`, o `Location` traz `X-Amz-Expires=600`.

---

### SI-03.12 — Pipeline ponta a ponta e upload automatizado de 10 GiB

**Description:** Prova, a cada ciclo de desenvolvimento e sem passo manual, o fluxo completo sobre a infraestrutura real (API → MinIO → Valkey → worker) e a capacidade de 10 GiB sem impacto na API.

**Technical actions:**

1. Criar `test/helpers/videos.ts` — usuário confirmado + login (padrão de `test/auth.e2e-spec.ts`), envio das partes por `PUT` nas URLs pré-assinadas gerando os bytes por parte com um buffer de 64 MiB reutilizado (nunca 10 GiB em memória), e polling de `GET /videos/{public_id}` até um status alvo; antes do bootstrap do app, o processo de e2e sobrescreve `S3_PUBLIC_ENDPOINT` com `S3_ENDPOINT` para que as URLs assinadas sejam alcançáveis de dentro do Docker (a asserção de host público fica no teste de integração da SI-03.11) (per `phase-03-videos/TD-05`, `phase-03-videos/TD-15`).
2. Criar `test/videos-pipeline.e2e-spec.ts` — com o `video-worker` real do Compose: fixture válido gerado por `ffmpeg -f lavfi` percorre rascunho → partes → conclusão → `ready`; segue o `302` de stream com `Range`, de download e de thumbnail; arquivo inválido termina em `failed`/`invalid_media` (per `phase-03-videos/TD-15`).
3. Criar `test/videos-10gib.e2e-spec.ts` — `POST /videos` com `size_bytes: 10737418240`, envio das 160 partes em streaming enquanto um laço paralelo chama `GET /` (endpoint regular da API) e registra status e latência; conclusão com `202`; espera `failed`/`invalid_media` (bytes gerados não são vídeo) e então remove o objeto de 10 GiB do bucket no `afterAll` (per `phase-03-videos/TD-06` AMB-1, `phase-03-videos/TD-15`).
4. Ajustar `package.json`/`test/jest-e2e.json`: `test:e2e` passa a rodar com `--runInBand` (as suítes compartilham o banco) e as duas suítes novas definem timeout próprio compatível com o upload de 10 GiB.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Pipeline completo (API + MinIO + Valkey + `video-worker`) | E2E: ciclo `draft → processing → ready`, stream com range, download, thumbnail, mídia inválida | `test/videos-pipeline.e2e-spec.ts` |
| Upload de 10 GiB | E2E: 160 partes, API responsiva durante o upload, conclusão `202` | `test/videos-10gib.e2e-spec.ts` |

**Dependencies:** SI-03.7 — polling por `GET /videos/{public_id}`; SI-03.9 — `video-worker`; SI-03.11 — rotas de entrega.

**Acceptance criteria:**

- O upload de 10737418240 bytes em 160 partes de 64 MiB termina com `POST /videos/{public_id}/upload/complete` retornando `202`, e o objeto no bucket tem exatamente 10737418240 bytes.
- Durante todo o upload de 10 GiB, cada chamada a `GET /` retorna `200` em menos de 2 s.
- Um fixture de vídeo válido chega a `status: "ready"` em até 2 minutos após a conclusão, com thumbnail e metadados preenchidos.
- Após o teste de 10 GiB, o objeto de 10 GiB não permanece no bucket.
- `npm run test:e2e` executa as suítes em série (`--runInBand`).

---

### SI-03.13 — Documentar vídeos no CLAUDE.md, README e OpenAPI

**Description:** Alinha a documentação ao código que passou a existir — exigência do enunciado — e regenera o contrato OpenAPI commitado com os endpoints novos.

**Technical actions:**

1. Atualizar `CLAUDE.md` da raiz: Message Queue deixa de ser `TBD` e passa a BullMQ sobre Valkey; o container Video Worker passa a ser o serviço `video-worker` (mesmo codebase) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`).
2. Atualizar `nestjs-project/CLAUDE.md`: lista de serviços (`valkey`, `minio`, `minio-init`, `video-worker`), verificações de prontidão (`valkey-cli ping`, healthcheck do MinIO, logs do worker), seção de vídeos (fluxo de upload multipart, ciclo de status, worker, variáveis `S3_*` / `QUEUE_*` / `MEDIA_URL_EXPIRATION_SECONDS`, `start:worker:dev`) e o `--runInBand` já presente no `test:e2e`.
3. Atualizar o `README` com a funcionalidade de vídeos e os serviços novos, em terceira pessoa e descrevendo só o que existe.
4. Regenerar `nestjs-project/openapi.json` com `npm run openapi:export` e conferir que contém os 8 endpoints de vídeo (per `openapi-docs-nestjs/TD-02`).

**Tests:** _(empty — documentation only; OpenAPI coverage is asserted by the existing `src/openapi-export.integration-spec.ts`)_

**Dependencies:** SI-03.12 — documentação escrita depois que todo o código e os testes existem.

**Acceptance criteria:**

- O `CLAUDE.md` da raiz não menciona mais `Message Queue (TBD)` e cita BullMQ/Valkey e o serviço `video-worker`.
- Os serviços listados no `nestjs-project/CLAUDE.md` são exatamente os serviços de `compose.yaml`.
- Toda variável de ambiente nova do `env.validation.ts` aparece no `.env.example` e no `nestjs-project/CLAUDE.md`.
- `nestjs-project/openapi.json` contém `POST /videos`, as rotas `upload/parts` e `upload/complete`, `GET /videos/{public_id}`, `GET /channels/me/videos` e as três rotas de entrega.

---

## Technical Specifications

### Data Model

#### Video (table `videos`)

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated (`uuid_generate_v4()`); internal identifier, also the storage prefix and the queue `jobId` |
| public_id | varchar(11) | unique, not null — random 11-char base64url (`[A-Za-z0-9_-]{11}`), generated by the API at draft creation; the unique URL identifier *(per phase-03-videos/TD-13)* |
| channel_id | uuid | not null, FK → `channels.id` (owner) |
| title | varchar(255) | not null — request `title`, or `original_filename` without its extension *(per phase-03-videos/TD-07, AMB-2)* |
| status | enum `videos_status_enum` (`draft`, `processing`, `ready`, `failed`) | not null, default `draft` *(per phase-03-videos/TD-08)* |
| failure_reason | enum `videos_failure_reason_enum` (`upload_expired`, `invalid_media`, `processing_failed`) | nullable; set only together with `status = failed` *(per phase-03-videos/TD-08 AMB-5, TD-09 AMB-5/AMB-7)* |
| original_filename | varchar(255) | not null — declared file name |
| content_type | varchar(255) | not null — declared content type, always `video/*` *(per phase-03-videos/TD-07 AMB-7)* |
| size_bytes | bigint | not null — declared at draft creation, ≤ 10 GiB (10737418240), verified against the stored object at completion *(per phase-03-videos/TD-06)*; mapped to `number` in the entity via a column transformer |
| storage_key | varchar(255) | not null — key of the original file, `videos/{id}/original` *(per phase-03-videos/TD-05)* |
| upload_id | varchar(255) | nullable — S3 multipart `UploadId` while `status = draft`; cleared when the upload is completed or aborted *(per phase-03-videos/TD-06)* |
| thumbnail_key | varchar(255) | nullable — `videos/{id}/thumbnail.jpg`, set when processing succeeds *(per phase-03-videos/TD-05, TD-12)* |
| duration_seconds | double precision | nullable — from ffprobe *(per phase-03-videos/TD-10 AMB-3)* |
| width | integer | nullable — from ffprobe (first video stream) |
| height | integer | nullable — from ffprobe (first video stream) |
| video_codec | varchar(64) | nullable — from ffprobe (first video stream `codec_name`) |
| audio_codec | varchar(64) | nullable — from ffprobe (first audio stream; stays null when there is no audio stream) |
| container_format | varchar(255) | nullable — from ffprobe (`format_name`) |
| created_at | timestamp | not null, default now() (`@CreateDateColumn`) |
| updated_at | timestamp | not null, default now() (`@UpdateDateColumn`) |

**Relations:** `Video` many-to-one `Channel` (owning side `Video`, FK `channel_id`, `ON DELETE NO ACTION` like the existing FKs). The inverse `Channel.videos` side is not added in this phase — no Phase 03 query navigates from channel to videos through the relation (the owner listing filters on `channel_id`).
**Indexes:** unique on `public_id`; composite on (`channel_id`, `created_at`) for the owner listing; composite on (`status`, `created_at`) for the stale-draft cleanup query.
**Allowed status transitions** *(per phase-03-videos/TD-08 AMB-5)*: `draft → processing` (upload completed), `draft → failed` (stale-draft cleanup, `failure_reason = upload_expired`), `processing → ready` (processing succeeded), `processing → failed` (`invalid_media` or `processing_failed`). Every transition is a conditional `UPDATE … WHERE status = <expected>` so concurrent callers cannot apply it twice.
**Not stored:** the raw ffprobe JSON *(per phase-03-videos/TD-10 AMB-3)*; transcoded renditions *(per phase-03-videos/TD-05)*.

#### Storage layout (MinIO bucket, not a table)

| Object | Key | Written by |
|--------|-----|-----------|
| Original file | `videos/{id}/original` | the client, via presigned multipart part URLs *(per phase-03-videos/TD-06)* |
| Thumbnail | `videos/{id}/thumbnail.jpg` | the worker, `PutObject` of a JPEG 1280 px wide *(per phase-03-videos/TD-12)* |

One private bucket (name from `S3_BUCKET`), created by a bootstrap container at Compose startup; no public-read policy *(per phase-03-videos/TD-05)*.

### API Contracts

All endpoints live in `VideosModule`. Error bodies use the inherited envelope `{ statusCode, error, message }` *(per phase-02-auth/TD-07)*; every endpoint carries explicit `@ApiOperation` / `@ApiResponse` / `@ApiParam` / `@ApiQuery` / `@ApiBody` decorators *(per openapi-docs-nestjs/TD-01)*. Wire field names are snake_case, matching the existing API (`access_token`, `refresh_token`).

**`VideoResponse`** — owner view of a video, returned by the owner endpoints below:
- public_id: string (11 chars)
- title: string
- status: `draft` | `processing` | `ready` | `failed`
- failure_reason: `upload_expired` | `invalid_media` | `processing_failed` | null
- original_filename: string
- content_type: string
- size_bytes: number
- duration_seconds: number | null
- width: number | null
- height: number | null
- video_codec: string | null
- audio_codec: string | null
- container_format: string | null
- stream_url: string | null — `/videos/{public_id}/stream` when `status = ready`, otherwise null
- download_url: string | null — `/videos/{public_id}/download` when `status = ready`, otherwise null
- thumbnail_url: string | null — `/videos/{public_id}/thumbnail` when `status = ready`, otherwise null
- created_at: string (ISO-8601)
- updated_at: string (ISO-8601)

The internal `id`, `channel_id`, `storage_key`, `thumbnail_key` and `upload_id` are never exposed. URLs are relative paths to the stable public delivery routes *(per phase-03-videos/TD-14 AMB-8)*.

---

#### POST /videos (SI-03.4)

Creates the draft and starts the multipart upload in one call *(per phase-03-videos/TD-07, AMB-2)*.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- file_name: string, required — 1 to 255 characters
- size_bytes: integer, required — ≥ 1; values above 10737418240 (10 GiB) are rejected with `VIDEO_TOO_LARGE` *(per phase-03-videos/TD-06)*
- content_type: string, required — must start with `video/`, otherwise `UNSUPPORTED_CONTENT_TYPE` *(per phase-03-videos/TD-07 AMB-7)*
- title: string, optional — 1 to 255 characters; defaults to `file_name` without its extension *(per phase-03-videos/TD-07)*

**Response 201:**
- `VideoResponse` fields (with `status = draft`), plus:
- upload: object
  - part_size_bytes: number — always 67108864 (64 MiB) *(per phase-03-videos/TD-06)*
  - part_count: number — `ceil(size_bytes / part_size_bytes)`; parts are numbered 1..part_count and every part except the last has exactly `part_size_bytes` bytes

**Error responses:**
- 400 UNSUPPORTED_CONTENT_TYPE: when `content_type` does not start with `video/`
- 400 VIDEO_TOO_LARGE: when `size_bytes` exceeds 10 GiB
- 400 validation error: when the body fails schema validation
- 401: when the access token is missing or invalid

---

#### POST /videos/{public_id}/upload/parts (SI-03.5)

Signs a batch of part upload URLs on demand *(per phase-03-videos/TD-06)*.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 to 100 unique values, each between 1 and the video's `part_count`

**Response 200:**
- parts: array of `{ part_number: number, url: string }` — presigned `UploadPart` URLs, signed with the public-endpoint S3 client *(per phase-03-videos/TD-05)*; the client `PUT`s the raw part bytes to `url`
- expires_in_seconds: number — always 3600 *(per phase-03-videos/TD-06)*

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or does not belong to the caller's channel
- 409 VIDEO_NOT_IN_DRAFT: when the video is no longer in `draft` (already completed or expired)
- 400 PART_NUMBER_OUT_OF_RANGE: when a part number is greater than the video's `part_count`
- 400 validation error: when the body fails schema validation
- 401: when the access token is missing or invalid

---

#### POST /videos/{public_id}/upload/complete (SI-03.6)

Completes the multipart upload and triggers processing *(per phase-03-videos/TD-07)*. The API reads the uploaded parts with `ListParts` (the client does not send ETags), checks that parts 1..part_count are all present and that their total size equals `size_bytes`, calls `CompleteMultipartUpload`, moves the video `draft → processing`, clears `upload_id` and enqueues `process-video` (see `### Events/Messages`).

**Request headers:**
- Authorization: Bearer {access_token}

**Request body:** none.

**Response 202:**
- `VideoResponse` (with `status = processing`)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or does not belong to the caller's channel
- 409 VIDEO_NOT_IN_DRAFT: when the video is no longer in `draft` (a second completion call, or an expired upload)
- 409 UPLOAD_INCOMPLETE: when one or more parts in 1..part_count have not been uploaded; the video stays in `draft` and the client may upload the missing parts and retry
- 409 UPLOAD_SIZE_MISMATCH: when the uploaded parts' total size differs from the declared `size_bytes`; the video stays in `draft`
- 401: when the access token is missing or invalid

---

#### GET /videos/{public_id} (SI-03.7)

Returns one of the caller's own videos, with status and delivery URLs *(per phase-03-videos/TD-07 AMB-2)*.

**Request headers:**
- Authorization: Bearer {access_token}

**Response 200:**
- `VideoResponse`

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or does not belong to the caller's channel
- 401: when the access token is missing or invalid

---

#### GET /channels/me/videos (SI-03.7)

Lists the caller's own channel videos, in every status *(per phase-03-videos/TD-07 AMB-6, TD-09 AMB-5)*.

**Request headers:**
- Authorization: Bearer {access_token}

**Request query parameters:**
- page: integer, optional — ≥ 1, default 1 (1-based)
- limit: integer, optional — 1 to 100, default 20

**Response 200:**
- items: `VideoResponse[]` — ordered by `created_at` desc (newest first)
- total: number — total videos of the caller's channel

**Error responses:**
- 400 validation error: when `page` or `limit` is out of range or not an integer
- 401: when the access token is missing or invalid

---

#### GET /videos/{public_id}/stream (SI-03.11)

Public, anonymous access *(per phase-03-videos/TD-14 AMB-4)*. Never proxies bytes *(per phase-03-videos/TD-14 AMB-8)*.

**Response 302:**
- Location: presigned `GetObject` URL for `storage_key`, signed at request time with the public-endpoint S3 client, expiring after `MEDIA_URL_EXPIRATION_SECONDS` (default 21600 = 6h); the storage server answers HTTP range requests on it (seek)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not in `ready`

---

#### GET /videos/{public_id}/download (SI-03.11)

Public, anonymous access *(per phase-03-videos/TD-14 AMB-4)*.

**Response 302:**
- Location: same as `/stream`, additionally signed with `ResponseContentDisposition: attachment; filename="{original_filename}"` (with an RFC 6266 `filename*` UTF-8 form for non-ASCII names) *(per phase-03-videos/TD-14 AMB-8)*

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not in `ready`

---

#### GET /videos/{public_id}/thumbnail (SI-03.11)

Public, anonymous access *(per phase-03-videos/TD-14 AMB-4)*.

**Response 302:**
- Location: presigned `GetObject` URL for `thumbnail_key`, same signing client and expiry as `/stream`

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not in `ready`

---

#### Validation Rules — videos

- `file_name`: required string, 1–255 characters
- `size_bytes`: required integer ≥ 1 (the 10 GiB ceiling is a domain rule → `VIDEO_TOO_LARGE`)
- `content_type`: required string, 1–255 characters (the `video/` prefix is a domain rule → `UNSUPPORTED_CONTENT_TYPE`)
- `title`: optional string, 1–255 characters
- `part_numbers`: required array of 1–100 unique integers ≥ 1 (the upper bound `part_count` is a domain rule → `PART_NUMBER_OUT_OF_RANGE`)
- `page`: optional integer ≥ 1; `limit`: optional integer 1–100
- `{public_id}` path parameter: any string; a value that matches no video yields `VIDEO_NOT_FOUND` (no format validation, so malformed and unknown ids are indistinguishable)

### Authorization Matrix

"Owner" means the video's `channel_id` is the channel whose `user_id` equals the access token's `sub`. For owner-only endpoints, a video owned by another channel answers **404 `VIDEO_NOT_FOUND`**, never 403, so its existence is not revealed (same rule as non-`ready` videos on the public routes, per phase-03-videos/TD-14 AMB-4).

| Endpoint | Anonymous | Authenticated (not owner) | Owner |
|----------|-----------|---------------------------|-------|
| POST /videos | ✗ 401 | ✓ (creates a draft in the caller's own channel) | — |
| POST /videos/{public_id}/upload/parts | ✗ 401 | ✗ 404 | ✓ |
| POST /videos/{public_id}/upload/complete | ✗ 401 | ✗ 404 | ✓ |
| GET /videos/{public_id} | ✗ 401 | ✗ 404 | ✓ |
| GET /channels/me/videos | ✗ 401 | ✓ (own channel only) | ✓ |
| GET /videos/{public_id}/stream | ✓ `ready` only | ✓ `ready` only | ✓ `ready` only |
| GET /videos/{public_id}/download | ✓ `ready` only | ✓ `ready` only | ✓ `ready` only |
| GET /videos/{public_id}/thumbnail | ✓ `ready` only | ✓ `ready` only | ✓ `ready` only |

**Guard wiring:**
- The three delivery routes are marked `@Public()` so the global `JwtAuthGuard` lets anonymous visitors through *(per phase-03-videos/TD-14 AMB-4)*; every other route relies on the global guard.
- The `ThrottlerGuard` is registered as `APP_GUARD` in `AuthModule`, which in NestJS applies it to the whole application (10 requests / 60 s). Rate limiting is meant for the auth endpoints only *(per phase-02-auth/TD-08)*, so every videos controller is decorated `@SkipThrottle()`, as `AppController` already is. Without it a 10 GiB upload (part-URL batches, completion, polling) and the delivery routes would answer 429.

### Error Catalog

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| UNSUPPORTED_CONTENT_TYPE | 400 | Draft creation with a declared `content_type` that does not start with `video/` *(per phase-03-videos/TD-07 AMB-7)* |
| VIDEO_TOO_LARGE | 400 | Draft creation with `size_bytes` above 10737418240 (10 GiB) *(per phase-03-videos/TD-06)* |
| PART_NUMBER_OUT_OF_RANGE | 400 | Part-URL signing for a part number greater than the video's `part_count` |
| VIDEO_NOT_FOUND | 404 | Unknown `public_id`; video owned by another channel (owner endpoints); video not in `ready` (public delivery routes) |
| VIDEO_NOT_IN_DRAFT | 409 | Part-URL signing or completion when the video is no longer in `draft` |
| UPLOAD_INCOMPLETE | 409 | Completion while one or more parts in 1..part_count are missing |
| UPLOAD_SIZE_MISMATCH | 409 | Completion when the uploaded parts' total size differs from the declared `size_bytes` |

Each code is a `DomainException` subclass in `src/common/exceptions/domain.exception.ts`, rendered by the existing `DomainExceptionFilter` as `{ statusCode, error, message }` *(per phase-02-auth/TD-07)*. Schema-validation failures keep the existing `ValidationExceptionFilter` shape; missing or invalid tokens keep the existing `JwtAuthGuard` 401.

Failures that happen in the worker are not HTTP errors: they surface to the owner as `status = failed` plus `failure_reason` in `VideoResponse` (`upload_expired`, `invalid_media`, `processing_failed`).

### Events/Messages

Queue infrastructure: BullMQ on a Valkey Compose service (`valkey`) *(per phase-03-videos/TD-01)*. The API process registers the queues as a producer only; processors are registered only in the worker's module graph (`video-worker` Compose service, same codebase, separate entrypoint booted with `NestFactory.createApplicationContext`) *(per phase-03-videos/TD-02)*.

#### Queue `video-processing` — job `process-video`

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideosService` (upload completion, SI-03.6) *(per phase-03-videos/TD-07)*
**Consumer:** `VideoProcessingProcessor` in the `video-worker` process *(per phase-03-videos/TD-02)*
**Trigger:** a successful `POST /videos/{public_id}/upload/complete`, right after the `draft → processing` transition.
**Job options:** `jobId = videoId` (a duplicate enqueue is ignored by BullMQ); `attempts: 3`; `backoff: { type: 'exponential', delay: 5000 }`; completed and failed jobs are retained for a bounded period only (`removeOnComplete` / `removeOnFail` by age) *(per phase-03-videos/TD-09)*.
**Processing:** skip unless the video is still `processing` (idempotence); presign an internal-endpoint `GetObject` URL for the original and run ffprobe on it (HTTP range reads, no local copy) *(per phase-03-videos/TD-11)*; persist `duration_seconds`, `width`, `height`, `video_codec`, `audio_codec`, `container_format` *(per phase-03-videos/TD-10 AMB-3)*; extract one frame at 10% of the duration, scaled to 1280 px wide JPEG, and `PutObject` it to `videos/{id}/thumbnail.jpg` *(per phase-03-videos/TD-12)*; set `thumbnail_key` and move `processing → ready`.
**Failure handling** *(per phase-03-videos/TD-09)*:
- No video stream, or ffprobe cannot decode the file → throw `UnrecoverableError` (no retries) and move `processing → failed` with `failure_reason = invalid_media` *(AMB-7)*.
- Transient errors (storage, network, process crash) → thrown normally and retried per `attempts` / `backoff`; when the last attempt fails, move `processing → failed` with `failure_reason = processing_failed`.
**Delivery semantics:** at-least-once (BullMQ; stalled jobs are retried), made safe by the status-conditional transitions and `jobId = videoId` *(per phase-03-videos/TD-09)*.

#### Queue `video-cleanup` — job scheduler `stale-draft-cleanup`, job `cleanup-stale-drafts`

**Payload:**

```json
{}
```

**Producer:** BullMQ job scheduler, upserted with `upsertJobScheduler('stale-draft-cleanup', { every: 3600000 }, …)` at every worker start (idempotent by scheduler id) *(per phase-03-videos/TD-09)*
**Consumer:** `VideoCleanupProcessor` in the `video-worker` process
**Trigger:** every hour.
**Processing:** select videos still in `draft` whose `created_at` is older than 24h (aligned with TD-06's resume window); for each, `AbortMultipartUpload` (an upload already gone in storage is not an error), clear `upload_id` and move `draft → failed` with `failure_reason = upload_expired`; the row is kept *(per phase-03-videos/TD-09 AMB-5, TD-08 AMB-5)*.
**Delivery semantics:** at-least-once; a repeated run is harmless because the transition is conditional on `status = draft`.

---

## Dependency Map

```
SI-03.1 (root — Compose: valkey, minio, minio-init; ffmpeg na imagem; env + config)
├── SI-03.2 — depends on SI-03.1 (MinIO, bucket e storageConfig)
│   ├── SI-03.4 — depends on SI-03.2 + SI-03.3 (multipart e entidade Video)
│   │   ├── SI-03.5 — depends on SI-03.4 (rascunho com upload_id)
│   │   │   └── SI-03.6 — depends on SI-03.5 + SI-03.1 (partes enviadas; Valkey)
│   │   │       └── SI-03.9 — depends on SI-03.6 + SI-03.8 (job process-video; MediaModule)
│   │   │           ├── SI-03.10 — depends on SI-03.9 + SI-03.2 (WorkerModule; abort multipart)
│   │   │           └── SI-03.12 — depends on SI-03.7 + SI-03.9 + SI-03.11
│   │   │               └── SI-03.13 — depends on SI-03.12 (docs depois do código)
│   │   ├── SI-03.7 — depends on SI-03.4 (VideoResponseDto)
│   │   └── SI-03.11 — depends on SI-03.4 + SI-03.2 (public_id; presign público)
│   └── SI-03.8 — depends on SI-03.1 + SI-03.2 (ffmpeg; fixtures servidos pelo MinIO)
SI-03.3 (root, independent — entidade Video + migration)
└── SI-03.4 — (see above)
```

**Suggested execution order:** SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11 → SI-03.12 → SI-03.13.

---

## Deliverables

- [ ] SI-03.1 — Infra: storage, fila e FFmpeg no Compose + configuração
- [ ] SI-03.2 — Implementar o serviço de armazenamento (S3/MinIO)
- [ ] SI-03.3 — Criar a entidade Video e a migration da tabela `videos`
- [ ] SI-03.4 — Endpoint POST /videos (rascunho + início do upload)
- [ ] SI-03.5 — Endpoint POST /videos/{public_id}/upload/parts (assinatura de partes)
- [ ] SI-03.6 — Endpoint POST /videos/{public_id}/upload/complete (conclusão + enfileiramento)
- [ ] SI-03.7 — Endpoints GET /videos/{public_id} e GET /channels/me/videos (leitura do dono)
- [ ] SI-03.8 — Implementar o wrapper de FFmpeg/ffprobe
- [ ] SI-03.9 — Criar o worker de processamento (`video-worker`)
- [ ] SI-03.10 — Implementar a limpeza de rascunhos abandonados
- [ ] SI-03.11 — Endpoints públicos de entrega: stream, download e thumbnail
- [ ] SI-03.12 — Pipeline ponta a ponta e upload automatizado de 10 GiB
- [ ] SI-03.13 — Documentar vídeos no CLAUDE.md, README e OpenAPI

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`) — with `video-worker` running
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully, including the worker entrypoint (`cd nestjs-project && docker compose exec nestjs-api npm run build` → `dist/main.js` and `dist/worker/main.js`)
