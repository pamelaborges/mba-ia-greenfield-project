---
libs:
  bullmq:
    version: "^5.81.6"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-11-30T19:09:40-03:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-11-30T19:09:40-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1181.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-11-30T19:09:40-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1181.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-11-30T19:09:40-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30T19:08:53-03:00"
---

# phase-03-videos — Library References

Docs destiladas das bibliotecas decididas nesta fase, obtidas via Context7. Rebuscar quando a TD de origem mudar.

## Restrição de versão — CommonJS

O backend compila para CommonJS (`tsconfig` + Jest com `ts-jest`). Na data da consulta:

| Pacote | Última versão | Formato | Versão fixada | Motivo |
|--------|---------------|---------|---------------|--------|
| `@nestjs/bullmq` | 12.0.2 | **ESM-only** (`"type": "module"`) | `^11.0.5` | 11.x é CJS e declara peer `@nestjs/common ^10 \|\| ^11` (projeto em 11.0.1). |
| `bullmq` | 6.7.10 | CJS, mas `ioredis` virou peer opcional | `^5.81.6` | 5.x traz `ioredis` como dependência direta (sem pacote extra) e é a linha que o research da TD-01 avaliou. `@nestjs/bullmq@11.0.5` aceita `^5 \|\| ^6`. |
| `@aws-sdk/client-s3` / `@aws-sdk/s3-request-presigner` | 3.1181.0 | CJS (`dist-cjs`) | `^3.1181.0` (mesma versão nos dois) | Presigner precisa ficar alinhado em versão com o cliente (TD-02, Cons). Engines `node >=20` — runtime é Node 25.6. |

## bullmq + @nestjs/bullmq

**Source:** `/nestjs/bull` e `/taskforcesh/bullmq` (Context7, High reputation; docs servidas para 5.81.5, release mais próxima de 5.81.6). Mapeia para `phase-03-videos/TD-01` (A), TD-05 (faxineiro) e TD-11 (retentativas).

### Registro do módulo com configuração assíncrona

Encaixa no padrão `registerAs` + `ConfigType` do projeto (injetar o namespace de config em vez de `ConfigService.get`):

```typescript
BullModule.forRootAsync({
  inject: [queueConfig.KEY],
  useFactory: (cfg: ConfigType<typeof queueConfig>) => ({
    connection: { host: cfg.host, port: cfg.port },
  }),
}),
BullModule.registerQueue({
  name: VIDEO_PROCESSING_QUEUE,
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 } },
}),
```

`registerQueueAsync({ name, useFactory, inject })` também está disponível quando as opções da fila dependem de config.

### Produtor

```typescript
constructor(@InjectQueue(VIDEO_PROCESSING_QUEUE) private readonly queue: Queue) {}
await this.queue.add('process-video', { videoId }, { jobId: videoId });
```

Usar `jobId: videoId` torna o enfileiramento idempotente: um segundo `add` com o mesmo `jobId` não cria job duplicado.

### Consumidor

```typescript
@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> { /* ... */ }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) { /* ... */ }
}
```

- O processor só é registrado no módulo que o declara como provider — colocá-lo **apenas** no `WorkerModule` mantém a API fora do consumo (TD-06).
- `@OnWorkerEvent` é ignorado em processors request-scoped (registra aviso).

### Retentativas e falha definitiva (TD-11)

- `attempts` + `backoff: { type: 'exponential', delay }` como opção de job/fila.
- `job.attemptsMade` incrementa a cada erro lançado (exceto `RateLimitError`, `DelayedError`, `WaitingChildrenError`); `job.attemptsStarted` incrementa a cada vez que o job vira ativo.
- Detectar a **última tentativa** para gravar `failed`: no handler do evento `failed`, `job.attemptsMade >= (job.opts.attempts ?? 1)`.
- `UnrecoverableError` (import de `bullmq`) encerra o job **sem** novas tentativas — usar para falhas determinísticas (ex.: ffprobe diz que o arquivo não é vídeo), onde repetir não ajuda.

### Jobs agendados — faxineiro (TD-05)

```typescript
await queue.upsertJobScheduler(
  'stale-draft-sweeper',          // id estável → upsert idempotente a cada boot
  { every: 60 * 60 * 1000 },       // intervalo em ms
  { name: 'sweep-stale-drafts', data: {} },
);
```

`upsertJobScheduler` substitui a API antiga de repeatable jobs. O scheduler só produz o próximo job quando o anterior começa a ser processado.

## @aws-sdk/client-s3 + @aws-sdk/s3-request-presigner

**Source:** `/aws/aws-sdk-js-v3` (Context7, High reputation). Mapeia para `phase-03-videos/TD-02` (A), TD-03, TD-04, TD-05, TD-08, TD-10, TD-13.

### Cliente apontando para o MinIO

```typescript
new S3Client({
  endpoint: cfg.endpoint,          // ex.: http://minio:9000 (nome do serviço no Compose)
  region: cfg.region,              // ex.: us-east-1 (MinIO ignora, o SDK exige)
  forcePathStyle: true,            // bucket no path: http://host/bucket/key
  credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
```

**Checksums — obrigatório para URLs pré-assinadas.** Por padrão (`WHEN_SUPPORTED`), o SDK escolhe um algoritmo de checksum para o `UploadPart` e o assina na URL pré-assinada, além de adicionar `x-amz-checksum-mode=ENABLED` em `GetObject` pré-assinado. Um cliente HTTP comum (browser, `fetch`, `<video>`) não envia esses headers, e a requisição falha. Com `WHEN_REQUIRED` nenhum checksum opcional é calculado/assinado. Fonte: `getChecksumAlgorithmForRequest.ts` e `flexibleChecksumsInputMiddleware.ts`.

**Endpoint de assinatura vs. endpoint interno.** A URL pré-assinada embute o host usado na assinatura. Dentro do Compose, API e worker falam com `http://minio:9000`; um cliente fora do Compose (browser) só alcança o MinIO pela porta publicada no host. Logo:
- **cliente interno** (`S3_ENDPOINT`): operações servidor→storage (`CreateMultipartUpload`, `CompleteMultipartUpload`, `HeadObject`, `PutObject` do thumbnail) e URLs que o **worker** entrega ao FFmpeg (TD-08) — o worker roda dentro do Compose.
- **cliente de assinatura pública** (`S3_PUBLIC_ENDPOINT`): só assina URLs entregues a clientes externos (partes do upload, redirect de streaming/download). Não faz chamadas de rede.

### Multipart pré-assinado (TD-04)

```typescript
const { UploadId } = await s3.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType }));

const url = await getSignedUrl(
  publicSigner,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),  // 1..10000
  { expiresIn },                                                 // segundos; default 900
);

await s3.send(new CompleteMultipartUploadCommand({
  Bucket, Key, UploadId,
  MultipartUpload: { Parts: [{ PartNumber: 1, ETag: '"..."' }, /* ... */] },
}));
```

- `CompletedPart.PartNumber` vai de 1 a 10.000; partes fora de ordem → `400 InvalidPartOrder`.
- O cliente precisa ler o header `ETag` de cada `PUT` de parte. Para browsers isso exige CORS no bucket expondo `ETag` (relevante na Fase 04/05; testes desta fase usam cliente HTTP do Node).
- `ListPartsCommand({ Bucket, Key, UploadId })` lista as partes já recebidas — base para retomar um upload (re-PUT apenas das partes ausentes) e para a API montar a lista de ETags no `complete` sem depender do cliente.
- `AbortMultipartUploadCommand({ Bucket, Key, UploadId })` descarta as partes — usado pelo faxineiro (TD-05).
- `HeadObjectCommand({ Bucket, Key })` → `ContentLength`, `ContentType`: verificação pós-conclusão do limite de 10GB (TD-13).

### Entrega por GET pré-assinado (TD-10)

```typescript
const url = await getSignedUrl(
  publicSigner,
  new GetObjectCommand({
    Bucket, Key,
    ResponseContentDisposition: 'attachment; filename="video.mp4"',  // só no download
  }),
  { expiresIn: 300 },
);
```

O storage responde `Range` com `206 Partial Content` nativamente; a API só emite `302 Location: <url>`.
