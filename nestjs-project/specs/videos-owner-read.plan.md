---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-owner-read.e2e-spec.ts
---

# GET /videos/{public_id} e GET /channels/me/videos — Test Plan

## Application Overview

Duas rotas autenticadas de leitura do dono. `GET /videos/{public_id}` devolve um vídeo do próprio canal (o `VideoResponse`), com `stream_url`, `download_url` e `thumbnail_url` preenchidos apenas quando o vídeo está `ready` e nulos nos demais status; vídeo de outro canal ou inexistente responde `404 VIDEO_NOT_FOUND`. `GET /channels/me/videos` lista os vídeos do canal do usuário em qualquer status, com paginação por offset (`page` a partir de 1, `limit` padrão 20 e máximo 100), mais recente primeiro, e devolve `items` e `total`.

## Test Scenarios

### 1. GET /videos/{public_id}

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` reproduzindo o `main.ts` (`ValidationPipe` com `whitelist`/`forbidNonWhitelisted`/`transform`, `DomainExceptionFilter`, `ValidationExceptionFilter`); `beforeEach` com `cleanAllTables(dataSource)`; dois usuários registrados, confirmados e logados (dono e outro) pelo padrão de `test/auth.e2e-spec.ts`; vídeos semeados direto pelo repositório `Video` no canal de cada usuário (`public_id`, `title`, `status`, `original_filename`, `content_type`, `size_bytes`, `storage_key`), sem passar pelo storage.

#### 1.1. video-proprio-fora-de-ready-sem-urls

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. Semear um vídeo do dono em `processing`
  2. GET /videos/{public_id} com o token do dono
    - expect: status `200` com `status: "processing"` e os campos do `VideoResponse`
    - expect: `stream_url`, `download_url` e `thumbnail_url` iguais a `null`
    - expect: body não contém `id`, `channel_id`, `storage_key`, `thumbnail_key` nem `upload_id`
  3. Semear um vídeo do dono em `failed` com `failure_reason = upload_expired` e consultá-lo
    - expect: `status: "failed"`, `failure_reason: "upload_expired"` e URLs nulas

#### 1.2. video-proprio-ready-com-urls

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. Semear um vídeo do dono em `ready` com metadados (`duration_seconds`, `width`, `height`, `video_codec`, `container_format`) e `thumbnail_key`
  2. GET /videos/{public_id} com o token do dono
    - expect: status `200`
    - expect: `stream_url: "/videos/{public_id}/stream"`, `download_url: "/videos/{public_id}/download"`, `thumbnail_url: "/videos/{public_id}/thumbnail"`
    - expect: os metadados semeados aparecem com os mesmos valores

#### 1.3. video-de-outro-canal-ou-inexistente-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /videos/{public_id do vídeo do dono} com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/AAAAAAAAAAA com o token do dono
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  3. GET /videos/{public_id} sem header `Authorization`
    - expect: status `401`

### 2. GET /channels/me/videos

**Setup:** o mesmo do grupo 1; os 25 vídeos do dono são semeados com `created_at` distintos e crescentes, em status variados (`draft`, `processing`, `ready`, `failed`); o outro usuário tem 3 vídeos próprios.

#### 2.1. paginacao-ordem-e-total

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /channels/me/videos com o token do dono
    - expect: status `200`
    - expect: `total: 25` e `items` com 20 vídeos
    - expect: `items` ordenados por `created_at` decrescente (o primeiro é o mais recente semeado)
  2. GET /channels/me/videos?page=2 com o token do dono
    - expect: `items` com os 5 vídeos restantes e `total: 25`
  3. GET /channels/me/videos?page=1&limit=10
    - expect: `items` com 10 vídeos
  4. GET /channels/me/videos?page=4&limit=10
    - expect: `items` vazio e `total: 25`

#### 2.2. valida-parametros-de-paginacao

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /channels/me/videos?limit=101 com o token do dono
    - expect: status `400` de validação
  2. GET /channels/me/videos?page=0
    - expect: status `400` de validação
  3. GET /channels/me/videos?limit=abc
    - expect: status `400` de validação
  4. GET /channels/me/videos sem header `Authorization`
    - expect: status `401`

#### 2.3. lista-somente-o-proprio-canal

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. GET /channels/me/videos?limit=100 com o token do dono
    - expect: nenhum `public_id` dos 3 vídeos do outro usuário aparece em `items`
  2. GET /channels/me/videos com o token do outro usuário
    - expect: `total: 3` e `items` contendo apenas os 3 vídeos dele
