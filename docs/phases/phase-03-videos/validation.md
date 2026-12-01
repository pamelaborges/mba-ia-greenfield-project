---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-30T19:10:22-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30T19:08:53-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "Quem pode fazer streaming/download na Fase 03 (publicação só chega na Fase 04)"
    resolved_by: clarification
  - id: MD-1
    status: resolved
    summary: "Sem TD para formatos aceitos e validação do limite de 10GB no upload"
    resolved_by: phase-03-videos/TD-13
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — tecnologia de fila"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — biblioteca cliente S3"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — organização de buckets e chaves"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — estratégia de upload de 10GB"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — rascunho e sinal de conclusão do upload"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — formato de execução do worker"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — integração com o FFmpeg"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — como o worker lê o arquivo de origem"
    resolved_by: phase-03-videos/TD-08
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — identificador da URL única"
    resolved_by: phase-03-videos/TD-09
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — entrega do vídeo (streaming e download)"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — ciclo de status e política de falha"
    resolved_by: phase-03-videos/TD-11
  - id: OQ-12
    status: resolved
    summary: "TD-12 pending — provisionamento de storage e fila em dev/testes"
    resolved_by: phase-03-videos/TD-12
  - id: OQ-13
    status: resolved
    summary: "TD-13 pending — política de aceitação do arquivo de upload"
    resolved_by: phase-03-videos/TD-13
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._ — Checado explicitamente: `phase-03-videos/TD-10` (mídia via URL pré-assinada) contra `next-frontend-config-base/TD-03` (BFF estrito). A TD-10 registra na própria decisão o estreitamento do BFF estrito para **dados de API**, com mídia servida por URL pré-assinada de vida curta emitida depois da autorização. A herdada trata do caminho de chamadas à API (`API_URL` server-only), que permanece intacto, então não há conflito aberto. `phase-03-videos/TD-12` (MinIO/Redis reais nos testes) é compatível com `## Testing Requirements` ("Integration: real capture service (Mailpit) or local adapter"). O texto divergente da skill `testing-guide-nestjs-project/references/external-systems.md` não é uma TD herdada e entra como entregável da fase, conforme a própria TD-12.

### Unresolved Open Questions

_None._

## Resolved Issues

- **AMB-1** _(resolved_by clarification)_ — Quem pode fazer streaming/download na Fase 03. Clarificação (opção a): na Fase 03, **somente o dono do canal (autenticado)** reproduz e baixa os próprios vídeos. Acesso anônimo a vídeos publicados entra na Fase 04, junto com visibilidade (público/unlisted) e o fluxo de rascunho → publicação. Registrado também na nota da TD-10.
- **MD-1** _(resolved_by phase-03-videos/TD-13)_ — Sem TD para formatos aceitos e validação do limite de 10GB no upload. TD-13 adicionada ao documento de decisões da fase (research, edição do slice existente) e decidida como Option A.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 pending — tecnologia de fila. Decidida: A (BullMQ + Redis).
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 pending — biblioteca cliente S3. Decidida: A (`@aws-sdk/client-s3` + presigner).
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 pending — organização de buckets e chaves. Decidida: A (bucket único, prefixo por vídeo).
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 pending — estratégia de upload de 10GB. Decidida: A (multipart pré-assinado).
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 pending — rascunho e sinal de conclusão do upload. Decidida: A (conclusão confirmada pelo cliente) + faxineiro.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 pending — formato de execução do worker. Decidida: A (container separado, app context do Nest).
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 pending — integração com o FFmpeg. Decidida: A (`spawn` direto).
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 pending — como o worker lê o arquivo de origem. Decidida: A (URL pré-assinada como input do FFmpeg).
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 pending — identificador da URL única. Decidida: B (slug curto + unicidade + retry).
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 pending — entrega do vídeo (streaming e download). Decidida: A (302 para GET pré-assinado).
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 pending — ciclo de status e política de falha. Decidida: A (cinco estados).
- **OQ-12** _(resolved_by phase-03-videos/TD-12)_ — TD-12 pending — provisionamento de storage e fila em dev/testes. Decidida: A (serviços reais no Compose).
- **OQ-13** _(resolved_by phase-03-videos/TD-13)_ — TD-13 pending — política de aceitação do arquivo de upload. Decidida: A (dois pontos + allowlist + parte de 64 MiB).
