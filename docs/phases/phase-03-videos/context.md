---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-04-22T07:43:28-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30T19:08:53-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-07-27T20:00:56-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-07-27T20:00:56-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-07-27T20:00:56-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-07-27T20:00:56-03:00"
  docs/phases/phase-02-auth/context.md: "2026-07-27T20:00:56-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-07-27T20:00:56-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-11-30T19:10:11-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-04-22T07:43:28-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Não especificado no `project-plan.md`._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:**

- `nestjs-project/` — carrega todas as 13 TDs desta fase: módulo de vídeos, integrações com storage e fila, worker de FFmpeg e endpoints de entrega. _(o bloco da Fase 03 no `project-plan.md` descreve a fase apenas em termos de capacidade e não nomeia nenhum diretório; a atribuição vem do documento de decisões desta fase)_

**Deferred subprojects:**

- `next-frontend/` — nenhuma implementação nesta fase. A interface de vídeo pertence às Fases 04/05. Ainda assim o subprojeto é restringido pelas TDs `Cross-layer` desta fase (TD-04, TD-05, TD-09, TD-10, TD-13), que definem o handshake de upload, o formato da URL do vídeo e o contrato de reprodução/download que ele consumirá depois.

**Sequencing notes:** `> Depende de: Fase 01, Fase 02`. Resumo da fase no plano: "Upload de arquivos grandes sem travar o sistema, processamento automático do vídeo e geração de URL única."

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta — `> Depende de: Fase 01`
- **Phase 04:** Gerenciamento de Vídeos e Canal — `> Depende de: Fase 02, Fase 03`

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Tecnologia de Fila para o Processamento de Vídeo em Segundo… | decided | A (BullMQ + Redis) | bullmq, @nestjs/bullmq |
| phase-03-videos/TD-02 | phase | Backend | Biblioteca Cliente S3 para o Object Storage | decided | A (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
| phase-03-videos/TD-03 | phase | Backend | Organização de Buckets e Chaves de Objeto | decided | A (Bucket único, prefixo por vídeo) | — |
| phase-03-videos/TD-04 | phase | Cross-layer | Estratégia de Upload para Arquivos de até 10GB | decided | A (Upload multipart do S3 com URLs pré-assinadas) | — |
| phase-03-videos/TD-05 | phase | Cross-layer | Pré-cadastro do Rascunho e Sinal de Conclusão do Upload | decided | A (Conclusão confirmada pelo cliente) + faxineiro agendado emprestado da Option C | — |
| phase-03-videos/TD-06 | phase | Backend | Formato de Execução do Worker de Vídeo | decided | A (Container separado rodando um application context standalone do Nest) | — |
| phase-03-videos/TD-07 | phase | Backend | Forma de Integração com o FFmpeg | decided | A (`child_process.spawn` direto de `ffmpeg` / `ffprobe`, FFmpeg instalado na imagem do worker) | — |
| phase-03-videos/TD-08 | phase | Backend | Como o Worker Lê o Arquivo de Origem | decided | A (O FFmpeg lê direto de uma URL pré-assinada) | — |
| phase-03-videos/TD-09 | phase | Cross-layer | Identificador da URL Única do Vídeo | decided | B (Slug curto aleatório com constraint de unicidade e retry) | — |
| phase-03-videos/TD-10 | phase | Cross-layer | Entrega do Vídeo — Streaming e Download | decided | A (`302` redirecionando para um GET pré-assinado de vida curta) | — |
| phase-03-videos/TD-11 | phase | Backend | Ciclo de Status do Vídeo e Política de Falha no Processamen… | decided | A (Cinco estados — `draft → uploaded → processing → ready | failed`) | — |
| phase-03-videos/TD-12 | phase | Repo-wide | Provisionamento de Storage e Fila em Desenvolvimento e Tes… | decided | A (MinIO e broker de fila reais no Compose, usados por dev e por todos os níveis de teste) | — |
| phase-03-videos/TD-13 | phase | Cross-layer | Política de Aceitação do Arquivo de Upload (formatos, limite… | decided | A (Validação em dois pontos, allowlist de MIME e parte fixa de 64 MiB definida pelo servidor) | — |

`Renders in` column omitted: no TD in the kept set sets the field (all `—`).

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-02, phase-03-videos/TD-03, phase-03-videos/TD-12 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-12 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-04, phase-03-videos/TD-13 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-05, phase-03-videos/TD-11 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-11 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-07 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-09 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-10 |
| Download do vídeo pelo usuário | phase-03-videos/TD-10 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** é a única opção que combina módulo NestJS first-party, retry/backoff/DLQ como configuração em vez de construção manual, e um padrão que já existe na própria skill `testing-guide-nestjs-project` do projeto. A Option B é genuinamente atraente por evitar um serviço novo e por permitir o enfileiramento transacional, e é a escolha certa se o objetivo for a menor superfície de infraestrutura possível; o que pesa contra ela é a ausência de integração com NestJS e de qualquer precedente no projeto, o que joga custo para dentro de cada SI da fase.
**Libraries:** bullmq, @nestjs/bullmq

### phase-03-videos/TD-02

**Recommendation:** é a única opção que assina partes individuais de multipart de forma limpa, que é o mecanismo em que a exigência dos 10GB se apoia, e mantém a troca MinIO-em-dev/S3-em-produção como mudança de configuração. Embrulhe num `StorageModule` do próprio projeto, espelhando como o `MailModule` embrulha o transporte de e-mail.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

### phase-03-videos/TD-03

**Recommendation:** atende à preocupação com crescimento através de regras de ciclo de vida escopadas por prefixo, mantendo a infraestrutura desta fase em um único bucket. A Option B é o formato melhor a longo prazo e vale revisitar quando os thumbnails passarem a ser servidos publicamente nas Fases 04/05; separar naquele momento é uma cópia, não um redesenho, porque a chave já carrega o tipo do ativo.
**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** é a única opção que simultaneamente mantém a API fora do caminho dos dados *e* oferece retomabilidade, que são as duas exigências duras. A Option B é uma alternativa legítima e seria preferível se a prioridade fosse minimizar o trabalho do frontend, já que as bibliotecas cliente do tus eliminam a lógica de fatiamento; a troca é que a API vira gargalo de banda. Vale notar que a complexidade de cliente da Option A cai nas Fases 04/05, não aqui — esta fase entrega os três endpoints e os prova com testes.
**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** **Option A (conclusão confirmada pelo cliente)**, com um faxineiro agendado emprestado da Option C para abortar multiparts abandonados e expirar rascunhos parados. A A é a única opção em que a API valida o objeto antes de enfileirar, e é a mais testável; a C sozinha é lenta demais para o caminho feliz, mas é a ferramenta certa para as sobras. A Option B merece ser revisitada em produção, onde eventos de storage são mais confiáveis do que clientes.

**Note:** O faxineiro é um job repetível na própria fila da TD-01, executado pelo worker da TD-06: aborta o multipart e marca como `failed` os rascunhos parados em `draft` além de um prazo configurável (padrão 24h). Nenhuma infraestrutura de agendamento nova.
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** é a única opção que satisfaz o diagrama de arquitetura e a exigência de isolamento reaproveitando os módulos existentes. O Dockerfile extra é um custo único; o modo de falha da Option B (um processamento de 10GB travando a API) é precisamente o que a fase pretende evitar.
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** para duas operações (extrair metadados e recortar um frame) o wrapper agrega pouco, e assumir uma dependência que não publica há mais de um ano para economizar um punhado de linhas é uma troca ruim. O `spawn` direto também entrega o stderr cru de que o catálogo de erros da TD-11 precisa. Escolha a Option B se você espera que o worker cresça para transcodificação de verdade (múltiplas resoluções, empacotamento HLS) na Fase 05, onde a API fluente começaria a compensar.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** é a única opção cujo custo não cresce com o tamanho do arquivo, que é o ponto inteiro da exigência dos 10GB, e dispensa dimensionar um volume temporário. Configure o TTL da URL com folga generosa sobre a duração esperada do job. A Option B é o plano B mais seguro caso a leitura de rede do FFmpeg se mostre instável contra o MinIO durante a implementação; essa troca deve ser redecidida com evidência, não presumida.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** é a única opção que satisfaz "curta", "não-enumerável" e "sem dependência nova" ao mesmo tempo, e reaproveita um tratamento de colisão já provado neste código. A Option A é o atalho pragmático se você concluir que o "curta" do project-plan é orientação e não requisito — se for por esse caminho, diga isso explicitamente na decisão, já que é a única exigência que ela não cumpre.
**Libraries:** —

### phase-03-videos/TD-10

**Recommendation:** mantém a API fora do caminho da mídia, obtém a semântica correta de `206` do storage em vez de código escrito à mão, e é o que o diagrama de arquitetura já descreve. Registre explicitamente na decisão que isso estreita a regra de BFF estrito para *dados de API apenas*, com mídia servida por URLs pré-assinadas de vida curta. A Option C é a resposta certa para um produto de streaming real e é a evolução natural na Fase 05; está fora de escopo aqui.

**Note:** Tensão com `next-frontend-config-base/TD-03` resolvida explicitamente: a regra de BFF estrito passa a valer para **dados de API**; mídia (bytes de vídeo e thumbnail) é servida por URLs pré-assinadas de vida curta emitidas pela API depois da checagem de autorização. Na Fase 03 a autorização de streaming/download é restrita ao dono do canal (clarificação do AMB-1 em `docs/phases/phase-03-videos/validation.md`); acesso anônimo a vídeos publicados entra na Fase 04 junto com a visibilidade.
**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** o estado extra `uploaded` é o que separa "o usuário nunca terminou de enviar" de "o worker está atrasado", e essas situações pedem respostas diferentes; o custo é um valor a mais no enum. Persista o motivo da falha na linha independentemente da opção escolhida, já que os dados de job falho da fila não são duráveis a longo prazo. Qualquer que seja a escolha, defina as transições como a lista autoritativa no Data Model do plano — e lembre que um enum novo precisa ser adicionado ao `MANAGED_TYPES` em `src/database/migrations.integration-spec.ts`, ou o teste de migrations volta a quebrar em reexecuções.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** o risco genuíno da fase está concentrado em multipart pré-assinado, entrega com `Range` e o repasse pela fila, e nenhum desses pode ser exercitado contra um filesystem. Tratar storage e broker exatamente como PostgreSQL e Mailpit também é a escolha mais coerente com a postura de testes que o projeto já adota. Qualquer que seja a decisão, o `testing-guide-nestjs-project/references/external-systems.md` precisa ser atualizado nesta fase para a skill parar de contradizer o código — deixá-lo desatualizado violaria por si só o critério de consistência de documentação do desafio.
**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** o teto de 10GB vira uma regra aplicada duas vezes (antecipada, para não desperdiçar banda, e confirmada contra o storage, para não confiar no cliente), e o servidor mantém o controle do número de partes. Use parte fixa de 64 MiB e a allowlist de quatro MIME types acima. A verificação de que o arquivo é realmente um vídeo fica com o ffprobe no worker (TD-07), e a falha dele leva o vídeo a `failed` com motivo persistido (TD-11). A Option C pode entrar depois como campo opcional, sem quebrar o contrato.
**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.
**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.
**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.
**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.
**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.
**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.
**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.
**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.
**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.
**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.
**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.
**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.
**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use.
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection. (2) **Single cookie to manage** simplifies logout and avoids the orphan-cookie failure mode. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets the RSC layout render authenticated chrome without a per-render `/auth/me` round-trip.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh). Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions. (2) **Aligned with shadcn's canonical form primitive.** (3) **Zod-first developer ergonomics match the rest of the FE foundation** — the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment** — Route Handlers were named as the BFF surface; every mutation stays visible under `app/api/**`. (2) **Test scaffold already exists** for Route-Handlers-as-functions. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint. (2) **Single integration pattern across both flows** — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** É a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger

### openapi-docs-nestjs/TD-02

**Recommendation:** O custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

### next-frontend-config-base/TD-01

**Recommendation:** Three converging reasons. (1) **Type-inference matches the FE's strict-TS culture** — `lib/env.ts` exports a typed `env` object with no `as` casts. (2) **Ecosystem gravity in Next.js / React 19** — Zod is the de-facto schema language for App Router. (3) **Direct enablement of TD-02 Option A (`@t3-oss/env-nextjs`)** — t3-env's first-citizen validator. Backend parity with Joi is not load-bearing: env schemas are not shared FE↔BE.
**Libraries:** zod

### next-frontend-config-base/TD-02

**Recommendation:** The only option that combines (i) **type-level NEXT_PUBLIC_ prefix enforcement**, (ii) **runtime Proxy-based leak detection**, and (iii) **single-file, single-import-path consumer ergonomics**. Option B reaches roughly the same structural outcome at higher cost with a weaker guarantee. Option C is unsafe at any non-trivial team size.
**Libraries:** @t3-oss/env-nextjs

### next-frontend-config-base/TD-03

**Recommendation:** Aligned with the BFF testing strategy and architectural commitment already documented in `next-frontend/CLAUDE.md` (Route Handlers as the only NestJS caller; BFF tests stub `fetch` via MSW). Eliminates CORS, eliminates public exposure of the backend URL, and produces the smallest correct foundation. Option B's `NEXT_PUBLIC_API_URL` is a future-proofing concession with no current consumer — adding a public key later is a non-breaking change, while removing one is breaking.
**Libraries:** —

### next-frontend-openapi-typing/TD-01

**Recommendation:** Three reinforcing reasons. (1) **Strict BFF makes the SDK surface valueless on the client.** Only Route Handlers ever call the upstream Nest; they already use `fetch`. (2) **Types-first matches the rest of the FE foundation** — one `.d.ts` file imported wherever the contract is touched. (3) **MSW typing is solved by the same `paths` symbol.** The marginal cost of adding `openapi-fetch` (~6KB, server-side only) is small enough to recommend the types + thin-client pair.
**Libraries:** openapi-typescript, openapi-fetch

### next-frontend-openapi-typing/TD-02

**Recommendation:** Three reasons. (1) **Preserves the compose-stack independence** that `next-frontend-config-base/TD-03` calls out as the current architecture. (2) **Drift is eliminated structurally when paired with TD-03's CI freshness check** — the check runs the sync script and asserts no diff on either `openapi.json` or `types.gen.ts`, so a backend PR that forgets to re-sync fails CI. (3) **The committed local file is a real artifact in PR review** — reviewers see the contract change in `next-frontend/openapi.json`'s diff at the same time as the backend change.
**Libraries:** —

### next-frontend-openapi-typing/TD-03

**Recommendation:** It is the only option that makes contract drift both visible (in PR diffs) and impossible to merge accidentally (CI fail). The complexity premium over Option A is one CI step. Option A is acceptable as a temporary state until the CI pipeline lands; downgrading from C to A is reversible but upgrading to C later requires explaining `types.gen.ts` history in a separate commit.
**Libraries:** —

### next-frontend-openapi-typing/TD-04

**Recommendation:** It is the only option that (i) handles pass-through and reshape with the same mechanism, (ii) gives a single grep target for "what shape does the BFF expose", and (iii) decouples Component imports from App Router file paths. Make `lib/api/contracts.ts` the only file that imports `paths` from `types.gen.ts`; every other consumer imports from `contracts.ts`.
**Libraries:** —

### next-frontend-openapi-typing/TD-05

**Recommendation:** Reasons: (1) **Determinism over auto-generation** — BFF integration tests assert on specific values; randomized fixtures are anti-helpful. (2) **Coherence with TD-01** — `openapi-typescript`'s `paths` type is the single contract anchor. (3) **Scale fit** — the manual cost is negligible at this stage.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred. |

## UI Inventory

_No screen inventory — UI↔API sync deferred. Run /screen-inventory phase-03-videos and then rerun /plan-context phase-03-videos to activate UI checks._

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | TD refs |
|-----------|--------|-----------|---------|
| _None._ | | | |

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

_Suffix convention: `*.spec.ts` (unit), `*.integration-spec.ts` (integração com DB/serviços reais), `*.e2e-spec.ts` (HTTP via supertest, em `test/`). Integração e e2e compartilham um único banco de teste e devem rodar com `--runInBand`._

### next-frontend

_Subprojeto adiado nesta fase — nenhum artefato de frontend é criado ou modificado na Fase 03. A skill `testing-guide-next-frontend` existe e passa a valer quando a interface de vídeo for implementada nas Fases 04/05._
