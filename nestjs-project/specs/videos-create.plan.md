---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.4
target_file: test/videos-create.e2e-spec.ts
---

# POST /videos — Test Plan

## Application Overview

`POST /videos` pré-cadastra o vídeo como rascunho (`status: draft`) no mesmo instante em que inicia o upload multipart no MinIO, e devolve o `VideoResponse` com o `public_id` de 11 caracteres e o plano de partes (`part_size_bytes` fixo de 64 MiB e `part_count`). A rota exige usuário autenticado e cria o vídeo no canal do próprio usuário. O tipo declarado precisa começar com `video/` e o tamanho declarado não pode passar de 10 GiB; esses dois filtros são regras de domínio (`UNSUPPORTED_CONTENT_TYPE`, `VIDEO_TOO_LARGE`), enquanto a forma do corpo é validada pelo `ValidationPipe`. Nenhum byte de vídeo passa pela API.

## Test Scenarios

### 1. POST /videos

**Setup:** antes de compilar o módulo, `process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT` (URLs assinadas alcançáveis de dentro do Docker); `Test.createTestingModule({ imports: [AppModule] })` reproduzindo o `main.ts` (`ValidationPipe` com `whitelist`/`forbidNonWhitelisted`/`transform`, `DomainExceptionFilter`, `ValidationExceptionFilter`); `beforeEach` com `cleanAllTables(dataSource)`; usuário registrado, confirmado e logado pelo padrão de `test/auth.e2e-spec.ts` para obter o `access_token`.

#### 1.1. cria-rascunho-e-inicia-multipart

**Covers AC:** #1, #6
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com `Authorization: Bearer <access_token>` e body `{ "file_name": "aula.mp4", "size_bytes": 150000000, "content_type": "video/mp4" }`
    - expect: status `201`
    - expect: body com `status: "draft"`, `title: "aula"`, `original_filename: "aula.mp4"`, `content_type: "video/mp4"`, `size_bytes: 150000000`
    - expect: `public_id` casa `^[A-Za-z0-9_-]{11}$`
    - expect: `upload` igual a `{ part_size_bytes: 67108864, part_count: 3 }`
    - expect: `failure_reason`, `duration_seconds`, `stream_url`, `download_url` e `thumbnail_url` são `null`
    - expect: body não contém `id`, `channel_id`, `storage_key`, `thumbnail_key` nem `upload_id`
  2. Buscar no banco o vídeo pelo `public_id` retornado
    - expect: a linha pertence ao canal do usuário logado, tem `upload_id` não nulo e `storage_key = videos/{id}/original`
  3. Chamar `StorageService.listParts(storage_key, upload_id)` (obtido via `app.get(StorageService)`)
    - expect: a chamada não lança erro (upload multipart aberto) e retorna zero partes

#### 1.2. titulo-informado-prevalece

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com body `{ "file_name": "aula.mp4", "size_bytes": 1000, "content_type": "video/mp4", "title": "Minha aula" }`
    - expect: status `201`
    - expect: `title: "Minha aula"` e `upload.part_count: 1`

#### 1.3. rejeita-content-type-que-nao-e-video

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com body `{ "file_name": "foto.png", "size_bytes": 1000, "content_type": "image/png" }`
    - expect: status `400`
    - expect: body `{ statusCode: 400, error: "UNSUPPORTED_CONTENT_TYPE", message: <string> }`
  2. Contar as linhas da tabela `videos`
    - expect: zero linhas

#### 1.4. rejeita-tamanho-acima-de-10-gib

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com body `{ "file_name": "grande.mp4", "size_bytes": 10737418241, "content_type": "video/mp4" }`
    - expect: status `400`
    - expect: body com `error: "VIDEO_TOO_LARGE"`
  2. POST /videos com `size_bytes: 10737418240` (exatamente 10 GiB) e os demais campos válidos
    - expect: status `201` com `upload.part_count: 160`

#### 1.5. valida-corpo-da-requisicao

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com body sem `file_name`
    - expect: status `400` no formato do `ValidationExceptionFilter`
  2. POST /videos com um campo desconhecido no body (`{ ..., "foo": "bar" }`)
    - expect: status `400` (`forbidNonWhitelisted`)

#### 1.6. exige-autenticacao

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com body válido e sem header `Authorization`
    - expect: status `401`
  2. Contar as linhas da tabela `videos`
    - expect: zero linhas
