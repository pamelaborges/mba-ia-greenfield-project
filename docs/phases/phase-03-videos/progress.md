# phase-03-videos — Progress

**Status:** completed
**SIs:** 15/15 completed

### SI-03.1 — Infra: dependências, imagens e serviços de storage e fila no Compose
- **Status:** completed
- **Tests:** no tests (Infra); baseline 144 unit/integration + 52 e2e passing after install
- **Observations:**
  - A imagem upstream `minio/minio` não é mais publicada (Docker Hub/quay negam pull); usado o fork comunitário `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (mesma API S3), com healthcheck `mc ready local`.
  - Porta 6379 do host já estava ocupada; o Redis não publica porta (só API e worker, dentro da rede do Compose, falam com ele).
  - Porta 3000 do host ocupada por outro container (`ifood`); a porta publicada da API virou `${API_HOST_PORT:-3000}` (default inalterado). Localmente a stack subiu com `API_HOST_PORT=3002`.

### SI-03.2 — Namespaces de configuração de storage, fila e vídeos
- **Status:** completed
- **Tests:** 14/14 passing (env.validation.integration-spec.ts)
- **Observations:**
  - Os factories `registerAs` leem `process.env` direto (padrão herdado), então os defaults ficam duplicados no factory e no schema Joi.
  - `VIDEO_UPLOAD_PART_SIZE_BYTES` tem mínimo de 5 MiB no Joi (limite de parte do S3).

### SI-03.3 — StorageModule sobre o S3 (MinIO)
- **Status:** completed
- **Tests:** 7/7 passing (storage.service.integration-spec.ts, storage.module.spec.ts)
- **Observations:** none

### SI-03.4 — Entidade Video e migration CreateVideos
- **Status:** completed
- **Tests:** 10/10 passing (video.entity.integration-spec.ts, migrations.integration-spec.ts); full suite 166 + 52 e2e green
- **Observations:**
  - `VideosModule` mínimo (só `TypeOrmModule.forFeature([Video])`, registrado no `AppModule`) antecipado da SI-03.6: com `Channel.videos` o `AppModule` não sobe sem `Video` registrado (o `openapi-export.integration-spec` quebrou). A SI-03.6 estende o mesmo módulo.
  - Todos os `ALL_ENTITIES` dos specs que carregam `Channel` passaram a incluir `Video` (metadata da relação).
  - `migrations.integration-spec`: os `DROP TABLE ... CASCADE` do `beforeAll` viraram sequenciais; em paralelo, com a FK `videos → channels`, davam deadlock.
  - `test/jest-e2e.json` tem `rootDir` = `test/`, então o setup file é referenciado como `<rootDir>/../src/test/setup-test-env.ts`.

### SI-03.5 — QueueModule (BullMQ) e producer de processamento
- **Status:** completed
- **Tests:** 4/4 passing (queue.module.spec.ts, video-processing.producer.integration-spec.ts)
- **Observations:**
  - Opções do job incluem `removeOnComplete: 1000` / `removeOnFail: 5000` para não acumular jobs indefinidamente no Redis (o motivo de falha durável fica em `videos.failure_reason`, per TD-11).
  - Em bullmq 5.81 `queue.client` é tipado como `IRedisClient` (sem `keys`); o isolamento por prefixo é verificado com uma segunda `Queue` no prefixo do worker.

### SI-03.6 — Iniciar upload: POST /videos (pré-cadastro do rascunho)
- **Status:** completed
- **Tests:** 29/29 passing (public-id.util.spec, videos.service.spec, videos.service.integration-spec, videos.module.spec, test/videos-create.e2e-spec — 6 cenários do spec)
- **Observations:**
  - Adicionado `ChannelsService.findByUserId` para o `VideosService` não acessar o repositório de `Channel` diretamente (SRP).
  - Helper compartilhado `test/support/videos-e2e.ts` (bootstrap com pipes/filtros de `main.ts`, usuário confirmado com login real, PUT das partes) reutilizado pelos e2e seguintes.

### SI-03.7 — Retomar upload: GET /videos/:publicId/upload
- **Status:** completed
- **Tests:** 20/20 passing (videos.service.spec + videos.service.integration-spec: 16; test/videos-upload-resume.e2e-spec: 4 cenários)
- **Observations:**
  - Cenário 2.2 de `specs/videos-upload-resume.plan.md` ajustado: o vídeo vai para `uploaded` via banco em vez de `POST /complete` (que é da SI-03.8), para a SI não depender de uma posterior; o AC #4 continua coberto.

### SI-03.8 — Concluir upload: POST /videos/:publicId/complete
- **Status:** completed
- **Tests:** 43/43 passing (videos.service.spec + videos.service.integration-spec + videos.module.spec: 38; test/videos-complete.e2e-spec: 5 cenários)
- **Observations:**
  - `EntityTooSmall` do storage no `CompleteMultipartUpload` (parte intermediária menor que o mínimo, ou seja, menos bytes que o declarado) também é tratado como `UPLOAD_SIZE_MISMATCH`: aborta o multipart e marca `failed`, em vez de virar 500.

### SI-03.9 — Worker standalone: WorkerModule, entrypoint e serviço no Compose
- **Status:** completed
- **Tests:** 1/1 passing (worker.module.spec.ts); regressão e2e 67/67 após a extração de root-modules
- **Observations:**
  - `WorkerModule` importa também `UsersModule`: com `autoLoadEntities`, o grafo de entidades precisa estar completo (`Channel.user → User`), senão o TypeORM não inicializa no worker.
  - `video-worker` verificado no ar: `docker compose logs video-worker` mostra `Video worker started`, e `docker compose port video-worker 3000` não retorna mapeamento.
  - O script `test:e2e` ganhou `--runInBand`: o `nestjs-project/CLAUDE.md` já dizia que estava configurado, mas não estava; com 6 suítes e2e disputando o mesmo banco, a execução paralela falhava.

### SI-03.10 — Integração com o FFmpeg (ffprobe e thumbnail via spawn)
- **Status:** completed
- **Tests:** 9/9 passing (ffprobe-output.parser.spec.ts, ffmpeg.service.integration-spec.ts)
- **Observations:**
  - Falhas do FFmpeg são classificadas pelo stderr: padrões de entrada inválida (`Invalid data found`, `moov atom not found`, etc.) viram `InvalidVideoFileException` (sem retry), e o resto vira `FfmpegProcessException` (retentável). Assim, uma falha de rede lendo a URL pré-assinada não é confundida com arquivo inválido.

### SI-03.11 — Processamento do vídeo no worker (status, metadados e thumbnail)
- **Status:** completed
- **Tests:** 14/14 passing (video-processing.service.spec, video.processor.spec, video-processing.service.integration-spec)
- **Observations:**
  - O processor identifica a falha irrecuperável pelo prefixo `INVALID_VIDEO_FILE: ` na mensagem do `UnrecoverableError`, porque o evento `failed` do BullMQ recebe o erro reconstruído, não a instância original.
  - Vídeos fora de `uploaded`/`processing` (ex.: `failed` pelo faxineiro) são ignorados pelo processamento, com log, em vez de reprocessados.

### SI-03.12 — Faxineiro de rascunhos abandonados (job agendado)
- **Status:** completed
- **Tests:** 4/4 passing (stale-draft-sweeper.service.integration-spec, stale-draft-scheduler.service.integration-spec)
- **Observations:**
  - Verificado no worker do Compose: depois de dois restarts, `streamtube:video-maintenance:repeat` tem exatamente 1 scheduler (`stale-draft-sweeper`).
  - O worker do Compose roda via `ts-node` sem watch, então código novo exige `docker compose restart video-worker` (vai documentado no CLAUDE.md da SI-03.15).

### SI-03.13 — Consultar vídeo: GET /videos/:publicId
- **Status:** completed
- **Tests:** 6/6 passing (video-response.dto.spec: 3; test/videos-get.e2e-spec: 3 cenários)
- **Observations:** none

### SI-03.14 — Entrega: streaming, download e thumbnail por redirect pré-assinado
- **Status:** completed
- **Tests:** 16/16 passing (video-delivery.service.spec: 8; video-delivery.service.integration-spec: 3; test/videos-delivery.e2e-spec: 5 cenários, incluindo o fluxo completo upload → worker in-process com FFmpeg real → ready → entrega)
- **Observations:**
  - `Content-Disposition` do download leva o fallback ASCII em `filename=` e o nome UTF-8 em `filename*=` (RFC 6266), com aspas, barras invertidas e caracteres de controle removidos.
  - O e2e de entrega sobe `AppModule` + `VideoProcessingModule` no mesmo `TestingModule` (worker in-process no prefixo de teste), então o fluxo da fase é exercitado sem depender do container `video-worker`.

### SI-03.15 — Documentação de IA e contrato OpenAPI da fase
- **Status:** completed
- **Tests:** openapi-export.integration-spec passing; verificação final: 240/240 unit+integração (43 suítes), 75/75 e2e (8 suítes), tsc 0, lint 0 erros
- **Observations:**
  - O `openapi:export` roda via `ts-node`, sem o transformer do plugin do Swagger (por isso os DTOs de auth já saíam com `properties: {}`). Os DTOs de vídeo receberam `@ApiProperty` explícito para o contrato sair completo.
  - Os 3 erros de lint do código novo foram corrigidos; restam 226 warnings, a maioria em arquivos que já existiam. Nos e2e novos, os warnings são `res.body` como `any`, o mesmo padrão do `auth.e2e-spec`.
  - `npm run build` falha com `ENOSPC` (limite de inotify watchers do host, por causa do `watchAssets: true`) **também na baseline**: é limitação do ambiente. A compilação conclui (`dist/main.js`, `dist/worker.js`).
  - A skill `testing-guide-nestjs-project/SKILL.md` foi editada por exigência da TD-12; ela é fonte no `sources_mtime` do `context.md`, então um `/plan-context` futuro da fase vai acusar staleness (esperado depois da implementação).
