---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/{public_id}/upload/complete — Test Plan

## Application Overview

`POST /videos/{public_id}/upload/complete` fecha o upload multipart no MinIO e dispara o processamento assíncrono. O cliente não envia ETags: a API lê as partes com `ListParts`, exige que as partes `1..part_count` estejam todas presentes (`409 UPLOAD_INCOMPLETE`) e que a soma dos tamanhos seja igual ao `size_bytes` declarado (`409 UPLOAD_SIZE_MISMATCH`), conclui o multipart, faz a transição condicional `draft → processing` e enfileira o job `process-video` na fila `video-processing` com `jobId` igual ao `id` do vídeo. Responde `202` com o `VideoResponse`. Nos dois erros de integridade o vídeo continua em `draft`; uma segunda conclusão recebe `409 VIDEO_NOT_IN_DRAFT`; outro usuário recebe `404 VIDEO_NOT_FOUND`.

## Test Scenarios

### 1. POST /videos/{public_id}/upload/complete

**Setup:** antes de compilar o módulo, `process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT` (URLs assinadas alcançáveis de dentro do Docker); `Test.createTestingModule({ imports: [AppModule] })` reproduzindo o `main.ts` (`ValidationPipe` com `whitelist`/`forbidNonWhitelisted`/`transform`, `DomainExceptionFilter`, `ValidationExceptionFilter`); `beforeEach` com `cleanAllTables(dataSource)`; dois usuários registrados, confirmados e logados (dono e outro) pelo padrão de `test/auth.e2e-spec.ts`; fila `video-processing` obtida com `app.get(getQueueToken('video-processing'))`. Partes enviadas com `PUT` nas URLs de `POST /videos/{public_id}/upload/parts`. O `video-worker` do Compose pode estar rodando: as asserções de status usam a resposta HTTP, e a do job usa `queue.getJob(id)`, que encontra o job em qualquer estado retido.

#### 1.1. conclui-upload-e-enfileira-processamento

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com `{ "file_name": "clip.mp4", "size_bytes": 1000, "content_type": "video/mp4" }`; assinar a parte 1 e fazer `PUT` de exatamente 1000 bytes
  2. POST /videos/{public_id}/upload/complete com o token do dono
    - expect: status `202`
    - expect: body com `status: "processing"` e `public_id` igual ao do rascunho
  3. Ler o vídeo no banco e chamar `StorageService` / `HeadObject` em `storage_key`
    - expect: o objeto `videos/{id}/original` existe com `ContentLength` 1000
    - expect: a linha tem `upload_id` nulo
  4. `queue.getJob(<id do vídeo>)`
    - expect: o job existe, com `name: "process-video"` e `data` igual a `{ videoId: <id do vídeo> }`

#### 1.2. parte-faltando-mantem-rascunho

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com `{ "file_name": "clip.mp4", "size_bytes": 67108865, "content_type": "video/mp4" }` (`part_count: 2`); assinar e enviar só a parte 2 (1 byte)
  2. POST /videos/{public_id}/upload/complete com o token do dono
    - expect: status `409` com `error: "UPLOAD_INCOMPLETE"`
  3. GET /videos/{public_id} com o token do dono
    - expect: `status: "draft"`
  4. `queue.getJob(<id do vídeo>)`
    - expect: nenhum job

#### 1.3. soma-de-tamanhos-divergente-mantem-rascunho

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. POST /videos com `{ "file_name": "clip.mp4", "size_bytes": 1000, "content_type": "video/mp4" }`; assinar a parte 1 e fazer `PUT` de 999 bytes
  2. POST /videos/{public_id}/upload/complete com o token do dono
    - expect: status `409` com `error: "UPLOAD_SIZE_MISMATCH"`
  3. GET /videos/{public_id} com o token do dono
    - expect: `status: "draft"`

#### 1.4. segunda-conclusao-rejeitada-sem-novo-job

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. Repetir o cenário 1.1 até a conclusão `202`
  2. POST /videos/{public_id}/upload/complete de novo com o token do dono
    - expect: status `409` com `error: "VIDEO_NOT_IN_DRAFT"`
  3. Contar os jobs `process-video` da fila (todos os estados retidos) cujo `data.videoId` é o id do vídeo
    - expect: exatamente 1

#### 1.5. outro-usuario-recebe-404

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-10T19:00:57Z

**Steps:**
  1. O dono cria um rascunho e envia todas as partes
  2. POST /videos/{public_id}/upload/complete com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  3. GET /videos/{public_id} com o token do dono
    - expect: `status: "draft"` (nada foi concluído)
  4. POST /videos/{public_id}/upload/complete sem header `Authorization`
    - expect: status `401`
