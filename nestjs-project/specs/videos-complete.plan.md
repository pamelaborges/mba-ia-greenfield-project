---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: nestjs-project/test/videos-complete.e2e-spec.ts
---

# POST /videos/:publicId/complete Test Plan

## Application Overview

`POST /videos/:publicId/complete` é o sinal de conclusão do upload: a API lista as partes no storage, conclui o multipart, confirma o tamanho real do objeto contra o declarado, move o vídeo para `uploaded` e enfileira o job `process-video` na fila `video-processing`. A operação é idempotente quando o vídeo já está `uploaded`.

## Test Scenarios

### 1. Conclusão bem-sucedida

**Setup:** `beforeAll` sobe `AppModule` com pipes/filtros globais e obtém a fila `video-processing` (`getQueueToken`) para inspeção; `QUEUE_PREFIX` de teste isola os jobs do worker do Compose. `beforeEach` limpa as tabelas, esvazia a fila (`queue.obliterate({ force: true })`), cria e confirma o usuário dono, cria um rascunho de 2 partes e envia as partes por PUT nas URLs pré-assinadas.

#### 1.1. completes-and-enqueues

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos/:publicId/complete com o token do dono
    - expect: status 200 com `{ publicId, status: "uploaded" }`
  2. Consultar a fila `video-processing`
    - expect: existe um job `process-video` com `data.videoId` igual ao id do vídeo

#### 1.2. idempotent-when-uploaded

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. POST /videos/:publicId/complete duas vezes seguidas
    - expect: ambas 200 com `status: "uploaded"`
  2. Contar os jobs da fila
    - expect: exatamente 1 job para o vídeo

### 2. Falhas de conclusão

**Setup:** mesmo do grupo 1, mas o envio das partes varia por cenário.

#### 2.1. incomplete-upload

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Enviar só a parte 1 de 2 e chamar POST /videos/:publicId/complete
    - expect: status 409 com `error: "UPLOAD_INCOMPLETE"`
  2. GET /videos/:publicId
    - expect: `status === "draft"`

#### 2.2. size-mismatch-fails-video

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Criar rascunho declarando `fileSize` maior que o enviado (1 parte) e enviar a parte única com menos bytes
    - expect: PUT aceito pelo storage
  2. POST /videos/:publicId/complete
    - expect: status 422 com `error: "UPLOAD_SIZE_MISMATCH"`
  3. GET /videos/:publicId
    - expect: `status === "failed"` e `failureReason === "UPLOAD_SIZE_MISMATCH"`
  4. `HeadObject` do `source_key` no bucket
    - expect: objeto inexistente (404)

#### 2.3. not-in-draft

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Marcar o vídeo como `ready` direto no banco e chamar POST /videos/:publicId/complete
    - expect: status 409 com `error: "VIDEO_NOT_IN_DRAFT"`
