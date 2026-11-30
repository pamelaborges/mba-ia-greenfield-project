---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: nestjs-project/test/videos-upload-resume.e2e-spec.ts
---

# GET /videos/:publicId/upload Test Plan

## Application Overview

`GET /videos/:publicId/upload` permite retomar um upload interrompido: a API consulta no storage quais partes do multipart já foram recebidas e devolve URLs pré-assinadas novas apenas para as partes que faltam. Só o dono do canal acessa, e só enquanto o vídeo está em `draft`.

## Test Scenarios

### 1. Retomada do upload

**Setup:** `beforeAll` sobe `AppModule` com pipes/filtros globais (part size de teste de 5 MiB via `setup-test-env.ts`); `beforeEach` limpa as tabelas, cria e confirma o usuário dono e obtém o token; cria um rascunho com `fileSize` de 3 partes via `POST /videos`. Usa MinIO, Redis e PostgreSQL reais.

#### 1.1. lists-uploaded-and-missing-parts

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. PUT da parte 1 (5 MiB) na URL `parts[0].url` devolvida pelo `POST /videos`
    - expect: storage responde 200 com header `ETag`
  2. GET /videos/:publicId/upload com o token do dono
    - expect: status 200 com `uploadedParts` igual a `[1]`
    - expect: `parts` contém apenas `partNumber` 2 e 3

#### 1.2. resumed-urls-accept-missing-parts

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Depois do cenário 1.1, PUT das partes 2 e 3 nas URLs devolvidas pela retomada
    - expect: storage responde 200 para ambas
  2. GET /videos/:publicId/upload
    - expect: `uploadedParts` igual a `[1, 2, 3]` e `parts` vazio

### 2. Acesso e estado

**Setup:** mesmo do grupo 1, mais um segundo usuário confirmado com token próprio.

#### 2.1. other-user-gets-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. GET /videos/:publicId/upload com o token do segundo usuário
    - expect: status 404 com `error: "VIDEO_NOT_FOUND"`

#### 2.2. not-in-draft-gets-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-30T22:18:30Z

**Steps:**
  1. Marcar o vídeo como `uploaded` direto no banco (o fluxo de conclusão é coberto em `videos-complete.plan.md`)
    - expect: linha atualizada
  2. GET /videos/:publicId/upload
    - expect: status 409 com `error: "VIDEO_NOT_IN_DRAFT"`
