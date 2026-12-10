---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.11
target_file: test/videos-delivery.e2e-spec.ts
---

# GET /videos/{public_id}/stream, /download e /thumbnail — Test Plan

## Application Overview

Três rotas públicas (sem token) que entregam a mídia de um vídeo `ready` sem que a API repasse bytes: cada uma responde `302` com `Location` igual a uma URL `GetObject` pré-assinada pelo cliente S3 público, válida por `MEDIA_URL_EXPIRATION_SECONDS` (padrão 21600). `stream` assina o objeto original (o storage atende `Range` com `206`), `download` acrescenta `response-content-disposition: attachment` com o nome original (RFC 6266) e `thumbnail` assina `thumbnail_key`. Para vídeo em `draft`, `processing` ou `failed`, ou `public_id` inexistente, as três respondem `404 VIDEO_NOT_FOUND`.

## Test Scenarios

### 1. Entrega de vídeo ready

**Setup:** antes de compilar o módulo, `process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT` (URLs assinadas alcançáveis de dentro do Docker; a asserção do host público real fica no teste de integração da SI-03.11); `Test.createTestingModule({ imports: [AppModule] })` reproduzindo o `main.ts` (`ValidationPipe` com `whitelist`/`forbidNonWhitelisted`/`transform`, `DomainExceptionFilter`, `ValidationExceptionFilter`); `beforeEach` com `cleanAllTables(dataSource)`; um usuário registrado, confirmado e logado pelo padrão de `test/auth.e2e-spec.ts` para obter o canal; objetos gravados com `StorageService.putObject` — `videos/{id}/original` com 4096 bytes aleatórios e `videos/{id}/thumbnail.jpg` com um JPEG pequeno e `Content-Type: image/jpeg`; linha `ready` semeada pelo repositório `Video` com `original_filename: "Férias \"2026\".mp4"`, `storage_key` e `thumbnail_key` apontando para esses objetos; `afterAll` remove os objetos do bucket. As requisições às rotas usam `redirects(0)`; o `Location` é seguido com `fetch` sem cabeçalho `Authorization`.

#### 1.1. stream-redireciona-para-url-assinada

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /videos/{public_id}/stream sem header `Authorization`
    - expect: status `302`
    - expect: `Location` com origem igual a `process.env.S3_PUBLIC_ENDPOINT` em vigor e caminho `/{S3_BUCKET}/videos/{id}/original`
    - expect: query de `Location` com `X-Amz-Expires=21600` e `X-Amz-Signature`

#### 1.2. storage-atende-range-no-stream

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /videos/{public_id}/stream e capturar o `Location`
  2. `fetch(Location, { headers: { Range: "bytes=0-1023" } })`
    - expect: status `206`
    - expect: corpo com exatamente 1024 bytes, iguais aos primeiros 1024 bytes gravados
    - expect: `Content-Range: bytes 0-1023/4096`

#### 1.3. download-com-content-disposition-attachment

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /videos/{public_id}/download sem header `Authorization`
    - expect: status `302`
  2. `fetch(Location)`
    - expect: status `200` e corpo com 4096 bytes
    - expect: `Content-Disposition` começa com `attachment;`
    - expect: `Content-Disposition` contém `filename*=UTF-8''` com o nome original percent-encoded, que decodificado é `Férias "2026".mp4`
    - expect: o `filename="..."` ASCII não contém aspas internas sem escape nem quebras de linha

#### 1.4. thumbnail-redireciona-para-jpeg

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /videos/{public_id}/thumbnail sem header `Authorization`
    - expect: status `302` com `Location` no caminho `/{S3_BUCKET}/videos/{id}/thumbnail.jpg`
  2. `fetch(Location)`
    - expect: status `200` com `Content-Type: image/jpeg`

### 2. Vídeo indisponível

**Setup:** o mesmo do grupo 1; vídeos semeados pelo repositório `Video` em `draft`, `processing` e `failed` (`failure_reason = processing_failed`), sem objetos no storage.

#### 2.1. rotas-de-entrega-404-fora-de-ready

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. Para cada status (`draft`, `processing`, `failed`) e para cada rota (`stream`, `download`, `thumbnail`), GET /videos/{public_id}/{rota} sem header `Authorization`
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` e sem header `Location`
  2. Para cada rota, GET /videos/AAAAAAAAAAA/{rota}
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  3. GET /videos/{public_id do vídeo draft}/stream com o token do dono
    - expect: status `404` (o token não libera vídeo fora de `ready`)

### 3. Expiração configurável

**Setup:** um segundo bootstrap da aplicação, isolado em `describe` próprio: antes de compilar, `process.env.MEDIA_URL_EXPIRATION_SECONDS = "600"` e o mesmo override de `S3_PUBLIC_ENDPOINT`; no `afterAll`, `app.close()` e restauração do valor anterior da variável. Vídeo `ready` semeado como no grupo 1.

#### 3.1. expiracao-segue-a-variavel-de-ambiente

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /videos/{public_id}/stream
    - expect: status `302` com `X-Amz-Expires=600` no `Location`
  2. GET /videos/{public_id}/download
    - expect: `X-Amz-Expires=600` no `Location`
  3. GET /videos/{public_id}/thumbnail
    - expect: `X-Amz-Expires=600` no `Location`
