---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-30T19:10:22-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-11-30T19:10:11-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30T19:08:53-03:00"
  docs/project-plan.md: "2026-04-22T07:43:28-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-07-27T20:00:56-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-07-27T20:00:56-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-07-27T20:00:56-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar upload de vídeos de até 10GB sem travar a API (pré-cadastro automático como rascunho, multipart direto no object storage), processamento automático em segundo plano por fila e worker (extração de duração e metadados, geração de thumbnail), URL única por vídeo, reprodução via streaming e download, com object storage, fila e worker subindo no Docker Compose.

---

## Step Implementations

### SI-03.1 — Infra: dependências, imagens e serviços de storage e fila no Compose

**Description:** Instala as bibliotecas decididas e sobe MinIO e Redis no Compose. Prepara a imagem do worker com FFmpeg, base de tudo que vem depois nesta fase.

**Technical actions:**

1. Instalar `bullmq@^5.81.6`, `@nestjs/bullmq@^11.0.5`, `@aws-sdk/client-s3@^3.1181.0` e `@aws-sdk/s3-request-presigner@^3.1181.0` (versões CJS fixadas em `library-refs.md`) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`)
2. Adicionar `minio` (`minio/minio`, portas `9000`/`9001`, healthcheck em `/minio/health/live`) e `redis` (`redis:7-alpine`, healthcheck `redis-cli ping`) ao `nestjs-project/compose.yaml`; `nestjs-api` passa a depender de ambos com `condition: service_healthy` (per `phase-03-videos/TD-12`)
3. Criar `nestjs-project/Dockerfile.worker` — `node:25.6.0-slim` + `apt install ffmpeg`, imagem própria do worker (per `phase-03-videos/TD-06`, `phase-03-videos/TD-07`)
4. Instalar `ffmpeg` também em `nestjs-project/Dockerfile.dev`, porque a suíte de testes roda no container `nestjs-api` e exercita o código do worker contra o binário real (per `phase-03-videos/TD-12`)
5. Acrescentar a `.env` e `.env.example` as variáveis `S3_ENDPOINT=http://minio:9000`, `S3_PUBLIC_ENDPOINT=http://localhost:9000`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET=streamtube`, `REDIS_HOST=redis`, `REDIS_PORT=6379`, `QUEUE_PREFIX=streamtube` e as `VIDEO_*` (hosts = nomes de serviço do Compose)

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` deixa `db`, `mailpit`, `minio` e `redis` em `running`, e `minio`/`redis` em `healthy`
- `docker compose exec redis redis-cli ping` responde `PONG`
- `curl -f http://localhost:9000/minio/health/live` responde `200` no host
- `docker compose exec nestjs-api ffprobe -version` termina com código 0

---

### SI-03.2 — Namespaces de configuração de storage, fila e vídeos

**Description:** Cria os namespaces `storage`, `queue` e `videos` no padrão `registerAs` herdado, com validação Joi. Também prepara o ambiente de teste para que integração e e2e usem filas isoladas e URLs pré-assinadas alcançáveis de dentro do Compose.

**Technical actions:**

1. Criar `src/config/storage.config.ts` — `registerAs('storage')` com `endpoint`, `publicEndpoint`, `region`, `accessKeyId`, `secretAccessKey`, `bucket` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`; padrão `phase-01-configuracao-base/TD-03`)
2. Criar `src/config/queue.config.ts` — `registerAs('queue')` com `host`, `port`, `prefix` (per `phase-03-videos/TD-01`)
3. Criar `src/config/videos.config.ts` — `registerAs('videos')` com `maxFileSizeBytes` (default 10737418240), `uploadPartSizeBytes` (default 67108864), `allowedContentTypes`, `uploadUrlTtlSeconds`, `deliveryUrlTtlSeconds`, `processingUrlTtlSeconds`, `draftTtlHours` (default 24), `draftSweepIntervalMs` (default 3600000) (per `phase-03-videos/TD-13`, `phase-03-videos/TD-05`, `phase-03-videos/TD-10`)
4. Estender `src/config/env.validation.ts` com as novas variáveis (`S3_*` obrigatórias, `REDIS_*`/`QUEUE_PREFIX`/`VIDEO_*` com default) e carregar os três namespaces no `ConfigModule.forRoot` do `AppModule` (padrão `phase-01-configuracao-base/TD-02`)
5. Criar `src/test/setup-test-env.ts` e registrá-lo em `setupFiles` (jest unit/integração em `package.json` e `test/jest-e2e.json`, depois de `dotenv/config`): `QUEUE_PREFIX=streamtube-test` (o `video-worker` do Compose não consome jobs dos testes), `S3_PUBLIC_ENDPOINT` igual a `S3_ENDPOINT` (os testes rodam dentro da rede do Compose) e `VIDEO_UPLOAD_PART_SIZE_BYTES=5242880` (permite testar multipart com poucos MB)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: novas variáveis obrigatórias e defaults | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — variáveis de ambiente e serviços precisam existir

**Acceptance criteria:**

- Subir a aplicação sem `S3_ENDPOINT` falha no boot com erro de validação de env que cita a variável
- Sem `VIDEO_MAX_FILE_SIZE_BYTES` no ambiente, o namespace `videos` resolve `maxFileSizeBytes = 10737418240`
- Sem `VIDEO_UPLOAD_PART_SIZE_BYTES` no ambiente, o namespace `videos` resolve `uploadPartSizeBytes = 67108864`

---

### SI-03.3 — StorageModule sobre o S3 (MinIO)

**Description:** Embrulha o AWS SDK v3 num `StorageModule` do projeto, como o `MailModule` faz com o transporte de e-mail. O módulo concentra multipart, URLs pré-assinadas, leitura de metadados e gravação de objetos, e garante o bucket no boot.

**Technical actions:**

1. Criar `src/storage/storage.constants.ts` — tokens `S3_CLIENT` e `S3_PUBLIC_SIGNER` (`as const`) (per `phase-03-videos/TD-02`)
2. Criar `src/storage/storage.module.ts` — providers `S3_CLIENT` (endpoint interno) e `S3_PUBLIC_SIGNER` (endpoint público, só assina), ambos `new S3Client({ forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' })` a partir de `storageConfig`; exporta `StorageService` (per `phase-03-videos/TD-02`, ver `library-refs.md` → Checksums e Endpoint de assinatura)
3. Criar `src/storage/storage.service.ts` — `onModuleInit` garante o bucket (`HeadBucket` → `CreateBucket`, tolerando `BucketAlreadyOwnedByYou`); `createMultipartUpload`, `presignUploadPart`, `listUploadedParts` (pagina `ListParts`), `completeMultipartUpload`, `abortMultipartUpload` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`)
4. Em `StorageService`: `headObject`, `putObject`, `deleteObject` e `presignGetObject(key, { expiresIn, contentDisposition?, signer: 'public' | 'internal' })`. A URL `internal` é a que o worker entrega ao FFmpeg (per `phase-03-videos/TD-08`, `phase-03-videos/TD-10`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: MinIO real — multipart via URLs pré-assinadas (PUT de partes + ListParts + Complete), abort, head, GET pré-assinado com `Range` → 206, `contentDisposition` refletido no header | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilation test | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.2 — `storageConfig` precisa existir

**Acceptance criteria:**

- Com o MinIO sem o bucket, o boot da aplicação cria `S3_BUCKET`, e um segundo boot não falha
- Partes enviadas por `PUT` HTTP simples (sem headers de checksum) para as URLs de `presignUploadPart` são aceitas, e `completeMultipartUpload` produz um objeto com a soma dos tamanhos
- Um `GET` com `Range: bytes=0-99` na URL de `presignGetObject` retorna `206` com 100 bytes
- `abortMultipartUpload` descarta as partes: `ListParts` do mesmo `UploadId` passa a falhar com `NoSuchUpload`

---

### SI-03.4 — Entidade Video e migration CreateVideos

**Description:** Cria a tabela `videos` ligada ao canal, com o enum de status de cinco estados. O teste de migrations é ajustado para tratar a tabela e o enum novos.

**Technical actions:**

1. Criar `src/videos/videos.constants.ts` — enum `VideoStatus` (`draft`, `uploaded`, `processing`, `ready`, `failed`), mapa `VIDEO_CONTENT_TYPE_EXTENSIONS` (allowlist MIME → extensão), `VIDEO_FAILURE_REASONS` e builders `buildSourceKey(id, ext)` / `buildThumbnailKey(id)` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-11`, `phase-03-videos/TD-13`)
2. Criar `src/videos/entities/video.entity.ts` — `@Entity('videos')` com os campos, índices e transformers de `bigint`/`numeric` → `number` exatamente como em `### Data Model → Video`; `@ManyToOne(() => Channel, (channel) => channel.videos)` com `@JoinColumn({ name: 'channel_id' })`
3. Adicionar `@OneToMany(() => Video, (video) => video.channel)` em `src/channels/entities/channel.entity.ts` (rule: os dois lados da relação)
4. Gerar `src/database/migrations/<timestamp>-CreateVideos.ts` via `npm run migration:generate -- src/database/migrations/CreateVideos` e revisar enum, FKs, índices e unicidade
5. Em `src/database/migrations.integration-spec.ts`, incluir a migration nova, `videos` em `MANAGED_TABLES` e `videos_status_enum` em `MANAGED_TYPES`; em `src/test/create-test-data-source.ts`, `cleanAllTables` passa a apagar `videos` antes de `channels`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: default `status = 'draft'`, unicidade de `public_id` e `source_key`, FK para canal, `file_size` de 10 GiB volta como `number`, `metadata` jsonb | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: `CreateVideos` aplica e reverte; reexecução idempotente com o enum novo | `src/database/migrations.integration-spec.ts` |

**Dependencies:** SI-03.1 — banco no Compose; nenhuma dependência de código

**Acceptance criteria:**

- `npm run migration:run` cria `videos` e o tipo `videos_status_enum`
- Inserir um vídeo sem `status` grava `draft`
- Inserir dois vídeos com o mesmo `public_id` falha por violação de unicidade
- Inserir um vídeo com `channel_id` inexistente falha por violação de FK
- `npm run migration:revert` remove `videos` e `videos_status_enum` sem afetar `channels`

---

### SI-03.5 — QueueModule (BullMQ) e producer de processamento

**Description:** Configura a conexão BullMQ com o Redis e registra as filas `video-processing` e `video-maintenance`. Cria também o producer que a API usa para enfileirar o processamento de um vídeo.

**Technical actions:**

1. Criar `src/queue/queue.constants.ts` — `VIDEO_PROCESSING_QUEUE = 'video-processing'`, `VIDEO_MAINTENANCE_QUEUE = 'video-maintenance'`, nomes de job (`process-video`, `sweep-stale-drafts`) e `VIDEO_PROCESSING_JOB_OPTIONS` (`attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-11`)
2. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` injetando `queueConfig.KEY` (`connection: { host, port }`, `prefix`) + `BullModule.registerQueue` das duas filas; exporta `BullModule` (per `phase-03-videos/TD-01`)
3. Criar `src/videos/video-processing.producer.ts` — `VideoProcessingProducer.enqueue(videoId)` com `@InjectQueue(VIDEO_PROCESSING_QUEUE)`, `queue.add('process-video', { videoId }, { jobId: videoId, ...VIDEO_PROCESSING_JOB_OPTIONS })` (per `phase-03-videos/TD-01`, `### Events/Messages → video-processing`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `QueueModule` | Unit: compilation test | `src/queue/queue.module.spec.ts` |
| `VideoProcessingProducer` | Integration: Redis real — job criado com `jobId = videoId`, payload `{ videoId }`, `attempts = 3`; dois `enqueue` do mesmo id resultam em um job | `src/videos/video-processing.producer.integration-spec.ts` |

**Dependencies:** SI-03.2 — `queueConfig` precisa existir

**Acceptance criteria:**

- `enqueue(videoId)` cria na fila `video-processing` um job `process-video` com payload `{ videoId }` e `jobId = videoId`
- Chamar `enqueue` duas vezes para o mesmo `videoId` mantém um único job na fila
- Jobs criados com `QUEUE_PREFIX=streamtube-test` ficam sob o prefixo de teste no Redis, sem aparecer no prefixo `streamtube`

---

### SI-03.6 — Iniciar upload: POST /videos (pré-cadastro do rascunho)

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-create.plan.md`
**Authorization:** Authenticated — o vídeo é criado no canal do usuário do token

**Description:** Pré-cadastra o vídeo como `draft`, abre o multipart no storage e devolve as URLs pré-assinadas das partes. Nenhum byte de vídeo passa pela API.

**Technical actions:**

1. Criar `src/videos/exceptions/video.exceptions.ts` — subclasses de `DomainException` para todos os códigos HTTP do `### Error Catalog` (`VIDEO_NOT_FOUND`, `FILE_TOO_LARGE`, `UNSUPPORTED_VIDEO_TYPE`, `VIDEO_NOT_IN_DRAFT`, `UPLOAD_INCOMPLETE`, `UPLOAD_SIZE_MISMATCH`, `VIDEO_NOT_READY`) (herdado `phase-02-auth/TD-07`)
2. Criar `src/videos/public-id.util.ts` — `generatePublicId()`: 11 caracteres base64url de `crypto.randomBytes(8)` (per `phase-03-videos/TD-09`)
3. Criar `src/videos/dto/initiate-upload.dto.ts` e `src/videos/dto/upload-session-response.dto.ts` — campos e regras de `### API Contracts → POST /videos` e `#### Validation Rules — videos` (herdado `phase-02-auth/TD-06`)
4. Criar `src/videos/videos.service.ts` com `initiateUpload(userId, dto)`: resolve o canal do usuário; aplica teto de tamanho (413) e allowlist (415) a partir de `videosConfig`; calcula `partSize`/`partCount`; gera `id` e `source_key`; abre o multipart; grava o rascunho com retry limitado em colisão de `public_id` (`23505`); aborta o multipart se o INSERT falhar (compensação); pré-assina as partes (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`, `phase-03-videos/TD-09`, `phase-03-videos/TD-13`)
5. Criar `src/videos/videos.controller.ts` (`@ApiTags('videos')`, `@Controller('videos')`, `POST` com `@HttpCode(201)`, `@ApiBearerAuth('access-token')` e `@ApiResponse` para 201/400/401/413/415 com `ApiErrorEnvelope`) e `src/videos/videos.module.ts` (`TypeOrmModule.forFeature([Video])`, imports `ChannelsModule` e `StorageModule`); registrar `VideosModule` no `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: tamanho 11, alfabeto base64url, valores distintos | `src/videos/public-id.util.spec.ts` |
| `VideosService.initiateUpload` | Unit: branches 413/415, cálculo de `partCount`, retry em colisão de `public_id`, compensação (abort do multipart) quando o INSERT falha (mock repo + storage) | `src/videos/videos.service.spec.ts` |
| `VideosService.initiateUpload` | Integration: DB + MinIO reais — rascunho persistido com `upload_id`, `source_key` e `part_count`; URLs aceitam PUT das partes | `src/videos/videos.service.integration-spec.ts` |
| `VideosModule` | Unit: compilation test | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.3 — storage; SI-03.4 — entidade `Video`

**Acceptance criteria:**

- `POST /videos` com `{ fileName: "aula.mp4", fileSize: 12582912, contentType: "video/mp4" }` retorna `201` com `status: "draft"`, `publicId` de 11 caracteres, `title: "aula"` e `parts` com `partCount` URLs
- A linha criada em `videos` tem `status = 'draft'`, `channel_id` do canal do usuário e `upload_id` preenchido, antes de qualquer byte ser enviado
- `POST /videos` com `fileSize: 10737418241` retorna `413` com `error: "FILE_TOO_LARGE"`, sem criar linha nem multipart
- `POST /videos` com `contentType: "application/pdf"` retorna `415` com `error: "UNSUPPORTED_VIDEO_TYPE"`
- `POST /videos` sem `fileSize` retorna `400`
- `POST /videos` sem `Authorization` retorna `401`
- Dois `POST /videos` seguidos geram `publicId` diferentes

---

### SI-03.7 — Retomar upload: GET /videos/:publicId/upload

**Route:** GET /videos/:publicId/upload
**Test Specs:** see `nestjs-project/specs/videos-upload-resume.plan.md`
**Authorization:** Owner

**Description:** Permite retomar um upload interrompido. A API consulta no storage as partes já recebidas e devolve URLs novas apenas para as que faltam, atendendo à exigência de retomada do `project-plan.md`.

**Technical actions:**

1. Em `VideosService`, criar `findOwnedOrFail(publicId, userId)`: busca por `public_id` com join no canal e lança `VideoNotFoundException` quando o vídeo não existe ou é de outro canal (per `### Authorization Matrix`)
2. Em `VideosService`, criar `getUploadSession(publicId, userId)`: exige `draft` (senão `VIDEO_NOT_IN_DRAFT`), chama `storage.listUploadedParts(source_key, upload_id)` e pré-assina só as partes ausentes (per `phase-03-videos/TD-04`)
3. Criar `src/videos/dto/upload-progress-response.dto.ts` — shape de `### API Contracts → GET /videos/:publicId/upload`
4. Adicionar `GET :publicId/upload` em `VideosController` com `@ApiResponse` 200/401/404/409

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.findOwnedOrFail` / `getUploadSession` | Unit: não-dono → 404, fora de `draft` → 409, só partes ausentes são pré-assinadas | `src/videos/videos.service.spec.ts` |
| `VideosService.getUploadSession` | Integration: DB + MinIO reais — após PUT da parte 1 de 3, `uploadedParts = [1]` e `parts` com as partes 2 e 3 | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.6 — rascunho e multipart precisam existir

**Acceptance criteria:**

- Com 1 de 3 partes enviada, `GET /videos/:publicId/upload` retorna `200` com `uploadedParts: [1]` e `parts` contendo só `partNumber` 2 e 3
- As URLs devolvidas aceitam `PUT` das partes faltantes, e depois disso `uploadedParts` lista as 3
- `GET /videos/:publicId/upload` feito por outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `GET /videos/:publicId/upload` de um vídeo `uploaded` retorna `409` com `error: "VIDEO_NOT_IN_DRAFT"`

---

### SI-03.8 — Concluir upload: POST /videos/:publicId/complete

**Route:** POST /videos/:publicId/complete
**Test Specs:** see `nestjs-project/specs/videos-complete.plan.md`
**Authorization:** Owner

**Description:** Fecha o multipart no servidor e confirma no storage o tamanho real do objeto. Depois move o vídeo para `uploaded` e enfileira o processamento: é o sinal de conclusão da TD-05.

**Technical actions:**

1. Em `VideosService`, criar `completeUpload(publicId, userId)` para `draft`: lista as partes (menos que `part_count` → `UPLOAD_INCOMPLETE`); `completeMultipartUpload` com as partes em ordem; `headObject` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-13`)
2. Na mesma operação: tamanho ≠ `file_size` ou acima do teto → `deleteObject`, vídeo `failed` com `failure_reason = 'UPLOAD_SIZE_MISMATCH'` e `upload_id = null`, lança `UploadSizeMismatchException`. Caso contrário: `status = 'uploaded'`, `upload_id = null`, grava e então `VideoProcessingProducer.enqueue(id)` (per `phase-03-videos/TD-11`)
3. Idempotência: com o vídeo já `uploaded`, apenas reenfileira (mesmo `jobId`) e retorna o mesmo corpo; com `processing`, `ready` ou `failed` → `VIDEO_NOT_IN_DRAFT` (per `### Events/Messages → video-processing`)
4. Importar `QueueModule` e prover `VideoProcessingProducer` em `VideosModule`; adicionar `POST :publicId/complete` com `@HttpCode(200)` e `@ApiResponse` 200/401/404/409/422 em `VideosController`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.completeUpload` | Unit: incompleto → 409, divergência de tamanho → `failed` + delete + 422, sucesso → `uploaded` + enqueue, idempotência em `uploaded`, 409 nos demais status | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration: DB + MinIO + Redis reais — objeto final existe com o tamanho declarado, `status = 'uploaded'`, job `process-video` com `jobId = id` na fila | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — producer; SI-03.7 — `findOwnedOrFail`

**Acceptance criteria:**

- Com todas as partes enviadas, `POST /videos/:publicId/complete` retorna `200` com `status: "uploaded"`, e um job `process-video` com o `videoId` aparece na fila `video-processing`
- Com partes faltando, `POST /videos/:publicId/complete` retorna `409` com `error: "UPLOAD_INCOMPLETE"`, e o vídeo continua `draft`
- Com bytes enviados diferentes do `fileSize` declarado, a conclusão retorna `422` com `error: "UPLOAD_SIZE_MISMATCH"`, o vídeo fica `failed` com `failureReason: "UPLOAD_SIZE_MISMATCH"` e o objeto não existe mais no bucket
- Repetir `POST /videos/:publicId/complete` com o vídeo em `uploaded` retorna `200` sem criar um segundo job
- `POST /videos/:publicId/complete` de um vídeo `ready` retorna `409` com `error: "VIDEO_NOT_IN_DRAFT"`

---

### SI-03.9 — Worker standalone: WorkerModule, entrypoint e serviço no Compose

**Description:** Cria o processo do worker como application context standalone do Nest, num container próprio. Ele reaproveita config, TypeORM, storage e fila sem servir HTTP, e a API continua sem consumir jobs.

**Technical actions:**

1. Criar `src/config/root-modules.ts` com `createRootConfigModule()` e `createRootTypeOrmModule()`, extraídos do `AppModule` atual (mesmos namespaces, Joi e `forRootAsync` com `autoLoadEntities`); `AppModule` passa a usá-los, sem mudança de comportamento (per `phase-03-videos/TD-06`; herdado `phase-01-configuracao-base/TD-03`)
2. Criar `src/video-processing/video-processing.module.ts` — imports `VideosModule` (repositório `Video`), `StorageModule` e `QueueModule`; recebe os providers do worker nas SIs seguintes. Exportar `TypeOrmModule` em `VideosModule`
3. Criar `src/worker.module.ts` (`WorkerModule`: root config + root TypeORM + `VideoProcessingModule`, sem controllers) e `src/worker.ts` (`NestFactory.createApplicationContext(WorkerModule)` + `enableShutdownHooks()`) (per `phase-03-videos/TD-06`)
4. Adicionar a `package.json` os scripts `start:worker` (`node dist/worker`) e `start:worker:dev` (`ts-node -r tsconfig-paths/register src/worker.ts`)
5. Adicionar o serviço `video-worker` ao `compose.yaml`: build `Dockerfile.worker`, mesmo volume do código, `command: npm run start:worker:dev`, `depends_on` `db`/`redis`/`minio` saudáveis, `restart: unless-stopped`, sem porta publicada (per `phase-03-videos/TD-06`, `phase-03-videos/TD-12`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilation test (application context sobe e resolve os providers) | `src/worker.module.spec.ts` |

**Dependencies:** SI-03.5 — `QueueModule`; SI-03.6 — `VideosModule`

**Acceptance criteria:**

- `docker compose up -d` deixa `video-worker` em `running`, e `docker compose logs video-worker` mostra a inicialização do application context sem erro
- O worker não abre porta HTTP: `docker compose port video-worker 3000` não retorna mapeamento
- A suíte e2e existente (`test/auth.e2e-spec.ts`, `test/app.e2e-spec.ts`) continua verde após a extração de `root-modules.ts`

---

### SI-03.10 — Integração com o FFmpeg (ffprobe e thumbnail via spawn)

**Description:** Encapsula as duas chamadas de FFmpeg da fase (extrair metadados e recortar um frame) chamando os binários direto, com timeout e stderr preservado para o diagnóstico de falha.

**Technical actions:**

1. Criar `src/video-processing/ffmpeg/ffprobe-output.parser.ts` — converte o JSON do `ffprobe -show_format -show_streams` em `{ durationSeconds, metadata: { width, height, videoCodec, audioCodec, bitRate, formatName, frameRate } }`; lança `InvalidVideoFileException` quando não há stream de vídeo ou a duração não é positiva (per `phase-03-videos/TD-07`, `phase-03-videos/TD-11`)
2. Criar `src/video-processing/ffmpeg/ffmpeg.service.ts` — `probe(input)` e `extractThumbnail(input, atSeconds): Promise<Buffer>` (`-ss` antes de `-i`, `-frames:v 1`, `-vf scale=640:-2`, saída JPEG em `pipe:1`) via `child_process.spawn`, com timeout configurável e stderr no erro; `input` aceita caminho local ou URL HTTP (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`)
3. Criar `src/test/video-fixtures.ts` — gera um vídeo de teste curto com `ffmpeg -f lavfi -i testsrc` (e áudio `sine`) num diretório temporário, para as suítes de worker e e2e
4. Registrar `FfmpegService` em `VideoProcessingModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `parseFfprobeOutput` | Unit: saída típica de MP4, arquivo só de áudio (lança), duração ausente (lança) | `src/video-processing/ffmpeg/ffprobe-output.parser.spec.ts` |
| `FfmpegService` | Integration: binário real — `probe` do vídeo gerado retorna duração ≈ fixture e dimensões corretas; `extractThumbnail` retorna JPEG (bytes `FF D8`); arquivo de texto renomeado para `.mp4` lança `InvalidVideoFileException` | `src/video-processing/ffmpeg/ffmpeg.service.integration-spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg na imagem; SI-03.9 — `VideoProcessingModule`

**Acceptance criteria:**

- `probe` de um vídeo de 3 s em 320x240 retorna `durationSeconds` entre 2,9 e 3,1, `width: 320` e `height: 240`
- `extractThumbnail(input, 1)` retorna um buffer JPEG não vazio
- `probe` de um arquivo que não é vídeo rejeita com `InvalidVideoFileException`
- Um processo do FFmpeg que excede o timeout é encerrado, e a chamada rejeita com erro que cita o timeout

---

### SI-03.11 — Processamento do vídeo no worker (status, metadados e thumbnail)

**Description:** Consome `process-video`: move o vídeo para `processing`, extrai duração e metadados lendo o original por URL pré-assinada, grava o thumbnail e conclui em `ready`. Em falha definitiva, grava `failed` com o motivo.

**Technical actions:**

1. Criar `src/video-processing/video-processing.service.ts` com `process(videoId)`: vídeo inexistente lança; `ready` é ignorado (idempotência); grava `processing`; gera URL interna (`presignGetObject` com `signer: 'internal'` e `processingUrlTtlSeconds`) e chama `ffmpeg.probe` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-11`)
2. Na mesma operação: `extractThumbnail` em `min(1, durationSeconds / 2)` → `putObject(buildThumbnailKey(id), jpeg, 'image/jpeg')` → grava `ready` com `duration_seconds`, `metadata` e `thumbnail_key` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07`)
3. Em `VideoProcessingService`, criar `markFailed(videoId, reason)`: grava `failed` e `failure_reason`, sem rebaixar um vídeo já `ready` (per `phase-03-videos/TD-11`)
4. Criar `src/video-processing/video.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE)` `extends WorkerHost`, que delega a `process`; converte `InvalidVideoFileException` em `UnrecoverableError` (com `failure_reason` `INVALID_VIDEO_FILE`). `@OnWorkerEvent('failed')`: chama `markFailed` quando `job.attemptsMade >= job.opts.attempts` ou o erro é irrecuperável (`PROCESSING_FAILED` / `INVALID_VIDEO_FILE`), registrando log em vez de relançar (rule de background jobs). Registrar os providers em `VideoProcessingModule` (per `phase-03-videos/TD-01`, ver `library-refs.md` → Retentativas)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: `ready` é ignorado, ordem das transições, cálculo do instante do thumbnail, `markFailed` não rebaixa `ready` (mocks de repo, storage e ffmpeg) | `src/video-processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration: DB + MinIO + FFmpeg reais — vídeo enviado ao bucket vira `ready` com duração/metadados e o thumbnail existe em `videos/{id}/thumbnail.jpg`; arquivo inválido lança `InvalidVideoFileException` | `src/video-processing/video-processing.service.integration-spec.ts` |
| `VideoProcessor` | Unit: tradução para `UnrecoverableError`; `markFailed` só na última tentativa ou em erro irrecuperável | `src/video-processing/video.processor.spec.ts` |

**Dependencies:** SI-03.8 — jobs enfileirados; SI-03.10 — `FfmpegService`

**Acceptance criteria:**

- Um job `process-video` de um vídeo `uploaded` válido termina com o vídeo `ready`, `duration_seconds` preenchido, `metadata.width`/`height` corretos e `thumbnail_key = videos/{id}/thumbnail.jpg`
- O objeto `videos/{id}/thumbnail.jpg` existe no bucket com `Content-Type: image/jpeg`
- Um job de vídeo cujo original não é vídeo termina sem retentativas, com o vídeo `failed` e `failure_reason = 'INVALID_VIDEO_FILE'`
- Um job que falha por erro transitório em todas as 3 tentativas deixa o vídeo `failed` com `failure_reason = 'PROCESSING_FAILED'`, e durante as retentativas o status permanece `processing`
- Reprocessar o job de um vídeo já `ready` não altera a linha

---

### SI-03.12 — Faxineiro de rascunhos abandonados (job agendado)

**Description:** Encerra uploads que nunca foram concluídos: aborta o multipart, liberando as partes no storage, e marca o rascunho como `failed`. É o complemento agendado da TD-05.

**Technical actions:**

1. Criar `src/video-processing/stale-draft-sweeper.service.ts` — `sweep(now = new Date())`: busca vídeos `draft` com `created_at` anterior a `now - draftTtlHours`; para cada um, `abortMultipartUpload` (`NoSuchUpload` é resultado válido: o upload já não existe) e grava `failed` com `failure_reason = 'UPLOAD_ABANDONED'` e `upload_id = null`; retorna a contagem (per `phase-03-videos/TD-05`)
2. Criar `src/video-processing/stale-draft.processor.ts` — `@Processor(VIDEO_MAINTENANCE_QUEUE)` `extends WorkerHost`, que delega a `sweep()`
3. Criar `src/video-processing/stale-draft-scheduler.service.ts` — em `onApplicationBootstrap`, `queue.upsertJobScheduler('stale-draft-sweeper', { every: draftSweepIntervalMs }, { name: 'sweep-stale-drafts', data: {} })` na fila `video-maintenance` (per `phase-03-videos/TD-05`, ver `library-refs.md` → Jobs agendados)
4. Registrar os três providers em `VideoProcessingModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StaleDraftSweeperService` | Integration: DB + MinIO reais — rascunho com `created_at` retroativo vira `failed`/`UPLOAD_ABANDONED` e o multipart é abortado; rascunho recente e vídeo `uploaded` não mudam; rodar duas vezes é idempotente | `src/video-processing/stale-draft-sweeper.service.integration-spec.ts` |
| `StaleDraftSchedulerService` | Integration: Redis real — após o bootstrap, o scheduler `stale-draft-sweeper` existe na fila `video-maintenance` com o intervalo configurado | `src/video-processing/stale-draft-scheduler.service.integration-spec.ts` |

**Dependencies:** SI-03.9 — `VideoProcessingModule`; SI-03.6 — rascunhos com multipart

**Acceptance criteria:**

- Um rascunho criado há mais de `VIDEO_DRAFT_TTL_HOURS` termina a varredura como `failed` com `failure_reason = 'UPLOAD_ABANDONED'`, e o `ListParts` do seu `UploadId` passa a falhar com `NoSuchUpload`
- Rascunhos mais novos que o TTL e vídeos em qualquer outro status não mudam
- Com o worker no ar, a fila `video-maintenance` tem o job scheduler `stale-draft-sweeper`, e reiniciar o worker não duplica o scheduler

---

### SI-03.13 — Consultar vídeo: GET /videos/:publicId

**Route:** GET /videos/:publicId
**Test Specs:** see `nestjs-project/specs/videos-get.plan.md`
**Authorization:** Owner

**Description:** Expõe o estado do vídeo pela URL única: status do ciclo de vida, metadados extraídos e motivo de falha. É por aqui que o dono acompanha `draft → uploaded → processing → ready | failed`.

**Technical actions:**

1. Criar `src/videos/dto/video-response.dto.ts` com o mapper estático `VideoResponseDto.fromEntity(video)` — campos exatamente como em `### API Contracts → GET /videos/:publicId`, com `hasThumbnail = thumbnail_key !== null`, sem expor `id`, `source_key` nem `upload_id` (per `phase-03-videos/TD-09`, `phase-03-videos/TD-11`)
2. Adicionar `GET :publicId` em `VideosController`, delegando a `VideosService.findOwnedOrFail`, com `@ApiResponse` 200/401/404

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoResponseDto.fromEntity` | Unit: mapeamento de campos, `hasThumbnail`, ausência de campos internos | `src/videos/dto/video-response.dto.spec.ts` |

**Dependencies:** SI-03.7 — `findOwnedOrFail`

**Acceptance criteria:**

- `GET /videos/:publicId` de um vídeo próprio `ready` retorna `200` com `status: "ready"`, `durationSeconds` numérico, `metadata.width`/`height` e `hasThumbnail: true`
- A resposta de `GET /videos/:publicId` não contém `id`, `sourceKey` nem `uploadId`
- `GET /videos/:publicId` de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `GET /videos/:publicId` de um vídeo `failed` retorna `failureReason` com o código persistido

---

### SI-03.14 — Entrega: streaming, download e thumbnail por redirect pré-assinado

**Route:** GET /videos/:publicId/stream, GET /videos/:publicId/download, GET /videos/:publicId/thumbnail
**Test Specs:** see `nestjs-project/specs/videos-delivery.plan.md`
**Authorization:** Owner

**Description:** Entrega a mídia sem a API tocar nos bytes. Depois da checagem de dono e de `ready`, a API responde `302` para uma URL pré-assinada de vida curta, e o storage atende `Range` com `206`.

**Technical actions:**

1. Criar `src/videos/video-delivery.service.ts` — `getStreamUrl`, `getDownloadUrl` e `getThumbnailUrl(publicId, userId)`: usam `findOwnedOrFail`, exigem `ready` (senão `VideoNotReadyException`) e chamam `presignGetObject` com `signer: 'public'` e `deliveryUrlTtlSeconds`; o download usa `contentDisposition: attachment; filename="{original_file_name}"` com aspas e caracteres de controle removidos (per `phase-03-videos/TD-10`)
2. Adicionar os três handlers `GET :publicId/stream|download|thumbnail` em `VideosController` com `@Redirect()` dinâmico (retornando `{ url, statusCode: 302 }`) e `@ApiResponse` 302/401/404/409
3. Prover `VideoDeliveryService` em `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoDeliveryService` | Unit: 409 fora de `ready`, `contentDisposition` só no download, sanitização do nome do arquivo | `src/videos/video-delivery.service.spec.ts` |
| `VideoDeliveryService` | Integration: MinIO real — URL de stream responde `Range: bytes=0-1023` com `206` e 1024 bytes; URL de download traz `Content-Disposition: attachment`; URL do thumbnail traz `image/jpeg` | `src/videos/video-delivery.service.integration-spec.ts` |

**Dependencies:** SI-03.11 — vídeos `ready` com thumbnail; SI-03.13 — rotas de `VideosController` por `publicId`

**Acceptance criteria:**

- `GET /videos/:publicId/stream` de um vídeo `ready` próprio retorna `302`, e um `GET` com `Range: bytes=0-1023` no `Location` retorna `206` com `Content-Range` e 1024 bytes
- `GET /videos/:publicId/download` retorna `302`, e o `Location` responde com `Content-Disposition: attachment; filename="{originalFileName}"`
- `GET /videos/:publicId/thumbnail` retorna `302`, e o `Location` responde `200` com `Content-Type: image/jpeg`
- `GET /videos/:publicId/stream` de um vídeo `processing` retorna `409` com `error: "VIDEO_NOT_READY"`
- `GET /videos/:publicId/download` de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.15 — Documentação de IA e contrato OpenAPI da fase

**Description:** Alinha a documentação ao código real: `CLAUDE.md` da raiz e do backend, guia de testes (que hoje prescreve filesystem local) e `openapi.json` exportado com os endpoints de vídeo.

**Technical actions:**

1. Atualizar `CLAUDE.md` da raiz — Message Queue deixa de ser TBD (BullMQ + Redis); seção de vídeos com o fluxo upload → fila → worker → entrega e os containers `minio`, `redis` e `video-worker` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-06`)
2. Atualizar `nestjs-project/CLAUDE.md` — serviços e verificações de prontidão (`redis-cli ping`, health do MinIO, logs do `video-worker`), comandos do worker, seção do módulo de vídeos (endpoints, status, storage keys, fila), e o fato de os testes usarem MinIO/Redis/FFmpeg reais com `QUEUE_PREFIX` isolado (per `phase-03-videos/TD-12`)
3. Atualizar `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` (e o resumo correspondente no `SKILL.md` da skill) — object storage e fila passam a ser testados contra serviços reais do Compose, em vez do adaptador de filesystem (per `phase-03-videos/TD-12`)
4. Regenerar `nestjs-project/openapi.json` com `npm run openapi:export`, incluindo os 7 endpoints de `### API Contracts` (herdado `openapi-docs-nestjs/TD-02`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi.json` exportado | Integration: arquivo commitado em sincronia com o documento gerado | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.14 — todos os endpoints implementados; SI-03.12 — worker completo

**Acceptance criteria:**

- `openapi.json` contém os paths `/videos`, `/videos/{publicId}`, `/videos/{publicId}/upload`, `/videos/{publicId}/complete`, `/videos/{publicId}/stream`, `/videos/{publicId}/download` e `/videos/{publicId}/thumbnail`, todos com `security` bearer
- Todo arquivo, serviço do Compose, script npm e endpoint citado nos dois `CLAUDE.md` existe no repositório
- O guia de testes não prescreve mais filesystem local para object storage

---

## Technical Specifications

### Data Model

#### Video

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK — gerado pela aplicação (`randomUUID()`) antes do INSERT, porque compõe `source_key` (per `phase-03-videos/TD-03`) |
| public_id | varchar(16) | unique, not null — 11 caracteres do alfabeto base64url (`[A-Za-z0-9_-]`), gerado com `crypto.randomBytes`; colisão → retry limitado (per `phase-03-videos/TD-09`) |
| channel_id | uuid | not null, FK → `channels.id` |
| title | varchar(100) | not null — default: `original_file_name` sem extensão, truncado em 100 |
| status | enum `videos_status_enum` (`draft`, `uploaded`, `processing`, `ready`, `failed`) | not null, default `'draft'` (per `phase-03-videos/TD-11`) |
| original_file_name | varchar(255) | not null |
| content_type | varchar(100) | not null — um dos MIME types da allowlist (per `phase-03-videos/TD-13`) |
| file_size | bigint | not null — tamanho declarado em bytes, ≤ 10 GiB (10.737.418.240); mapeado para `number` via transformer |
| source_key | varchar(255) | unique, not null — `videos/{id}/original.{ext}` (per `phase-03-videos/TD-03`) |
| upload_id | varchar(1024) | nullable — `UploadId` do multipart enquanto `draft`; `null` após conclusão ou abort (per `phase-03-videos/TD-04`) |
| part_size | integer | not null — bytes por parte, fixado pelo servidor (per `phase-03-videos/TD-13`) |
| part_count | integer | not null — `ceil(file_size / part_size)`, entre 1 e 10.000 |
| thumbnail_key | varchar(255) | nullable — `videos/{id}/thumbnail.jpg` após processamento (per `phase-03-videos/TD-03`) |
| duration_seconds | numeric(10,3) | nullable — preenchido pelo worker; mapeado para `number` via transformer |
| metadata | jsonb | nullable — `{ width, height, videoCodec, audioCodec, bitRate, formatName, frameRate }` extraído do ffprobe |
| failure_reason | varchar(50) | nullable — código do catálogo de falhas de processamento (per `phase-03-videos/TD-11`) |
| created_at | timestamp | default now() |
| updated_at | timestamp | default now() |

**Relations:** `Channel` has many `Video` (one-to-many; `@OneToMany` em `Channel.videos` + `@ManyToOne` em `Video.channel` com `@JoinColumn({ name: 'channel_id' })`)
**Indexes:** unique on `public_id`; unique on `source_key`; index on `channel_id`; index on (`status`, `created_at`) — consulta do faxineiro de rascunhos (per `phase-03-videos/TD-05`)

**Status transitions (lista autoritativa, per `phase-03-videos/TD-11`):**

| De | Para | Disparo |
|----|------|---------|
| — | `draft` | `POST /videos` (pré-cadastro) |
| `draft` | `uploaded` | `POST /videos/:publicId/complete` com todas as partes recebidas e tamanho confirmado |
| `draft` | `failed` | conclusão com tamanho divergente (`UPLOAD_SIZE_MISMATCH`) ou faxineiro (`UPLOAD_ABANDONED`) |
| `uploaded` | `processing` | worker pega o job |
| `processing` | `ready` | metadados extraídos e thumbnail gravado |
| `processing` | `processing` | retentativa do job (invisível ao usuário) |
| `processing` | `failed` | última tentativa esgotada (`PROCESSING_FAILED`) ou arquivo inválido sem retry (`INVALID_VIDEO_FILE`) |

**Object keys (bucket único, per `phase-03-videos/TD-03`):** `videos/{id}/original.{ext}` e `videos/{id}/thumbnail.jpg`. `{ext}` vem do mapa MIME → extensão: `video/mp4` → `mp4`, `video/quicktime` → `mov`, `video/webm` → `webm`, `video/x-matroska` → `mkv` (per `phase-03-videos/TD-13`).

### API Contracts

Todos os endpoints abaixo são protegidos pelo guard JWT global (`Authorization: Bearer <access token>`), sem `@Public()`. Erros seguem o envelope herdado `{ statusCode, error, message }` (`phase-02-auth/TD-07`). O identificador externo do vídeo é sempre o `publicId` (per `phase-03-videos/TD-09`); o `id` uuid nunca é exposto.

#### POST /videos (SI-03.6)

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer {accessToken}

**Request body:**
- fileName: string, required — 1 a 255 caracteres
- fileSize: integer, required — ≥ 1 (bytes)
- contentType: string, required — MIME type declarado pelo cliente
- title: string, optional — 1 a 100 caracteres; default: `fileName` sem extensão

**Response 201:**
- publicId: string — identificador único de 11 caracteres
- title: string
- status: `"draft"`
- partSize: integer — bytes por parte
- partCount: integer
- parts: array de `{ partNumber: integer, url: string }` — URLs pré-assinadas de `UploadPart` para PUT direto no storage (per `phase-03-videos/TD-04`)
- urlsExpireAt: string (ISO-8601)

**Error responses:**
- 400 validation error: body fora do schema
- 401 INVALID_TOKEN: token ausente ou inválido (guard herdado)
- 413 FILE_TOO_LARGE: `fileSize` acima de 10 GiB (per `phase-03-videos/TD-13`)
- 415 UNSUPPORTED_VIDEO_TYPE: `contentType` fora da allowlist (per `phase-03-videos/TD-13`)

---

#### GET /videos/:publicId/upload (SI-03.7)

Retomada do upload: lista as partes já recebidas pelo storage e devolve URLs novas só para as que faltam (per `phase-03-videos/TD-04`).

**Request headers:**
- Authorization: Bearer {accessToken}

**Response 200:**
- publicId: string
- status: `"draft"`
- partSize: integer
- partCount: integer
- uploadedParts: integer[] — números das partes já recebidas
- parts: array de `{ partNumber: integer, url: string }` — apenas partes ausentes
- urlsExpireAt: string (ISO-8601)

**Error responses:**
- 401 INVALID_TOKEN
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_DRAFT: vídeo não está em `draft`

---

#### POST /videos/:publicId/complete (SI-03.8)

**Request headers:**
- Authorization: Bearer {accessToken}

**Request body:** vazio — a API lista as partes no storage (`ListParts`), não confia em ETags enviados pelo cliente (per `phase-03-videos/TD-05`).

**Response 200:**
- publicId: string
- status: `"uploaded"`

Idempotente: chamado com o vídeo já em `uploaded`, reenfileira o job (mesmo `jobId`) e responde 200 com o mesmo corpo.

**Error responses:**
- 401 INVALID_TOKEN
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_IN_DRAFT: vídeo em `processing`, `ready` ou `failed`
- 409 UPLOAD_INCOMPLETE: o storage não recebeu todas as `partCount` partes
- 422 UPLOAD_SIZE_MISMATCH: tamanho do objeto concluído difere do declarado ou excede 10 GiB; o objeto é apagado e o vídeo vai para `failed` (per `phase-03-videos/TD-13`)

---

#### GET /videos/:publicId (SI-03.13)

**Request headers:**
- Authorization: Bearer {accessToken}

**Response 200:**
- publicId: string
- title: string
- status: `"draft" | "uploaded" | "processing" | "ready" | "failed"`
- originalFileName: string
- contentType: string
- fileSize: integer
- durationSeconds: number | null
- metadata: object | null — `{ width, height, videoCodec, audioCodec, bitRate, formatName, frameRate }`
- hasThumbnail: boolean
- failureReason: string | null
- createdAt: string (ISO-8601)
- updatedAt: string (ISO-8601)

**Error responses:**
- 401 INVALID_TOKEN
- 404 VIDEO_NOT_FOUND

---

#### GET /videos/:publicId/stream (SI-03.14)

**Request headers:**
- Authorization: Bearer {accessToken}

**Response 302:** `Location` = URL pré-assinada de `GetObject` do objeto original, com TTL curto. O storage responde requisições `Range` com `206 Partial Content` (per `phase-03-videos/TD-10`).

**Error responses:**
- 401 INVALID_TOKEN
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_READY: status diferente de `ready`

---

#### GET /videos/:publicId/download (SI-03.14)

**Request headers:**
- Authorization: Bearer {accessToken}

**Response 302:** `Location` = URL pré-assinada de `GetObject` com `ResponseContentDisposition: attachment; filename="{originalFileName}"` (per `phase-03-videos/TD-10`).

**Error responses:**
- 401 INVALID_TOKEN
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_READY

---

#### GET /videos/:publicId/thumbnail (SI-03.14)

**Request headers:**
- Authorization: Bearer {accessToken}

**Response 302:** `Location` = URL pré-assinada de `GetObject` de `thumbnail_key` (`image/jpeg`).

**Error responses:**
- 401 INVALID_TOKEN
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_READY

---

#### Validation Rules — videos

- `fileName`: required, string, 1–255 caracteres
- `fileSize`: required, integer, ≥ 1 (`@IsInt`, `@Min(1)`); o teto de 10 GiB é regra de domínio (413), não de schema
- `contentType`: required, string não vazia; a allowlist é regra de domínio (415), não de schema
- `title`: optional, string, 1–100 caracteres
- `:publicId`: string; formato inválido ou inexistente resulta em 404 VIDEO_NOT_FOUND (não revela existência)

### Authorization Matrix

Na Fase 03, reprodução, download e consulta são restritos ao dono do canal (clarificação do AMB-1 registrada na nota de `phase-03-videos/TD-10`). "Owner" = usuário autenticado cujo canal (`channels.user_id`) é o `channel_id` do vídeo. Para não-donos, a API responde 404 VIDEO_NOT_FOUND, sem revelar a existência do vídeo.

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ (vídeo criado no canal do próprio usuário) | — |
| GET /videos/:publicId/upload | ✗ | ✗ (404) | ✓ |
| POST /videos/:publicId/complete | ✗ | ✗ (404) | ✓ |
| GET /videos/:publicId | ✗ | ✗ (404) | ✓ |
| GET /videos/:publicId/stream | ✗ | ✗ (404) | ✓ |
| GET /videos/:publicId/download | ✗ | ✗ (404) | ✓ |
| GET /videos/:publicId/thumbnail | ✗ | ✗ (404) | ✓ |

### Error Catalog

Erros HTTP (envelope herdado `{ statusCode, error, message }`, `phase-02-auth/TD-07`):

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | `publicId` inexistente ou vídeo de outro canal |
| FILE_TOO_LARGE | 413 | `fileSize` declarado acima de 10 GiB no `POST /videos` |
| UNSUPPORTED_VIDEO_TYPE | 415 | `contentType` fora de `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` |
| VIDEO_NOT_IN_DRAFT | 409 | retomada/conclusão de upload com o vídeo fora de `draft` (exceto conclusão idempotente em `uploaded`) |
| UPLOAD_INCOMPLETE | 409 | conclusão com menos partes recebidas que `partCount` |
| UPLOAD_SIZE_MISMATCH | 422 | objeto concluído com tamanho diferente do declarado ou acima de 10 GiB |
| VIDEO_NOT_READY | 409 | stream, download ou thumbnail com status diferente de `ready` |

Motivos de falha persistidos em `videos.failure_reason` (não são respostas HTTP; aparecem em `GET /videos/:publicId` → `failureReason`, per `phase-03-videos/TD-11`):

| failure_reason | Origem | Trigger |
|----------------|--------|---------|
| UPLOAD_SIZE_MISMATCH | API (`complete`) | tamanho do objeto difere do declarado ou excede o teto |
| UPLOAD_ABANDONED | worker (faxineiro) | rascunho parado em `draft` além de `VIDEO_DRAFT_TTL_HOURS` (per `phase-03-videos/TD-05`) |
| INVALID_VIDEO_FILE | worker | ffprobe falha ou o arquivo não tem stream de vídeo; sem retentativa |
| PROCESSING_FAILED | worker | qualquer outro erro após esgotar as tentativas do job |

### Events/Messages

#### video-processing → process-video

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingProducer`, chamado por `VideosService.completeUpload` depois que o vídeo é gravado como `uploaded` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-05`)
**Consumer:** `VideoProcessor` no container `video-worker` (per `phase-03-videos/TD-06`)
**Trigger:** conclusão do upload (`POST /videos/:publicId/complete`)
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-01`). `jobId = videoId` deduplica enfileiramentos repetidos; o consumidor é idempotente (vídeo já `ready` é ignorado; a chave do thumbnail é determinística). Opções do job: `attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`. Falha determinística (`INVALID_VIDEO_FILE`) lança `UnrecoverableError` e não retenta (per `phase-03-videos/TD-11`).

#### video-maintenance → sweep-stale-drafts

**Payload:**

```json
{}
```

**Producer:** job scheduler `stale-draft-sweeper` (`queue.upsertJobScheduler`, intervalo `VIDEO_DRAFT_SWEEP_INTERVAL_MS`, default 1h), registrado pelo worker no bootstrap (per `phase-03-videos/TD-05`)
**Consumer:** `StaleDraftProcessor` no container `video-worker`
**Trigger:** intervalo do scheduler
**Delivery semantics:** at-least-once; a varredura é idempotente (aborta o multipart, tratando "upload já inexistente" como já abortado, e marca `failed`/`UPLOAD_ABANDONED` apenas rascunhos ainda em `draft`).

---

## Dependency Map

```
SI-03.1 (root — infra: libs, MinIO, Redis, FFmpeg nas imagens)
├── SI-03.2 — depends on SI-03.1 (env e serviços precisam existir)
│   ├── SI-03.3 — depends on SI-03.2 (storageConfig)
│   │   └── SI-03.6 — depends on SI-03.3 + SI-03.4 (storage + entidade Video)
│   │       ├── SI-03.7 — depends on SI-03.6 (rascunho + multipart)
│   │       │   └── SI-03.8 — depends on SI-03.7 + SI-03.5 (findOwnedOrFail + producer)
│   │       │       └── SI-03.11 — depends on SI-03.8 + SI-03.10 (jobs enfileirados + FFmpeg)
│   │       │           └── SI-03.14 — depends on SI-03.11 + SI-03.13 (vídeos ready + rotas por publicId)
│   │       │               └── SI-03.15 — depends on SI-03.14 + SI-03.12 (endpoints e worker completos)
│   │       ├── SI-03.9 — depends on SI-03.6 + SI-03.5 (VideosModule + QueueModule)
│   │       │   ├── SI-03.10 — depends on SI-03.9 + SI-03.1 (VideoProcessingModule + binário FFmpeg)
│   │       │   └── SI-03.12 — depends on SI-03.9 + SI-03.6 (módulo do worker + rascunhos)
│   │       └── SI-03.13 — depends on SI-03.7 (findOwnedOrFail)
│   └── SI-03.5 — depends on SI-03.2 (queueConfig)
└── SI-03.4 — depends on SI-03.1 (banco no Compose)
```

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, imagens e serviços de storage e fila no Compose
- [ ] SI-03.2 — Namespaces de configuração de storage, fila e vídeos
- [ ] SI-03.3 — StorageModule sobre o S3 (MinIO)
- [ ] SI-03.4 — Entidade Video e migration CreateVideos
- [ ] SI-03.5 — QueueModule (BullMQ) e producer de processamento
- [ ] SI-03.6 — Iniciar upload: POST /videos (pré-cadastro do rascunho)
- [ ] SI-03.7 — Retomar upload: GET /videos/:publicId/upload
- [ ] SI-03.8 — Concluir upload: POST /videos/:publicId/complete
- [ ] SI-03.9 — Worker standalone: WorkerModule, entrypoint e serviço no Compose
- [ ] SI-03.10 — Integração com o FFmpeg (ffprobe e thumbnail via spawn)
- [ ] SI-03.11 — Processamento do vídeo no worker (status, metadados e thumbnail)
- [ ] SI-03.12 — Faxineiro de rascunhos abandonados (job agendado)
- [ ] SI-03.13 — Consultar vídeo: GET /videos/:publicId
- [ ] SI-03.14 — Entrega: streaming, download e thumbnail por redirect pré-assinado
- [ ] SI-03.15 — Documentação de IA e contrato OpenAPI da fase

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
