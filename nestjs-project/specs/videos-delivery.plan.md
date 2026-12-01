---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: nestjs-project/test/videos-delivery.e2e-spec.ts
---

# Video Delivery (stream / download / thumbnail) Test Plan

## Application Overview

Os endpoints `GET /videos/:publicId/stream`, `/download` e `/thumbnail` entregam a mídia sem a API tocar nos bytes: depois de checar o dono e o status `ready`, respondem `302` para uma URL pré-assinada de vida curta, e o MinIO atende requisições `Range` com `206 Partial Content`. Esta suíte também exercita o fluxo completo da fase: upload multipart → conclusão → processamento pelo worker (FFmpeg real) → entrega.

## Test Scenarios

### 1. Fluxo completo até a entrega

**Setup:** `beforeAll` sobe num único `TestingModule` o `AppModule` (HTTP) e o `VideoProcessingModule` (worker in-process consumindo a fila com `QUEUE_PREFIX` de teste), com pipes/filtros globais; gera um vídeo de teste de 3 s com `src/test/video-fixtures.ts`. `beforeEach` limpa as tabelas e cria e confirma o usuário dono e um segundo usuário. Cada cenário faz o upload real (POST /videos → PUT das partes → complete) e espera, com polling no `GET /videos/:publicId` (timeout 30 s), até `status === "ready"`.

#### 1.1. stream-redirects-and-serves-range

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. GET /videos/:publicId/stream com o token do dono, sem seguir redirect
    - expect: status 302 com header `Location` apontando para o storage
  2. GET no `Location` com header `Range: bytes=0-1023`
    - expect: status 206, header `Content-Range` começando com `bytes 0-1023/` e corpo com 1024 bytes

#### 1.2. download-redirects-with-attachment

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. GET /videos/:publicId/download sem seguir redirect
    - expect: status 302
  2. GET no `Location`
    - expect: status 200 com `Content-Disposition` contendo `attachment` e o `originalFileName`

#### 1.3. thumbnail-redirects-to-jpeg

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. GET /videos/:publicId/thumbnail sem seguir redirect
    - expect: status 302
  2. GET no `Location`
    - expect: status 200 com `Content-Type: image/jpeg` e corpo começando com os bytes `FF D8`

### 2. Guardas de estado e de dono

**Setup:** sobe só o `AppModule`; insere vídeos direto no banco nos status necessários.

#### 2.1. not-ready-gets-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Inserir vídeo `processing` do dono; GET /videos/:publicId/stream
    - expect: status 409 com `error: "VIDEO_NOT_READY"`

#### 2.2. other-user-gets-404

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Inserir vídeo `ready` do dono; GET /videos/:publicId/download com o token do segundo usuário
    - expect: status 404 com `error: "VIDEO_NOT_FOUND"`
