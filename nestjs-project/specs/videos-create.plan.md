---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: nestjs-project/test/videos-create.e2e-spec.ts
---

# POST /videos Test Plan

## Application Overview

`POST /videos` pré-cadastra um vídeo como rascunho (`draft`) no canal do usuário autenticado, abre um upload multipart no object storage (MinIO) e devolve URLs pré-assinadas para o cliente enviar as partes direto ao storage. A API valida o tamanho declarado (teto de 10 GiB) e o MIME type (allowlist) antes de abrir qualquer upload.

## Test Scenarios

### 1. Pré-cadastro do rascunho

**Setup:** `beforeAll` sobe `AppModule` via `Test.createTestingModule` com `ValidationPipe` e filtros globais de `main.ts`; `beforeEach` limpa as tabelas (`cleanAllTables`), cadastra e confirma um usuário e obtém o access token via `POST /auth/login`. Usa MinIO e PostgreSQL reais do Compose.

#### 1.1. creates-draft-with-presigned-parts

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos com `{ fileName: "aula.mp4", fileSize: 12582912, contentType: "video/mp4" }` e Bearer token
    - expect: status 201
    - expect: body `status === "draft"`, `title === "aula"`, `publicId` com 11 caracteres
    - expect: `partCount === parts.length` e cada `parts[i].url` é uma URL http
  2. Consultar a tabela `videos` pelo `public_id` retornado
    - expect: linha com `status = 'draft'`, `channel_id` igual ao canal do usuário e `upload_id` não nulo

#### 1.2. distinct-public-ids

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos duas vezes com o mesmo body válido
    - expect: ambos 201, com `publicId` diferentes

### 2. Regras de aceitação do arquivo

**Setup:** mesmo do grupo 1.

#### 2.1. rejects-file-above-10gib

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos com `fileSize: 10737418241`
    - expect: status 413 com `error: "FILE_TOO_LARGE"`
    - expect: nenhuma linha criada em `videos`

#### 2.2. rejects-unsupported-content-type

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos com `contentType: "application/pdf"`
    - expect: status 415 com `error: "UNSUPPORTED_VIDEO_TYPE"`

#### 2.3. validation-wiring

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos sem `fileSize`
    - expect: status 400

### 3. Autenticação

**Setup:** mesmo do grupo 1.

#### 3.1. requires-bearer-token

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos com body válido e sem header `Authorization`
    - expect: status 401
