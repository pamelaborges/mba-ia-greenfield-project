---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: nestjs-project/test/videos-get.e2e-spec.ts
---

# GET /videos/:publicId Test Plan

## Application Overview

`GET /videos/:publicId` expõe ao dono o estado do vídeo pela URL única: status do ciclo de vida (`draft → uploaded → processing → ready | failed`), metadados extraídos pelo worker, presença de thumbnail e motivo de falha. Campos internos (`id`, chaves de storage, `UploadId`) nunca aparecem.

## Test Scenarios

### 1. Consulta pelo dono

**Setup:** `beforeAll` sobe `AppModule` com pipes/filtros globais; `beforeEach` limpa as tabelas, cria e confirma o usuário dono e um segundo usuário, e insere direto no banco vídeos do canal do dono nos status necessários (via repositório `Video`).

#### 1.1. returns-ready-video

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Inserir vídeo `ready` com `duration_seconds = 3.0`, `metadata = { width: 320, height: 240, ... }` e `thumbnail_key` preenchido; GET /videos/:publicId com o token do dono
    - expect: status 200 com `status: "ready"`, `durationSeconds: 3`, `metadata.width: 320`, `metadata.height: 240`, `hasThumbnail: true`
    - expect: o body não tem as chaves `id`, `sourceKey` nem `uploadId`

#### 1.2. returns-failure-reason

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Inserir vídeo `failed` com `failure_reason = 'INVALID_VIDEO_FILE'`; GET /videos/:publicId
    - expect: status 200 com `status: "failed"` e `failureReason: "INVALID_VIDEO_FILE"`

### 2. Isolamento entre canais

**Setup:** mesmo do grupo 1.

#### 2.1. other-user-gets-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. GET /videos/:publicId de um vídeo do dono, usando o token do segundo usuário
    - expect: status 404 com `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/naoexiste123 com o token do dono
    - expect: status 404 com `error: "VIDEO_NOT_FOUND"`
