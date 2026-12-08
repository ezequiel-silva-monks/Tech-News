# Tech News — GNews + Ollama

![Tela inicial do Tech News com seleção de categoria e quantidade de notícias](./public/screenshots/homepage.png)

Aplicação local para consultar notícias de tecnologia pela **GNews API** e gerar resumos em português com o modelo **Llama 3.1**, executado pelo **Ollama**.

A interface utiliza React, TypeScript e um carrossel manual com Swiper.js.

> O processamento pelo modelo acontece localmente. A consulta de notícias e o carregamento de imagens externas dependem de conexão com a internet.

## Funcionalidades

- Seleção entre duas modalidades:
  - **Últimas de tecnologia:** busca temática ordenada por data.
  - **Destaques de tecnologia:** manchetes da categoria de tecnologia.
- Escolha de 1, 5 ou 10 notícias.
- Resumos em português produzidos pelo `llama3.1`.
- Carrossel manual, sem reprodução automática.
- Exibição de fonte, data, palavras-chave e imagem, quando disponível.
- Placeholder para imagens ausentes ou com falha.
- Quiz com perguntas de quatro alternativas sobre as notícias, com trecho e fonte após cada resposta.
- Estados de carregamento e erro em uma tela dedicada.
- Cache temporário para reduzir consultas e processamento.

## Tecnologias

| Camada | Tecnologias |
|---|---|
| Interface | React e TypeScript |
| Desenvolvimento e build | Vite |
| Carrossel | Swiper.js |
| Backend local | Node.js e Express |
| Validação | Zod |
| Conversão de HTML para texto | html-to-text |
| Notícias | GNews API |
| Execução local do modelo | Ollama |
| Modelo de linguagem | Llama 3.1 |

## Arquitetura

```text
React + TypeScript
        │
        │ /api/news
        ▼
Backend local — Express
        ├── GNews API via HTTPS
        │   └── Notícias, fontes e imagens
        │
        └── Ollama local
            └── llama3.1 → resumo estruturado em português
```

A chave da GNews fica exclusivamente no backend. O navegador não consulta diretamente a API de notícias.

`GET /api/news` responde com Server-Sent Events. Cada resumo é enviado assim que fica pronto (`event: item`). Uma falha isolada chega como `event: item-error` e não descarta os resumos anteriores. Fechar a página ou voltar às opções encerra a conexão e aborta a chamada em andamento ao Ollama.

## Pré-requisitos

- Node.js 22 LTS ou outra versão suportada e compatível com o projeto.
- npm.
- [Ollama](https://ollama.com/) instalado.
- Modelo `llama3.1` disponível no Ollama.
- Conta e chave de API da [GNews](https://gnews.io/).
- Conexão com a internet para consultar notícias.

O desempenho da geração depende da memória e da capacidade de processamento da máquina.

## Instalação

### 1. Instale as dependências

Na pasta do projeto:

```bash
npm install
```

### 2. Baixe o modelo

```bash
ollama pull llama3.1
```

Confira os modelos instalados:

```bash
ollama list
```

Mantenha o Ollama em execução. Se necessário, inicie o serviço:

```bash
ollama serve
```

> Se o aplicativo Ollama já estiver executando o serviço, não é necessário iniciar uma segunda instância.

### 3. Configure as variáveis de ambiente

Crie o arquivo `.env` a partir do exemplo:

```bash
cp .env.example .env
```

Preencha:

```dotenv
PORT=3001
FRONTEND_ORIGIN=http://127.0.0.1:5173

OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=llama3.1

GNEWS_API_KEY=SUA_CHAVE_AQUI
GNEWS_LANG=pt
```

| Variável | Descrição |
|---|---|
| `PORT` | Porta do backend local. |
| `FRONTEND_ORIGIN` | Origem autorizada a acessar o backend pelo navegador. |
| `OLLAMA_URL` | Endereço do serviço Ollama. |
| `OLLAMA_MODEL` | Modelo utilizado para gerar os resumos. |
| `GNEWS_API_KEY` | Chave de autenticação da GNews. |
| `GNEWS_LANG` | Idioma das notícias: `pt` ou `en` nesta implementação. |

Mesmo quando as notícias são consultadas em inglês, a saída solicitada ao modelo é em português.

**Nunca versione o `.env` nem utilize o prefixo `VITE_` na chave da GNews.** Variáveis com esse prefixo podem ser expostas no frontend.

### 4. Execute o projeto

```bash
npm run dev
```

Acesse:

```text
http://127.0.0.1:5173
```

O backend utiliza, por padrão:

```text
http://127.0.0.1:3001
```

## Scripts

```bash
# Inicia frontend e backend em desenvolvimento
npm run dev

# Valida e gera o build do frontend
npm run build

# Visualiza o build do frontend
npm run preview

# Executa os testes unitários (Vitest, sem acesso à rede)
npm test
```

O comando `preview` não inicia o backend. Para utilizar a aplicação nesse modo, também é necessário configurar o acesso às rotas do backend; o proxy de desenvolvimento do Vite não faz parte do build.

## Como utilizar

1. Selecione **Últimas de tecnologia** ou **Destaques de tecnologia**.
2. Escolha a quantidade de notícias e a quantidade de perguntas do quiz: **Sem quiz** (`0`) ou de 1 a 3 perguntas (no máximo uma pergunta por notícia). O padrão é o máximo possível (3 perguntas com 3 ou mais notícias; 1 pergunta com 1 notícia).
3. Clique em **Explorar notícias**.
4. Os cards aparecem conforme cada resumo fica pronto. Se o quiz estiver ativado, o progresso muda para **Gerando o quiz…** mantendo o cronômetro ativo. Voltar às opções cancela a geração em andamento (incluindo o quiz) e libera a fila no servidor.
5. Navegue pelo carrossel usando setas, indicadores, teclado ou gesto de deslizar.
6. Utilize o link da publicação para conferir a fonte original.
7. Com o quiz já pronto no fluxo inicial, clique em **Iniciar quiz** para abrir imediatamente sem nova chamada ao servidor. Se você escolheu **Sem quiz** ou houve erro isolado na geração do quiz, as notícias continuam disponíveis e o botão **Fazer quiz** permite montar o quiz sob demanda. Depois de cada resposta, a tela mostra o trecho do resumo que a sustenta e a fonte. No fim, o resultado mostra a porcentagem e revisa as perguntas erradas, com a sua resposta, a correta e o trecho.
8. Clique em **Exportar apresentação em PDF** no cabeçalho para baixar `tech-news-apresentacao-YYYY-MM-DD.pdf` em formato paisagem (A3), contendo uma página por notícia e, quando houver perguntas geradas, slides intercalados de **Pergunta** (`A`–`D` sem resposta) e **Resposta** (alternativa correta destacada, trecho justificativo, fonte original e aviso de conteúdo gerado por IA).

As gerações (notícias e quiz) entram em uma fila e o Ollama atende uma por vez. Quem chega com o Ollama ocupado espera a vez, e cancelar a tela tira o pedido da fila. Com mais de 3 pedidos esperando, o backend responde 429. O limite geral de 30 requisições por minuto em `/api` também responde 429, sempre em JSON com o campo `error`. `GET /api/image-proxy` tem limite próprio de 60 por minuto (o PDF pede uma imagem por notícia) e não conta no limite geral. Falhas do Ollama no quiz têm mensagens próprias: 504 quando demora demais, 502 quando o modelo não existe ou o Ollama está fora do ar.

O fluxo unificado usa `GET /api/news` com `quizCount` (inteiro de `0` a `10`, padrão `0`, ajustado ao limite de 1 a 3 e ao número de notícias entregues). Quando `quizCount > 0` e há ao menos uma notícia resumida, o backend emite `stage` (`{ "stage": "quiz" }`), gera o quiz dentro do mesmo slot da fila e com o mesmo `AbortSignal` da requisição, grava o resultado no cache compartilhado e emite `quiz` (`{ "questions": [...] }`) antes de `done`; se a geração do quiz falhar, emite `quiz-error` (`{ "message": "..." }`) preservando as notícias já entregues.

Para geração sob demanda (fallback quando `quizCount` é `0` ou houve `quiz-error`) e para **Novo quiz**, o cliente usa `POST /api/quiz`, que recebe os ids das notícias e, opcionalmente, `questionCount`. A quantidade vai de 1 a 3 e nunca passa do número de notícias (1 notícia, 1 pergunta). Sem `questionCount`, o padrão é o máximo. Cada notícia rende uma única pergunta; quando há mais notícias que perguntas, o servidor sorteia quais entram e manda só elas ao modelo, o que também reduz o contexto. Uma nova tentativa após falha sorteia de novo. Valores fora do limite recebem 400. O resultado em cache vale por conjunto de notícias e quantidade de perguntas, e a chave também leva o hash do prompt, então mudar o prompt descarta quizzes antigos. O backend busca o texto do que ele mesmo entregou, em memória, por 30 minutos. Se o servidor reiniciar ou esse prazo passar, a API responde 410 e a tela oferece **Buscar notícias de novo**. Cada pergunta traz a notícia de origem e um trecho do resumo, que o backend confere. O trecho exibido é sempre o texto original do resumo (com acentos e pontuação), recortado a partir do que o modelo indicou, e não o texto do modelo. A alternativa correta precisa aparecer no trecho: respostas curtas, como "50%" ou "5 anos", só passam se estiverem inteiras nele, o que na prática descarta perguntas de sim ou não. Cada notícia rende no máximo uma pergunta. Perguntas que não passam na conferência são descartadas, e o quiz só é entregue com pelo menos metade das perguntas pedidas (3 pedidas aceitam 2; 2 pedidas exigem 2) válidas. A geração usa `temperature: 0`; se um quiz falhar por qualidade, repetir o mesmo pedido em até 10 minutos usa uma temperatura maior e uma semente nova, para não repetir o resultado. O pedido ao Ollama define `num_ctx` conforme o tamanho dos resumos, de 4096 (o comum) até 8192 (resumos longos); se o Ollama avisar que cortou a resposta (`done_reason: "length"`), o backend registra um aviso no log.

Na tela de resultado, **Refazer** repete as mesmas perguntas; **Novo quiz** pede perguntas diferentes. Para isso o cliente envia `fresh: true` em `POST /api/quiz`: o servidor ignora o cache, usa temperatura maior com semente nova, manda ao modelo os enunciados do quiz anterior (`alreadyAsked`), descarta perguntas com o mesmo enunciado ou o mesmo trecho e, no sorteio, prefere notícias que ainda não renderam pergunta. O quiz novo substitui o do cache. Só o último quiz de cada conjunto de notícias e quantidade é lembrado, então um novo quiz evita apenas a rodada anterior. Com poucas notícias ou resumos curtos pode não haver fato novo: nesse caso a API responde o erro de qualidade e o quiz anterior continua em cache. O quiz novo não grava a marca de falha, e quem tenta de novo repete o mesmo modo.

Quando o quiz precisa ser gerado, `POST /api/quiz` responde em SSE com os eventos `queue` (`ahead`: gerações na frente), `questions` (o quiz) e `error` (`status` e `message`, como 429 de fila cheia, 502 ou 504). Resposta em cache, 400 e 410 continuam em JSON. Pedidos idênticos ao mesmo tempo (duplo clique, duas abas) compartilham a mesma geração; ela só é cancelada quando o último interessado sai.

Durante o quiz, as teclas 1 a 4 escolhem a alternativa e Enter avança. Depois de responder, cada alternativa mostra ícone e texto ("Correta", "Sua resposta, incorreta"), além da cor.

O primeiro processamento pode demorar mais enquanto o Ollama carrega o modelo na memória.

## Integração com a GNews

**Base da API:**

```text
https://gnews.io/api/v4
```

**Documentação:** https://docs.gnews.io/

| Modalidade | Endpoint | Critério |
|---|---|---|
| Últimas de tecnologia | `/search` | Busca temática com `sortby=publishedAt`. |
| Destaques de tecnologia | `/top-headlines` | Categoria `technology`. |

A busca temática utiliza palavras relacionadas a tecnologia, inteligência artificial, software e hardware.

Essas modalidades empregam critérios diferentes. **Destaques não representam um ranking de “melhores notícias”.**

### Autenticação e limites

A GNews exige cadastro e chave de API. Cotas, atraso das notícias, quantidade de resultados e disponibilidade de conteúdo dependem do plano contratado.

- Uma chamada pode retornar várias notícias.
- O processamento pelo Ollama não consome requisições da GNews.
- Navegar entre os slides não gera novas consultas.
- Respostas obtidas do cache não geram uma nova consulta externa.

Confira os limites vigentes no painel e na documentação da GNews.

> Esta versão não implementa um contador persistente nem sincronização do consumo com o dashboard da GNews.

## Integração com o Ollama

O backend envia ao `llama3.1` somente o material disponibilizado pela GNews:

- Título.
- Descrição.
- Conteúdo, quando presente.

A resposta solicitada ao modelo contém:

- Título em português.
- Subtítulo.
- Até quatro palavras-chave.
- Primeiro parágrafo: contexto inicial.
- Segundo parágrafo: complemento.
- Terceiro parágrafo: ponto principal.

A data e a fonte são preenchidas pelo backend a partir dos dados da API, e não pelo modelo.

### Limitações dos resumos

A descrição e o conteúdo podem estar incompletos ou truncados. O sistema não baixa automaticamente a matéria original.

Quando não houver informação suficiente, o subtítulo ou os parágrafos podem permanecer vazios. O modelo é instruído a não inventar fatos nem repetir informações para preencher o formato.

A saída estruturada é validada, mas essa validação **não garante precisão factual**. Confira sempre a publicação original.

O Ollama deve estar atualizado e oferecer suporte a saídas estruturadas com JSON Schema.

## Cache e controle de tráfego

A aplicação utiliza:

| Recurso | Configuração |
|---|---|
| Notícias por seleção | Até 10 |
| Cache das consultas à GNews e das listas completas | 5 minutos, em memória |
| Cache dos resumos | 30 minutos, em disco (`data/summaries.json`) |
| Processamento | Uma geração em andamento por vez |
| Limite local de requisições | 30 por minuto |
| Proteções adicionais | Timeouts e validação de respostas |

A lista em memória desaparece ao reiniciar o backend. Os resumos em disco permanecem até expirar. A chave de cada resumo inclui o modelo, o hash do prompt e o hash do texto recebido: mudar as instruções do modelo faz o resumo ser gerado de novo.

A lista completa só é reaproveitada quando todos os resumos da seleção foram gerados. Voltar durante a geração fecha a conexão. O backend aborta a chamada em andamento ao Ollama e só então aceita a próxima.

O limite local de requisições não substitui nem representa a cota da GNews.

## Segurança e privacidade

### Credenciais

- A chave da GNews permanece no backend.
- O `.env` deve estar no `.gitignore`.
- URLs autenticadas, credenciais e corpos de erro externos não devem aparecer nos logs.
- Se uma chave for exposta, revogue-a e gere outra.

### Validação e XSS

Todos os dados externos, incluindo respostas do modelo, são considerados não confiáveis.

A aplicação:

- Valida os dados recebidos com Zod.
- Converte HTML das notícias em texto simples.
- Renderiza conteúdo textual pelo React.
- Não utiliza `dangerouslySetInnerHTML`.
- Aceita somente URLs HTTP e HTTPS sem credenciais embutidas.
- Abre links externos com `noopener noreferrer`.

### Conteúdo enviado ao modelo

As notícias podem conter instruções maliciosas, conhecidas como *prompt injection*.

O modelo é instruído a tratar esse material como dados e não recebe ferramentas, acesso a arquivos ou permissão para executar ações. Essas restrições reduzem o impacto de uma resposta indevida, mas não garantem que o modelo sempre seguirá as instruções.

### Imagens externas

No carrossel, as imagens são carregadas diretamente pelo navegador, quando disponíveis.

- Imagens ausentes ou com falha são substituídas pelo placeholder.
- A exportação em PDF pede cada imagem a `GET /api/image-proxy`. O backend só busca URLs HTTP ou HTTPS públicas, recusa endereços locais e devolve JPEG.
- Se alguma imagem não puder entrar no PDF, a exportação continua e o aviso informa quantas ficaram de fora. Quando a causa é o limite de requisições do proxy (429), o aviso diz que as imagens ficaram de fora por excesso de requisições e pede para aguardar um minuto e exportar de novo.
- A política `no-referrer` evita enviar o referenciador no carrossel.
- O servidor da imagem pode receber o IP do usuário no carrossel, ou o IP desta máquina quando o PDF é gerado.

### Serviços locais

Backend e Ollama devem permanecer restritos ao endereço de loopback, sem exposição à internet.

O processamento local do modelo não significa operação completamente offline: notícias e imagens continuam dependendo de serviços externos.

## Certificados em redes corporativas

Em ambientes com inspeção HTTPS, o Node.js pode apresentar:

```text
SELF_SIGNED_CERT_IN_CHAIN
```

Quando suportado pela versão instalada, utilize os certificados confiáveis do sistema:

```bash
NODE_USE_SYSTEM_CA=1 npm run dev
```

Essa configuração também pode estar incorporada ao script do backend.

Para testar o suporte:

```bash
node --help | grep use-system-ca
```

Se necessário, solicite ao TI a CA corporativa aprovada e configure `NODE_EXTRA_CA_CERTS` antes de iniciar o processo Node.

**Não desabilite a validação TLS com `NODE_TLS_REJECT_UNAUTHORIZED=0`.**

## Solução de problemas

### A GNews recusou a autenticação

Confira `GNEWS_API_KEY` no `.env` e reinicie o backend após alterar o arquivo.

### A GNews negou acesso ou atingiu o limite

Verifique a validade da chave, a cota e as permissões do plano no dashboard da GNews. Evite reiniciar o backend desnecessariamente, pois isso limpa o cache.

### O resumo não foi gerado

A tela inicial consulta `GET /api/health`. O backend pergunta a `/api/tags` do Ollama se o serviço está no ar e se o modelo configurado está baixado.

Verifique:

```bash
ollama list
```

Confirme que o serviço está ativo e que `llama3.1` está instalado. A geração também pode falhar por timeout ou falta de recursos na máquina.

### A notícia não possui três parágrafos

O conteúdo fornecido pela API pode ser insuficiente. A aplicação permite campos vazios para evitar preenchimento sem fundamento.

### A imagem não aparece

A URL pode estar indisponível ou o servidor de origem pode bloquear o carregamento. No carrossel, a aplicação mantém o placeholder. No PDF, a exportação segue e informa quantas imagens ficaram de fora.

## Estrutura principal

```text
.
├── docs/
│   └── gnews-api.md
├── server/
│   ├── index.ts            # Express, rotas e trava de geração
│   ├── config.ts           # Variáveis de ambiente
│   ├── schemas.ts          # Schemas Zod
│   ├── summary-cache.ts    # Cache de resumos em disco
│   ├── lib/
│   │   ├── errors.ts
│   │   ├── http.ts
│   │   ├── memory-cache.ts
│   │   ├── security.ts
│   │   └── sse.ts
│   └── services/
│       ├── gnews.ts
│       ├── image-proxy.ts
│       └── ollama.ts
├── shared/
│   └── types.ts            # Tipos usados pelo backend e pelo frontend
├── src/
│   ├── App.tsx
│   ├── main.tsx
│   ├── parseSse.ts
│   ├── styles.css
│   └── components/
│       ├── ExportNewsButton.tsx
│       ├── NewsCarousel.tsx
│       └── QueryForm.tsx
├── .env.example
├── .gitignore
├── package.json
├── vite.config.ts
└── vitest.config.ts
```

Os testes ficam ao lado do código, em `server/**/*.test.ts`.

## Termos e direitos de uso

A contratação ou gratuidade da API não elimina os direitos dos veículos, autores e responsáveis pelas imagens.

Antes de distribuir ou utilizar o projeto comercialmente, verifique:

- Os termos vigentes e as permissões do plano da GNews.
- Os direitos de exibição e reprodução dos conteúdos.
- As condições aplicáveis ao processamento por IA.
- A licença e os termos do modelo Llama 3.1.
- As licenças das dependências utilizadas.

Os resumos gerados por IA são auxiliares e não substituem a leitura da fonte original.