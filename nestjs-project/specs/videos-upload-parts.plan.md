---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.5
target_file: test/videos-upload-parts.e2e-spec.ts
---

# POST /videos/{public_id}/upload/parts — Test Plan

## Application Overview

`POST /videos/{public_id}/upload/parts` entrega ao dono de um rascunho, sob demanda e em lotes de 1 a 100, as URLs pré-assinadas de `UploadPart` (válidas por 3600 s) para enviar as partes direto ao MinIO, sem bytes de vídeo passando pela API. Só o dono enxerga o vídeo: para qualquer outro usuário a resposta é `404 VIDEO_NOT_FOUND`, sem revelar a existência. O vídeo precisa estar em `draft` (`409 VIDEO_NOT_IN_DRAFT` caso contrário) e cada número de parte precisa estar entre 1 e o `part_count` do vídeo (`400 PART_NUMBER_OUT_OF_RANGE`).

## Test Scenarios

### 1. POST /videos/{public_id}/upload/parts

**Setup:** antes de compilar o módulo, `process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT` (URLs assinadas alcançáveis de dentro do Docker); `Test.createTestingModule({ imports: [AppModule] })` reproduzindo o `main.ts` (`ValidationPipe` com `whitelist`/`forbidNonWhitelisted`/`transform`, `DomainExceptionFilter`, `ValidationExceptionFilter`); `beforeEach` com `cleanAllTables(dataSource)`; dois usuários registrados, confirmados e logados (dono e outro) pelo padrão de `test/auth.e2e-spec.ts`; o dono cria um rascunho com `POST /videos` e `{ "file_name": "aula.mp4", "size_bytes": 150000000, "content_type": "video/mp4" }` (`part_count: 3`).

#### 1.1. assina-lote-de-partes-aceitas-pelo-storage

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com o token do dono e body `{ "part_numbers": [1, 2] }`
    - expect: status `200`
    - expect: `parts` com duas entradas, `part_number` 1 e 2, cada uma com `url` não vazia
    - expect: `expires_in_seconds: 3600`
    - expect: cada `url` traz `X-Amz-Expires=3600` na query string
  2. `PUT` de 1024 bytes arbitrários em cada `url` retornada
    - expect: o storage responde `200` com header `ETag` em cada `PUT`

#### 1.2. outro-usuario-recebe-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com o token do outro usuário e body `{ "part_numbers": [1] }`
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  2. POST /videos/AAAAAAAAAAA/upload/parts (public_id inexistente) com o token do dono
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` — mesma resposta do passo 1

#### 1.3. parte-acima-do-part-count

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com o token do dono e body `{ "part_numbers": [4] }`
    - expect: status `400` com `error: "PART_NUMBER_OUT_OF_RANGE"`

#### 1.4. video-fora-de-draft

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. Atualizar no banco o vídeo para `status = processing` (repositório `Video`)
  2. POST /videos/{public_id}/upload/parts com o token do dono e body `{ "part_numbers": [1] }`
    - expect: status `409` com `error: "VIDEO_NOT_IN_DRAFT"`

#### 1.5. valida-lista-de-partes

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com body `{ "part_numbers": [] }`
    - expect: status `400` de validação
  2. POST com `part_numbers` de 101 inteiros (1..101)
    - expect: status `400` de validação
  3. POST com `part_numbers: [1, 1]`
    - expect: status `400` de validação (valores duplicados)
  4. POST com `part_numbers: [0]`
    - expect: status `400` de validação
  5. POST sem header `Authorization`
    - expect: status `401`
