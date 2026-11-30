---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-07-27
scope_description: "Upload, armazenamento, processamento assíncrono e entrega de vídeos: tecnologia de fila, uso do object storage compatível com S3, estratégia de upload de 10GB, ciclo de rascunho e conclusão do upload, worker de FFmpeg, URL única do vídeo, streaming e download, ciclo de status com tratamento de falha, e como storage e fila são provisionados em desenvolvimento e testes."
---

# Technical Decisions — Fase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend que concentra o módulo de vídeos, as integrações com storage e fila, o worker de FFmpeg e os endpoints de entrega. Carrega todas as TDs deste documento.
- `next-frontend/` — **nenhuma implementação nesta fase.** A interface de vídeo pertence às Fases 04/05, e o frontend está explicitamente fora do escopo das entregas desta fase. Ainda assim, ele é *restringido* pelas TDs marcadas `Cross-layer` abaixo (TD-04, TD-05, TD-09, TD-10), que definem o handshake de upload, o formato da URL do vídeo e o contrato de reprodução/download que ele vai consumir depois. Nenhuma decisão de frontend está sendo adiada por omissão — as TDs de frontend da Fase 02 (`phase-02-auth-frontend/TD-01..TD-07`, com destaque para a fronteira de BFF estrito) seguem valendo e aparecem como restrição explícita dentro da TD-10.

**Restrições herdadas (não reabertas aqui):** `@nestjs/config` + Joi + namespaces com `registerAs` (`phase-01-configuracao-base/TD-01..TD-04`); DTOs com `class-validator` (`phase-02-auth/TD-06`); filtro de exceção de domínio e o contrato `{ statusCode, error, message }` (`phase-02-auth/TD-07`); `@nestjs/throttler` (`phase-02-auth/TD-08`); guard JWT e opt-out via `@Public()` (`phase-02-auth/TD-02`, `TD-09`); `@nestjs/swagger` + `openapi.json` exportado (`openapi-docs-nestjs/TD-01..TD-03`); BFF estrito com uma única `API_URL` server-only (`next-frontend-config-base/TD-03`).

**Versões instaladas consultadas:** NestJS 11.0.1, TypeORM 0.3.28, pg 8.20.0, Node 25.6.0 (`Dockerfile.dev`), PostgreSQL 17, TypeScript 5.9.3 emitindo CommonJS.

---

## TD-01: Tecnologia de Fila para o Processamento de Vídeo em Segundo Plano

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** O diagrama de arquitetura (`docs/diagrams/software-arch.mermaid`) e o `CLAUDE.md` da raiz marcam a Message Queue como **TBD** — esta é a única escolha de stack genuinamente em aberto da fase. A fila leva os jobs de processamento da API até o worker de FFmpeg, e a escolha determina um novo serviço no Compose, um novo namespace de configuração, o formato de execução do worker (TD-06) e a semântica de retry e DLQ (TD-11). Jobs de vídeo são longos (minutos para um arquivo de 10GB), então o mecanismo precisa sobreviver a reinícios do worker e suportar retentativas limitadas com backoff.

**Options:**

### Option A: BullMQ + Redis (`bullmq` 5.81.2 via `@nestjs/bullmq` 11.0.4)
- Fila de jobs sobre Redis; o `@nestjs/bullmq` oferece `BullModule.forRootAsync`/`registerQueue` e os decorators `@Processor`/`WorkerHost`, que encaixam no estilo de módulos e configuração com `registerAs` já usado no projeto. O peer range é `@nestjs/common ^10 || ^11`, compatível com o 11.0.1 instalado.
- **Pros:** integração de primeira classe com NestJS; `attempts` e backoff exponencial com jitter embutidos; o conjunto `failed` funciona como DLQ; progresso de job e controle de concorrência prontos; o próprio guia de testes do projeto já esboça a configuração de BullMQ para testes de integração.
- **Cons:** acrescenta o Redis como nova dependência de infraestrutura (mais um serviço no Compose, mais uma coisa a operar); os jobs vivem fora da fronteira transacional do PostgreSQL, então enfileirar depois do commit exige cuidado.

### Option B: pg-boss 12.26.3 (fila no PostgreSQL já existente)
- Implementa a fila como tabelas dentro do PostgreSQL, usando `SKIP LOCKED` para consumo concorrente. Nenhum broker novo.
- **Pros:** zero infraestrutura nova — reaproveita o Postgres 17 que já está no Compose; o enfileiramento pode compartilhar a mesma transação do INSERT do vídeo, o que elimina completamente o problema de escrita dupla; retry, backoff, agendamento e arquivamento são nativos.
- **Cons:** não existe módulo oficial para NestJS (fiação manual de providers); jobs longos e polling frequente colocam carga extra no mesmo banco que atende as requisições dos usuários; ecossistema menor e menos familiar para quem for revisar; o guia de testes do projeto não tem nenhum padrão para ele.

### Option C: RabbitMQ via `@nestjs/microservices`
- Broker AMQP com a camada de transporte nativa do NestJS; o worker vira um microserviço consumindo uma fila.
- **Pros:** broker feito para isso, com roteamento, prefetch e dead-letter exchanges maduros; o transporte é first-party do NestJS; escala bem para múltiplos tipos de worker.
- **Cons:** maior pegada operacional das três opções; retry e backoff precisam ser montados com DLX + TTL em vez de uma única opção de configuração; o `@nestjs/microservices` modela requisição/resposta e eventos, não jobs longos com progresso — o estado do job (tentativas, falhas) teria que ser controlado na mão.

**Recommendation:** **Option A (BullMQ + Redis)** — é a única opção que combina módulo NestJS first-party, retry/backoff/DLQ como configuração em vez de construção manual, e um padrão que já existe na própria skill `testing-guide-nestjs-project` do projeto. A Option B é genuinamente atraente por evitar um serviço novo e por permitir o enfileiramento transacional, e é a escolha certa se o objetivo for a menor superfície de infraestrutura possível; o que pesa contra ela é a ausência de integração com NestJS e de qualquer precedente no projeto, o que joga custo para dentro de cada SI da fase.

**Decision:** A (BullMQ + Redis)
**Libraries:** `bullmq`, `@nestjs/bullmq`

---

## TD-02: Biblioteca Cliente S3 para o Object Storage

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O backend de storage não está em aberto — o projeto mira armazenamento compatível com S3 e roda MinIO no Docker localmente (`docs/diagrams/software-arch.mermaid`: "S3 or MinIO"). O que está em aberto é qual biblioteca cliente a API e o worker usam para criar buckets, gerar URLs pré-assinadas (TD-04, TD-10) e ler/escrever objetos. A escolha precisa suportar **URLs pré-assinadas para partes individuais de um multipart**, que é o que faz a estratégia de 10GB funcionar.

**Options:**

### Option A: `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (v3.1096.0)
- SDK oficial da AWS v3, modular. Conversa com o MinIO definindo `endpoint` + `forcePathStyle: true`. A assinatura fica num pacote separado e pequeno: `getSignedUrl(client, command, { expiresIn })`.
- **Pros:** o mesmo código roda contra MinIO em dev e S3 real em produção mudando apenas variáveis de ambiente — exatamente a portabilidade que a arquitetura do projeto pressupõe; permite assinar *qualquer* comando, inclusive o `UploadPartCommand`, que a Option A da TD-04 exige; tipos TypeScript de primeira classe; releases contínuos.
- **Cons:** API verbosa baseada em objetos de comando; traz vários pacotes `@aws-sdk/*`; o presigner é uma dependência extra que precisa ficar alinhada em versão com o cliente.

### Option B: cliente `minio` para JS 8.0.7
- Cliente próprio do MinIO, com API mais compacta baseada em métodos (`putObject`, `presignedGetObject`, `presignedPutObject`).
- **Pros:** superfície menor e mais ergonômica; funciona contra a AWS S3 também; dependência única.
- **Cons:** URLs pré-assinadas para *partes individuais* de um multipart não fazem parte da API de alto nível documentada, o que derruba a Option A da TD-04; por ser MinIO-first, é a escolha menos natural para uma eventual migração para o S3 de verdade; ecossistema TypeScript menor.

### Option C: Um wrapper NestJS da comunidade (ex.: `nestjs-minio-client`)
- Wrapper fino de DI que expõe o cliente como provider injetável.
- **Pros:** evita escrever um módulo e um provider pequenos à mão.
- **Cons:** acrescenta uma dependência de terceiros para economizar talvez 40 linhas; o projeto já tem um padrão estabelecido de embrulhar infraestrutura no próprio módulo (o `MailModule` sobre o `@nestjs-modules/mailer`); wrappers ficam atrasados em relação ao SDK que embrulham.

**Recommendation:** **Option A (`@aws-sdk/client-s3` + presigner)** — é a única opção que assina partes individuais de multipart de forma limpa, que é o mecanismo em que a exigência dos 10GB se apoia, e mantém a troca MinIO-em-dev/S3-em-produção como mudança de configuração. Embrulhe num `StorageModule` do próprio projeto, espelhando como o `MailModule` embrulha o transporte de e-mail.

**Decision:** A (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`

---

## TD-03: Organização de Buckets e Chaves de Objeto

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** As chaves são um contrato entre componentes: a API as gera ao iniciar um upload, o worker lê a origem e escreve o thumbnail, a tabela `videos` as persiste, e o bootstrap do Compose cria o bucket. Mudar o layout depois significa migração de dados, então isso se decide uma vez, aqui. A restrição relevante do `docs/project-plan.md` é que o crescimento e o custo de armazenamento devem ser considerados desde o início, o que favorece um layout onde tudo que pertence a um vídeo possa ser localizado — e apagado — por prefixo.

**Options:**

### Option A: Bucket único, prefixo por vídeo
- Um bucket (ex.: `streamtube`), com chaves como `videos/{videoId}/original{ext}` e `videos/{videoId}/thumbnail.jpg`.
- **Pros:** tudo de um vídeo vive sob um prefixo — remoção, regras de ciclo de vida e atribuição de custo viram uma operação de prefixo só; um único bucket para criar e configurar no Compose; o `videoId` (um UUID) torna as chaves não-adivinháveis e livres de colisão por construção.
- **Cons:** originais e thumbnails dividem o mesmo bucket, então não podem receber políticas de acesso ou de ciclo de vida diferentes sem regras escopadas por prefixo.

### Option B: Dois buckets, separados por tipo de ativo
- `streamtube-videos` e `streamtube-thumbnails`, cada um com chave `{videoId}`.
- **Pros:** thumbnails (pequenos, públicos, quentes) e originais (enormes, privados, frios) ganham políticas de acesso, classes de armazenamento e regras de ciclo de vida independentes — a resposta mais limpa para a preocupação com custo.
- **Cons:** apagar um vídeo toca dois buckets; dois buckets para inicializar e manter sincronizados entre ambientes; mais superfície de configuração para uma fase em que os thumbnails ainda não são ativos públicos.

### Option C: Um bucket por canal
- Um bucket por canal, com chave por vídeo.
- **Pros:** isolamento natural por tenant e contabilização de uso por canal.
- **Cons:** buckets são um recurso escasso, lento de criar e com limite por conta na S3 real — isso não sobrevive ao contato com produção; a criação de bucket entraria no caminho do cadastro.

**Recommendation:** **Option A (bucket único, prefixo por vídeo)** — atende à preocupação com crescimento através de regras de ciclo de vida escopadas por prefixo, mantendo a infraestrutura desta fase em um único bucket. A Option B é o formato melhor a longo prazo e vale revisitar quando os thumbnails passarem a ser servidos publicamente nas Fases 04/05; separar naquele momento é uma cópia, não um redesenho, porque a chave já carrega o tipo do ativo.

**Decision:** A (Bucket único, prefixo por vídeo)

---

## TD-04: Estratégia de Upload para Arquivos de até 10GB

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** Este é o núcleo arquitetural da fase. O `docs/project-plan.md` acrescenta, nos Pontos de Atenção, uma exigência que o bullet da capacidade não diz: o upload precisa "permitir retomar em caso de falha de conexão" — **retomabilidade está explicitamente no escopo**, não é um extra desejável. Qualquer desenho que faça 10GB atravessarem o processo Node.js da API ocupa uma requisição pela duração inteira da transferência, que é justamente o modo de falha que a fase existe para evitar. A escolha define o handshake que o frontend vai implementar numa fase posterior, daí ser `Cross-layer`.

**Options:**

### Option A: Upload multipart do S3 com URLs pré-assinadas
- A API chama `CreateMultipartUpload` e devolve URLs pré-assinadas de `UploadPart`; o cliente faz PUT de cada parte **direto no storage**; depois o cliente pede à API que execute o `CompleteMultipartUpload`.
- **Pros:** nenhum byte passa pela API — a exigência dos 10GB é atendida por arquitetura, não por ajuste fino; retomável na granularidade da parte (re-PUT apenas da parte que falhou); as partes sobem em paralelo; é nativo de S3/MinIO, sem dependência além da TD-02.
- **Cons:** o cliente carrega complexidade real (dividir o arquivo, rastrear a ETag de cada parte, retentar, concluir); três idas e voltas até a API; uploads multipart abandonados consomem armazenamento até que uma regra de ciclo de vida os aborte.

### Option B: Protocolo tus de upload retomável (`@tus/server` 2.4.2 + `@tus/s3-store` 2.0.5)
- Protocolo padrão de upload retomável; o servidor tus recebe os chunks e os repassa ao S3 como um upload multipart.
- **Pros:** retomabilidade é o propósito inteiro do protocolo, especificado e testado em produção mundo afora; bibliotecas cliente maduras fazem o fatiamento, a negociação de offset e o retry pelo frontend; um único endpoint bem definido em vez de um handshake sob medida.
- **Cons:** os bytes ainda atravessam o container da API — em streaming e não em buffer, então não estoura a memória, mas consome banda e conexões da API durante toda a transferência; montar um servidor tus dentro do NestJS significa desviar do pipeline normal de controllers e guards naquela rota, então autenticação e o contrato de erro do projeto precisam de fiação própria.

### Option C: Um único PUT pré-assinado
- A API devolve uma URL pré-assinada de `PutObject`; o cliente envia o arquivo inteiro numa requisição.
- **Pros:** de longe o mais simples — uma URL pré-assinada, direto no storage, trivial dos dois lados.
- **Cons:** **nenhuma retomabilidade** — cair a conexão em 9GB recomeça do zero, contrariando diretamente a exigência do project-plan; o S3 limita objetos enviados em PUT único a 5GB, abaixo do alvo de 10GB.

### Option D: Upload através da API (streaming multipart/form-data)
- O cliente faz POST do arquivo para um endpoint NestJS, que o encaminha ao storage.
- **Pros:** convencional; autenticação, validação e contrato de erro vêm de graça do pipeline existente.
- **Cons:** prende um worker da API pela transferência inteira; sem retomabilidade; é explicitamente apontado no enunciado do desafio como o caminho errado.

**Recommendation:** **Option A (multipart pré-assinado)** — é a única opção que simultaneamente mantém a API fora do caminho dos dados *e* oferece retomabilidade, que são as duas exigências duras. A Option B é uma alternativa legítima e seria preferível se a prioridade fosse minimizar o trabalho do frontend, já que as bibliotecas cliente do tus eliminam a lógica de fatiamento; a troca é que a API vira gargalo de banda. Vale notar que a complexidade de cliente da Option A cai nas Fases 04/05, não aqui — esta fase entrega os três endpoints e os prova com testes.

**Decision:** A (Upload multipart do S3 com URLs pré-assinadas)

---

## TD-05: Pré-cadastro do Rascunho e Sinal de Conclusão do Upload

**Scope:** Cross-layer

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** A capacidade exige que a linha do vídeo exista como rascunho *antes* de os bytes chegarem, o que dá ao fluxo de upload um começo (criar rascunho, entregar credenciais de upload) e um fim (bytes no storage, enfileirar o processamento). Como o sistema descobre que o upload terminou determina se é possível disparar processamento para um arquivo que na verdade não está completo, e o que acontece com rascunhos cujo upload foi abandonado.

**Options:**

### Option A: Conclusão confirmada pelo cliente
- `POST /videos` cria o rascunho e devolve as URLs de upload; o cliente envia; `POST /videos/{id}/complete` executa o `CompleteMultipartUpload` no servidor e enfileira o job de processamento.
- **Pros:** a própria API conclui o multipart, então ela verifica que o objeto existe e sabe o tamanho dele antes de enfileirar — um cliente não consegue disparar processamento para um objeto inexistente; o fluxo é explícito e fácil de testar de ponta a ponta; nenhuma configuração do lado do storage.
- **Cons:** um cliente que envia os bytes e nunca chama `complete` deixa um rascunho órfão e um multipart inacabado; exige uma política de limpeza à parte.

### Option B: Notificação de evento do storage
- Uma notificação de bucket do MinIO/S3 dispara na criação do objeto e publica o job de processamento.
- **Pros:** a conclusão é observada na fonte da verdade — não depende de cooperação do cliente, então uploads abandonados simplesmente nunca geram evento; desacopla a API do fim do upload.
- **Cons:** acopla o sistema a uma configuração de notificação específica de storage, que difere entre MinIO e S3, enfraquecendo a paridade dev/prod que a TD-02 compra; o evento carrega apenas a chave, então mapear de volta para a linha do vídeo e para o usuário que enviou é indireto; mais difícil de exercitar de forma determinística nos testes.

### Option C: Reconciliação por polling
- Um job agendado varre os rascunhos e verifica no storage se o objeto existe e está completo.
- **Pros:** não depende nem de cooperação do cliente nem de eventos do storage; serve também como mecanismo de limpeza.
- **Cons:** o processamento começa com até um intervalo de polling de atraso, o que é uma experiência ruim para o caminho principal; o custo do polling cresce com o número de rascunhos abertos.

**Recommendation:** **Option A (conclusão confirmada pelo cliente)**, com um faxineiro agendado emprestado da Option C para abortar multiparts abandonados e expirar rascunhos parados. A A é a única opção em que a API valida o objeto antes de enfileirar, e é a mais testável; a C sozinha é lenta demais para o caminho feliz, mas é a ferramenta certa para as sobras. A Option B merece ser revisitada em produção, onde eventos de storage são mais confiáveis do que clientes.

**Decision:** A (Conclusão confirmada pelo cliente) + faxineiro agendado emprestado da Option C

**Note:** O faxineiro é um job repetível na própria fila da TD-01, executado pelo worker da TD-06: aborta o multipart e marca como `failed` os rascunhos parados em `draft` além de um prazo configurável (padrão 24h). Nenhuma infraestrutura de agendamento nova.

---

## TD-06: Formato de Execução do Worker de Vídeo

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** O diagrama de arquitetura modela o Video Worker como um container próprio que consome da fila, lê e escreve no storage e **atualiza o banco de dados diretamente**. O FFmpeg é pesado em CPU e memória e não pode competir com a API pelo event loop. O `Dockerfile.dev` atual (`node:25.6.0-slim`) não tem o binário do FFmpeg, então o worker precisa da própria imagem de qualquer forma.

**Options:**

### Option A: Container separado rodando um application context standalone do Nest
- Dockerfile próprio (Node + FFmpeg), entrypoint próprio chamando `NestFactory.createApplicationContext(WorkerModule)`, com o worker do BullMQ registrado dentro.
- **Pros:** corresponde exatamente ao diagrama de arquitetura; reaproveita integralmente a DI, os namespaces de configuração, as entidades do TypeORM e o módulo de storage já existentes — nenhum código de infraestrutura duplicado; escala e reinicia de forma independente da API; trabalho pesado de CPU não degrada a latência da API.
- **Cons:** uma segunda imagem para construir e manter em sincronia; um segundo lugar onde configuração e entidades são conectadas; um pouco mais de superfície no Compose.

### Option B: Worker dentro do processo da API
- Registrar o processor do BullMQ no `AppModule`; o container da API também consome jobs.
- **Pros:** a configuração mais simples possível — uma imagem, um serviço, um deploy; toda a fiação já existe.
- **Cons:** o FFmpeg disputa CPU com o atendimento de requisições HTTP; um pico de memória processando um arquivo grande pode derrubar a API; API e worker deixam de escalar e reiniciar de forma independente; contraria o diagrama de arquitetura, que o desafio trata como o desenho-alvo.

### Option C: Container separado rodando um script Node puro (sem NestJS)
- Um script standalone com clientes próprios de Redis, S3 e Postgres.
- **Pros:** pegada de runtime mínima; sem custo de boot do framework.
- **Cons:** duplica validação de configuração, definição de entidades e acesso ao storage fora do container de DI — exatamente a divergência contra a qual o princípio de Responsabilidade Única do projeto alerta; dois jeitos diferentes de chegar ao mesmo banco.

**Recommendation:** **Option A (container separado, application context do Nest)** — é a única opção que satisfaz o diagrama de arquitetura e a exigência de isolamento reaproveitando os módulos existentes. O Dockerfile extra é um custo único; o modo de falha da Option B (um processamento de 10GB travando a API) é precisamente o que a fase pretende evitar.

**Decision:** A (Container separado rodando um application context standalone do Nest)

---

## TD-07: Forma de Integração com o FFmpeg

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)" e "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** O worker precisa extrair duração e metadados (`ffprobe`) e recortar um único frame como thumbnail (`ffmpeg`). Como esses binários são invocados a partir do Node determina o tratamento de erro, a testabilidade e o risco de manutenção que entra no projeto.

**Options:**

### Option A: `child_process.spawn` direto de `ffmpeg` / `ffprobe`
- O worker invoca os binários instalados na sua imagem, faz o parse do JSON de saída do `ffprobe` e aguarda o encerramento do processo.
- **Pros:** nenhuma dependência e nenhuma camada de abstração entre o código e a ferramenta que faz o trabalho; código de saída e stderr ficam disponíveis na íntegra, o que importa para o caminho de falha da TD-11; a CLI do FFmpeg é estável e a documentação dela se aplica diretamente.
- **Cons:** arrays de argumentos e parse de JSON escritos à mão; cada invocação precisa do próprio timeout e cuidado com os streams.

### Option B: `fluent-ffmpeg` 2.1.3
- Wrapper JS fluente que gera as linhas de comando do FFmpeg, com eventos de progresso e conclusão.
- **Pros:** API encadeada legível; helpers prontos como `.screenshots()` para thumbnail e `ffprobe()` devolvendo metadados já parseados; menos código repetitivo.
- **Cons:** **último release em 22/05/2025 — cerca de 14 meses sem publicação**, um risco real de manutenção para uma dependência nova; as definições de tipo próprias ficam atrasadas; no fim ele monta a mesma string de CLI, então depurar significa ler através do wrapper mesmo assim.

### Option C: `ffmpeg-static` / `@ffmpeg-installer/ffmpeg` (binário como dependência npm)
- O binário do FFmpeg é instalado via npm em vez de pela imagem.
- **Pros:** nenhuma mudança no Dockerfile; a versão do binário fica travada no lockfile junto com o código.
- **Cons:** distribui um binário grande e específico de plataforma pelo npm; o projeto já constrói a própria imagem do worker, onde `apt-get install ffmpeg` é uma linha; é ortogonal a *como* o binário é invocado, então não substitui de fato a A nem a B.

**Recommendation:** **Option A (`spawn` direto), com o FFmpeg instalado na imagem do worker** — para duas operações (extrair metadados e recortar um frame) o wrapper agrega pouco, e assumir uma dependência que não publica há mais de um ano para economizar um punhado de linhas é uma troca ruim. O `spawn` direto também entrega o stderr cru de que o catálogo de erros da TD-11 precisa. Escolha a Option B se você espera que o worker cresça para transcodificação de verdade (múltiplas resoluções, empacotamento HLS) na Fase 05, onde a API fluente começaria a compensar.

**Decision:** A (`child_process.spawn` direto de `ffmpeg` / `ffprobe`, FFmpeg instalado na imagem do worker)

---

## TD-08: Como o Worker Lê o Arquivo de Origem

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** A TD-07 resolve qual ferramenta roda; esta resolve o que ela lê. Em 10GB, a resposta ingênua — baixar o objeto inteiro para o disco local primeiro — tem custo real em tempo, disco e dimensionamento do container. As duas operações necessárias (extrair metadados e recortar um frame do início) só precisam de uma fração pequena do arquivo, então o padrão de acesso é uma escolha genuína.

**Options:**

### Option A: O FFmpeg lê direto de uma URL pré-assinada
- O worker gera uma URL pré-assinada de vida curta e a passa como input para `ffmpeg`/`ffprobe`; o FFmpeg emite requisições HTTP com `Range` e busca apenas os bytes de que precisa.
- **Pros:** nenhuma cópia local de um arquivo de 10GB — o container do worker não precisa de volume grande; metadados e um frame de timestamp baixo exigem apenas o começo do arquivo, então é rápido; escala para qualquer tamanho de arquivo.
- **Cons:** depende de o storage servir requisições `Range` corretamente (MinIO e S3 servem) e de o FFmpeg estar compilado com suporte a protocolos de rede; uma URL que expira no meio da operação faz o job falhar; instabilidades de rede aparecem como erros do FFmpeg que precisam ser mapeados.

### Option B: Baixar o objeto para um diretório temporário e então processar
- O worker faz stream do objeto para o disco local, roda o FFmpeg contra o arquivo e apaga.
- **Pros:** o mais simples e previsível — I/O de arquivo local, sem semântica de rede dentro do FFmpeg; trivialmente reproduzível em testes; imune à expiração da URL.
- **Cons:** transfere os 10GB inteiros para ler alguns megabytes deles; o container do worker precisa de mais de 10GB de espaço temporário por job concorrente, o que limita a concorrência por disco em vez de por CPU; acrescenta minutos de download puro a cada job.

### Option C: Ler por `Range` apenas o prefixo necessário para um arquivo temporário
- O worker busca os primeiros N MB via `GetObject` com range, grava localmente e extrai os metadados dali.
- **Pros:** uso de disco limitado e previsível; simplicidade de arquivo local para o FFmpeg.
- **Cons:** N é um chute — o átomo `moov` no fim de um MP4 torna a leitura de prefixo pouco confiável; falha silenciosamente para alguns arquivos, que é o pior tipo de falha.

**Recommendation:** **Option A (URL pré-assinada como input do FFmpeg)** — é a única opção cujo custo não cresce com o tamanho do arquivo, que é o ponto inteiro da exigência dos 10GB, e dispensa dimensionar um volume temporário. Configure o TTL da URL com folga generosa sobre a duração esperada do job. A Option B é o plano B mais seguro caso a leitura de rede do FFmpeg se mostre instável contra o MinIO durante a implementação; essa troca deve ser redecidida com evidência, não presumida.

**Decision:** A (O FFmpeg lê direto de uma URL pré-assinada)

---

## TD-09: Identificador da URL Única do Vídeo

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Cada vídeo precisa de um identificador público que nunca colida. O `docs/project-plan.md` afia a exigência: a URL deve ser **curta** além de única. O identificador aparece na URL pública sobre a qual o frontend faz roteamento, então é um contrato cross-layer. Registre uma restrição de stack descoberta durante a pesquisa: o backend compila para CommonJS, e o `nanoid` 5.x/6.x são ESM-only — apenas a linha 3.x entrega um ponto de entrada CJS.

**Options:**

### Option A: Reaproveitar a chave primária UUID
- O `videos.id` UUID (já gerado por `uuid_generate_v4()`, como nas migrations existentes) serve também como identificador público.
- **Pros:** nenhuma coluna nova, nenhuma dependência nova, unicidade garantida pelo banco; já é o padrão de identificador estabelecido no projeto.
- **Cons:** 36 caracteres — o oposto da exigência de "URL curta"; expõe a chave primária interna em URLs públicas.

### Option B: Slug curto aleatório com constraint de unicidade e retry
- Uma coluna `public_id` dedicada: 10 a 12 caracteres de um alfabeto seguro para URL via `crypto.randomBytes`, com índice único e retry limitado em caso de colisão.
- **Pros:** curto e não-enumerável; nenhuma dependência nova (`crypto` é nativo e o Node 25 já é o runtime); **espelha um padrão que o código já usa** — o retry de colisão de nickname em `channels.service.ts`; o banco, e não a aplicação, é o árbitro final da unicidade.
- **Cons:** algumas dezenas de linhas de geração e retry para escrever e testar; um segundo identificador convivendo com a PK.

### Option C: `nanoid` 3.3.11
- Biblioteca feita para IDs curtos; 21 caracteres por padrão, configurável.
- **Pros:** conhecida, auditada, e com a matemática de colisão documentada; uma chamada de uma linha.
- **Cons:** ficaria presa à linha legada 3.x por compatibilidade com CommonJS, então o projeto adotaria uma dependência que não consegue atualizar sem migrar para ESM; ainda assim precisa da constraint de unicidade e do retry para estar correta, então economiza apenas o gerador.

### Option D: Sqids sobre uma sequência
- Codifica um inteiro monotônico numa string curta ofuscada.
- **Pros:** os IDs mais curtos possíveis, livres de colisão por construção — nenhuma lógica de retry.
- **Cons:** os IDs são decodificáveis de volta para a sequência, vazando a contagem total de vídeos e a ordem de criação; acrescenta uma sequência para manter ao lado da PK UUID.

**Recommendation:** **Option B (slug curto aleatório + constraint de unicidade + retry)** — é a única opção que satisfaz "curta", "não-enumerável" e "sem dependência nova" ao mesmo tempo, e reaproveita um tratamento de colisão já provado neste código. A Option A é o atalho pragmático se você concluir que o "curta" do project-plan é orientação e não requisito — se for por esse caminho, diga isso explicitamente na decisão, já que é a única exigência que ela não cumpre.

**Decision:** B (Slug curto aleatório com constraint de unicidade e retry)

---

## TD-10: Entrega do Vídeo — Streaming e Download

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)" e "Download do vídeo pelo usuário"

**Context:** A reprodução precisa começar sem baixar o arquivo inteiro, o que na prática significa requisições HTTP com `Range` respondidas com `206 Partial Content`; o download é o mesmo objeto servido com semântica de anexo. Há uma **tensão a resolver explicitamente**: o diagrama de arquitetura desenha `frontend → storage` como "Streams", implicando que o browser fala direto com o storage, enquanto a decisão `next-frontend-config-base/TD-03` estabeleceu um BFF estrito em que o browser só conversa com rotas same-origin do Next. Qualquer que seja a opção escolhida, a decisão precisa dizer como essa tensão foi resolvida.

**Options:**

### Option A: `302` redirecionando para um GET pré-assinado de vida curta
- A API autoriza a requisição e então redireciona para uma URL pré-assinada do storage; o storage serve os bytes, tratando `Range`/`206` nativamente. O download usa o mesmo mecanismo com `response-content-disposition=attachment`.
- **Pros:** a API nunca toca os bytes do vídeo — a propriedade sobre a qual a fase inteira é construída; `Range`, `206`, cache e offload para CDN vêm de graça da camada de storage; escala sem consumir capacidade da API; corresponde à aresta "Streams" do diagrama de arquitetura.
- **Cons:** o browser recebe uma URL do storage, então a fronteira de BFF estrito é cruzada para mídia (defensável: mídia não é dado de API, e a URL é de vida curta e não-adivinhável); a URL pré-assinada pode ser compartilhada até expirar; o controle de acesso é aplicado apenas no momento do redirecionamento.

### Option B: A API repassa os bytes com `Range` → `206`
- A API faz um `GetObject` com range no storage e encaminha ao cliente, implementando o `206` ela mesma.
- **Pros:** preserva a fronteira de BFF estrito perfeitamente; cada byte passa por uma checagem de autorização, então revogação é imediata; o storage permanece inteiramente privado.
- **Cons:** coloca a API de volta no caminho dos dados durante a reprodução — exatamente o gargalo que a TD-04 se esforça para evitar, e pior, porque o tráfego de reprodução é muito maior que o de upload; exige implementar à mão o parse de `Range` e a semântica de `206` corretamente; sem offload para CDN.

### Option C: Empacotamento HLS
- O worker segmenta cada vídeo numa playlist de bitrate adaptativo; o cliente reproduz o manifesto.
- **Pros:** a resposta padrão da indústria para entrega de vídeo de verdade — qualidade adaptativa, início rápido, busca sem ranges grandes.
- **Cons:** exige transcodificação de verdade, multiplicando tempo de processamento e armazenamento por vídeo; muito além de uma fase cujo escopo declarado de processamento é "duração, metadados e um thumbnail"; precisa de uma biblioteca de player no frontend.

**Recommendation:** **Option A (redirecionar para GET pré-assinado)** — mantém a API fora do caminho da mídia, obtém a semântica correta de `206` do storage em vez de código escrito à mão, e é o que o diagrama de arquitetura já descreve. Registre explicitamente na decisão que isso estreita a regra de BFF estrito para *dados de API apenas*, com mídia servida por URLs pré-assinadas de vida curta. A Option C é a resposta certa para um produto de streaming real e é a evolução natural na Fase 05; está fora de escopo aqui.

**Decision:** A (`302` redirecionando para um GET pré-assinado de vida curta)

**Note:** Tensão com `next-frontend-config-base/TD-03` resolvida explicitamente: a regra de BFF estrito passa a valer para **dados de API**; mídia (bytes de vídeo e thumbnail) é servida por URLs pré-assinadas de vida curta emitidas pela API depois da checagem de autorização. Na Fase 03 a autorização de streaming/download é restrita ao dono do canal (clarificação do AMB-1 em `docs/phases/phase-03-videos/validation.md`); acesso anônimo a vídeos publicados entra na Fase 04 junto com a visibilidade.

---

## TD-11: Ciclo de Status do Vídeo e Política de Falha no Processamento

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload" e "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** O desafio exige que o ciclo de status (`rascunho → processando → pronto/erro`) esteja refletido no banco, e exige uma resposta explícita para o que acontece quando o processamento falha. Os estados também são contrato público: o frontend vai consultá-los ou exibi-los na Fase 04. A política de retentativa precisa ser coerente com a fila escolhida na TD-01, e o conjunto de estados precisa ser granular o bastante para distinguir "esperando os bytes" de "bytes chegaram, esperando o worker".

**Options:**

### Option A: Cinco estados — `draft → uploaded → processing → ready | failed`
- `draft` na criação, `uploaded` depois que a conclusão é confirmada (TD-05), `processing` quando o worker pega o job, e então `ready` ou `failed`. Retentativas limitadas com backoff exponencial; `failed` só é gravado depois de esgotadas as tentativas, com o motivo da falha persistido.
- **Pros:** distingue um upload abandonado (`draft`) de um acúmulo na fila (`uploaded`) — problemas diferentes que pedem respostas operacionais diferentes; as retentativas ficam invisíveis para o usuário, que vê `processing` o tempo todo; o motivo persistido torna o `failed` acionável e alimenta o Error Catalog.
- **Cons:** cinco estados para documentar, migrar e testar; o `uploaded` é efêmero no caminho feliz.

### Option B: Quatro estados — `draft → processing → ready | failed`
- O sinal de conclusão do upload move o vídeo direto para `processing`.
- **Pros:** menos estados, enum e testes mais simples; mapeia um-para-um com a redação do desafio.
- **Cons:** o `processing` mistura "na fila" com "efetivamente sendo trabalhado", então uma fila travada fica indistinguível de um FFmpeg lento — exatamente o diagnóstico de que você precisa quando o worker se comporta mal.

### Option C: Quatro estados mais uma coluna separada de tentativas
- Status como na B, com tentativas e último erro em colunas dedicadas.
- **Pros:** observabilidade completa do processamento sem inchar o enum de status; a contagem de tentativas fica consultável para operação.
- **Cons:** duplica um estado que o BullMQ já controla no job; duas fontes de verdade sobre a mesma tentativa, que podem divergir.

**Recommendation:** **Option A (cinco estados)** — o estado extra `uploaded` é o que separa "o usuário nunca terminou de enviar" de "o worker está atrasado", e essas situações pedem respostas diferentes; o custo é um valor a mais no enum. Persista o motivo da falha na linha independentemente da opção escolhida, já que os dados de job falho da fila não são duráveis a longo prazo. Qualquer que seja a escolha, defina as transições como a lista autoritativa no Data Model do plano — e lembre que um enum novo precisa ser adicionado ao `MANAGED_TYPES` em `src/database/migrations.integration-spec.ts`, ou o teste de migrations volta a quebrar em reexecuções.

**Decision:** A (Cinco estados — `draft → uploaded → processing → ready | failed`)

---

## TD-12: Provisionamento de Storage e Fila em Desenvolvimento e Testes

**Scope:** Repo-wide

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)" e "Serviço de processamento em segundo plano (filas)"

**Context:** Há um **conflito direto** a resolver. A skill herdada `testing-guide-nestjs-project` afirma, na seção de Object Storage, que dev e testes usam o **filesystem local** com um adaptador, e S3 apenas em produção. O desafio desta fase exige o oposto: storage, fila e worker precisam ser serviços reais rodando no Compose, e ele proíbe explicitamente simular o que dá para testar de verdade — não fazer isso está listado como reprovação automática. Como o guia de testes é uma convenção de projeto e não uma decisão registrada em `docs/decisions/`, este documento é o lugar certo para resolver.

**Options:**

### Option A: MinIO e broker de fila reais no Compose, usados por dev e por todos os níveis de teste
- O Compose ganha os serviços de storage e broker; testes de integração e e2e rodam contra eles, como já rodam contra o PostgreSQL real e o Mailpit.
- **Pros:** coerente com o tratamento que o projeto já dá a todo sistema externo — PostgreSQL e Mailpit são ambos reais nos testes; os testes exercitam o comportamento real de pré-assinatura, `Range` e multipart, que é exatamente onde mora o risco desta fase; atende diretamente à exigência do desafio.
- **Cons:** contradiz o texto atual da skill de teste, que precisa ser atualizada como parte da fase; testes mais lentos para subir e mais serviços que o desenvolvedor precisa ter rodando.

### Option B: Adaptador de filesystem local em dev/teste, S3 apenas em produção
- Manter a prescrição do guia de testes: uma abstração `StorageService` com driver de filesystem para os testes.
- **Pros:** testes rápidos e herméticos, sem serviços extras; a abstração de storage é útil por si só.
- **Cons:** o driver de filesystem não sabe pré-assinar URL, não faz multipart e não serve requisições `Range` — então ele só pode ser exercitado por testes que evitam justamente os mecanismos sobre os quais esta fase é construída; a abstração seria testada, a integração real não.

### Option C: Serviços reais, mais uma abstração de storage com driver de filesystem para testes unitários
- O Compose sobe os serviços reais para integração e e2e; a abstração existe para que testes unitários puros não precisem de infraestrutura.
- **Pros:** cobertura real onde importa, testes unitários rápidos onde infraestrutura não agrega; preserva a portabilidade que a interface de storage oferece.
- **Cons:** dois drivers para manter e manter alinhados em comportamento; risco de testes unitários passarem contra um driver de filesystem cuja semântica difere da do S3.

**Recommendation:** **Option A** — o risco genuíno da fase está concentrado em multipart pré-assinado, entrega com `Range` e o repasse pela fila, e nenhum desses pode ser exercitado contra um filesystem. Tratar storage e broker exatamente como PostgreSQL e Mailpit também é a escolha mais coerente com a postura de testes que o projeto já adota. Qualquer que seja a decisão, o `testing-guide-nestjs-project/references/external-systems.md` precisa ser atualizado nesta fase para a skill parar de contradizer o código — deixá-lo desatualizado violaria por si só o critério de consistência de documentação do desafio.

**Decision:** A (MinIO e broker de fila reais no Compose, usados por dev e por todos os níveis de teste)

---

## TD-13: Política de Aceitação do Arquivo de Upload (formatos, limite de 10GB e tamanho de parte)

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** A TD-04 define o *mecanismo* (multipart pré-assinado), mas não os *parâmetros* que transformam "até 10GB" em regra verificável: quais arquivos são aceitos como vídeo, em que momento o teto de 10GB é aplicado e qual o tamanho de cada parte. Como no multipart pré-assinado os bytes nunca passam pela API, ela não consegue inspecionar o arquivo durante o envio — só antes (o que o cliente declara) e depois (o que o storage confirma). Os limites do protocolo S3/MinIO restringem o espaço de escolha: parte mínima de 5 MiB (exceto a última), parte máxima de 5 GiB e no máximo 10.000 partes por upload. O resultado alimenta diretamente o Error Catalog e o contrato do `POST /videos` que o frontend vai consumir nas Fases 04/05 — por isso `Cross-layer`.

**Options:**

### Option A: Validação em dois pontos (declarado no início + confirmado na conclusão), allowlist de MIME e parte fixa definida pelo servidor
- No `POST /videos` o cliente declara `fileName`, `fileSize` e `contentType`; a API rejeita `fileSize` acima de 10 GiB (10.737.418.240 bytes) ou `contentType` fora de uma allowlist (`video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`). O servidor fixa o tamanho de parte (ex.: 64 MiB) e calcula o número de partes a partir do tamanho declarado. No `POST /videos/{id}/complete`, a API faz `HeadObject` depois do `CompleteMultipartUpload` e recusa o vídeo se o tamanho real divergir do declarado ou passar do teto. O ffprobe do worker é a verificação final de que o conteúdo é de fato um vídeo.
- **Pros:** o limite é aplicado antes de qualquer byte trafegar *e* confirmado contra a fonte da verdade, então um cliente que mente no tamanho declarado não passa; o servidor controla o número de partes e as URLs pré-assinadas emitidas, então o cliente não consegue pedir partes extras; 64 MiB × 160 partes cobre 10 GiB com folga dentro do limite de 10.000 partes e acima do mínimo de 5 MiB; a allowlist de MIME é barata e dá uma mensagem de erro clara cedo.
- **Cons:** o `contentType` declarado pelo cliente não é confiável sozinho (só o ffprobe confirma), então o Error Catalog precisa de um erro tardio de "arquivo não é um vídeo válido" além do erro antecipado; parte de tamanho fixo não se adapta à rede do cliente.

### Option B: Validação apenas na conclusão
- A API aceita qualquer declaração no início e só verifica tamanho e tipo depois do `CompleteMultipartUpload`.
- **Pros:** um único ponto de validação; contrato de início mais simples.
- **Cons:** um arquivo de 50GB é enviado por inteiro antes de ser recusado, consumindo banda e storage — exatamente o desperdício que o "sem impacto na performance" pede para evitar; o servidor não sabe quantas partes emitir sem um tamanho declarado.

### Option C: Tamanho de parte escolhido pelo cliente, servidor só valida limites
- O cliente informa o tamanho de parte desejado; a API valida 5 MiB ≤ parte ≤ 5 GiB e partes ≤ 10.000.
- **Pros:** o cliente pode adaptar a parte à qualidade da rede (partes menores retentam mais barato).
- **Cons:** mais superfície de validação e mais combinações para testar; ganho marginal numa fase em que nenhum cliente real existe ainda; trivial de adicionar depois sem quebrar o contrato (campo opcional).

**Recommendation:** **Option A** — o teto de 10GB vira uma regra aplicada duas vezes (antecipada, para não desperdiçar banda, e confirmada contra o storage, para não confiar no cliente), e o servidor mantém o controle do número de partes. Use parte fixa de 64 MiB e a allowlist de quatro MIME types acima. A verificação de que o arquivo é realmente um vídeo fica com o ffprobe no worker (TD-07), e a falha dele leva o vídeo a `failed` com motivo persistido (TD-11). A Option C pode entrar depois como campo opcional, sem quebrar o contrato.

**Decision:** A (Validação em dois pontos, allowlist de MIME e parte fixa de 64 MiB definida pelo servidor)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Tecnologia de Fila para o Processamento em Segundo Plano | A (BullMQ + Redis) | A (BullMQ + Redis) |
| TD-02 | Backend | Biblioteca Cliente S3 para o Object Storage | A (`@aws-sdk/client-s3` + presigner) | A (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) |
| TD-03 | Backend | Organização de Buckets e Chaves de Objeto | A (bucket único, prefixo por vídeo) | A (Bucket único, prefixo por vídeo) |
| TD-04 | Cross-layer | Estratégia de Upload para Arquivos de até 10GB | A (multipart pré-assinado) | A (Upload multipart do S3 com URLs pré-assinadas) |
| TD-05 | Cross-layer | Pré-cadastro do Rascunho e Sinal de Conclusão do Upload | A (confirmado pelo cliente) + faxineiro da C | A (Conclusão confirmada pelo cliente) + faxineiro agendado emprestado da Option C |
| TD-06 | Backend | Formato de Execução do Worker de Vídeo | A (container separado, app context do Nest) | A (Container separado rodando um application context standalone do Nest) |
| TD-07 | Backend | Forma de Integração com o FFmpeg | A (`spawn` direto) | A (`child_process.spawn` direto de `ffmpeg` / `ffprobe`, FFmpeg instalado na imagem do worker) |
| TD-08 | Backend | Como o Worker Lê o Arquivo de Origem | A (URL pré-assinada como input do FFmpeg) | A (O FFmpeg lê direto de uma URL pré-assinada) |
| TD-09 | Cross-layer | Identificador da URL Única do Vídeo | B (slug curto + constraint de unicidade) | B (Slug curto aleatório com constraint de unicidade e retry) |
| TD-10 | Cross-layer | Entrega do Vídeo — Streaming e Download | A (redirect para GET pré-assinado) | A (`302` redirecionando para um GET pré-assinado de vida curta) |
| TD-11 | Backend | Ciclo de Status do Vídeo e Política de Falha | A (cinco estados) | A (Cinco estados — `draft → uploaded → processing → ready | failed`) |
| TD-12 | Repo-wide | Provisionamento de Storage e Fila em Dev e Testes | A (serviços reais no Compose) | A (MinIO e broker de fila reais no Compose, usados por dev e por todos os níveis de teste) |
| TD-13 | Cross-layer | Política de Aceitação do Arquivo de Upload | A (dois pontos + allowlist + parte fixa de 64 MiB) | A (Validação em dois pontos, allowlist de MIME e parte fixa de 64 MiB definida pelo servidor) |
