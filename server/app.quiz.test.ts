import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { News } from "../shared/types.ts";
import { app } from "./app.ts";
import { generationQueue } from "./lib/generation-queue.ts";
import { activeQuizJobs } from "./lib/quiz-jobs.ts";
import { rememberNews } from "./lib/news-store.ts";

vi.mock("./config.ts", () => ({
  PORT: 0,
  ORIGIN: "http://127.0.0.1:5173",
  MODEL: "modelo-de-teste",
  OLLAMA_URL: "http://ollama.mock",
  GNEWS_URL: "https://gnews.mock",
  LANGUAGE: "pt",
  GNEWS_KEY: "teste",
}));

// O limite por IP é testado em app.ratelimit.test.ts; aqui são muitos pedidos.
vi.mock("express-rate-limit", () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const nativeFetch = globalThis.fetch.bind(globalThis);
const EVIDENCE = "O governo anunciou um programa de segurança digital para empresas";

let server: Server;
let base = "";
let ollamaCalls = 0;
let ollamaOptions: { temperature: number; seed?: number }[] = [];
let ollamaUsers: { alreadyAsked: string[] }[] = [];
let responders: Array<(signal?: AbortSignal | null) => Response | Promise<Response>> =
  [];
let nextId = 1;

function freshId(): string {
  const id = nextId.toString(16).padStart(64, "0");

  nextId += 1;

  return id;
}

// Cada teste usa ids novos para não herdar o cache de quiz em memória.
function storeNews(count: number): string[] {
  return Array.from({ length: count }, () => {
    const id = freshId();
    const item: News = {
      id,
      title: "Governo lança programa de segurança digital",
      subtitle: "Iniciativa inclui treinamento gratuito",
      keywords: ["segurança"],
      paragraphs: [
        "O governo anunciou um programa de segurança digital para empresas.",
        "O programa oferece treinamento gratuito e auditorias periódicas.",
        null,
      ],
      date: "2026-11-30T21:37:00.000Z",
      sourceUrl: `https://example.com/${id.slice(-4)}`,
      sourceName: "Fonte",
      imageUrl: null,
      hasSourceText: true,
    };

    rememberNews(item);

    return id;
  });
}

// Duas versões de pergunta por notícia, sobre trechos diferentes.
const VARIANTS = [
  {
    evidence: EVIDENCE,
    correct: "Um programa de segurança digital",
  },
  {
    evidence: "O programa oferece treinamento gratuito e auditorias periódicas",
    correct: "Treinamento gratuito e auditorias",
  },
];

// Uma pergunta sobre a notícia `number`; `variant` troca o trecho e o enunciado.
function validQuestion(number: number, variant = 0) {
  const chosen = VARIANTS[variant] ?? VARIANTS[0];

  return {
    prompt: `Pergunta v${variant} da notícia ${number}?`,
    options: [
      chosen?.correct ?? "",
      "Uma moeda nova",
      "Um satélite novo",
      "Uma rodovia nova",
    ],
    correctIndex: 0,
    sourceIndex: number,
    evidence: chosen?.evidence ?? EVIDENCE,
  };
}

function quizReply(count: number, variant = 0) {
  return () =>
    Response.json({
      message: {
        content: JSON.stringify({
          questions: Array.from({ length: count }, (_, index) =>
            validQuestion(index + 1, variant),
          ),
        }),
      },
    });
}

function emptyReply() {
  return Response.json({
    message: { content: JSON.stringify({ questions: [] }) },
  });
}

type QuizEvent = { event: string; data: Record<string, unknown> };

type QuizResult = {
  status: number;
  contentType: string;
  // Eventos do stream; vazio quando a resposta é JSON puro.
  events: QuizEvent[];
  // Corpo JSON (410, 400, cache) ou dados do último evento do stream.
  body: Record<string, unknown>;
  // Posições "na frente" recebidas, em ordem.
  ahead: number[];
};

function parseEvents(text: string): QuizEvent[] {
  return text
    .split("\n\n")
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? "";
      const data = /^data: (.*)$/m.exec(block)?.[1] ?? "{}";

      return { event, data: JSON.parse(data) as Record<string, unknown> };
    });
}

async function readQuiz(response: Response): Promise<QuizResult> {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();

  if (contentType.includes("text/event-stream")) {
    const events = parseEvents(text);
    const last = events[events.length - 1];

    return {
      status: response.status,
      contentType,
      events,
      body: last?.data ?? {},
      ahead: events
        .filter((item) => item.event === "queue")
        .map((item) => Number(item.data.ahead)),
    };
  }

  return {
    status: response.status,
    contentType,
    events: [],
    body: JSON.parse(text) as Record<string, unknown>,
    ahead: [],
  };
}

function postQuizRaw(body: unknown, signal?: AbortSignal) {
  return nativeFetch(`${base}/api/quiz`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

async function postQuiz(body: unknown): Promise<QuizResult> {
  return readQuiz(await postQuizRaw(body));
}

function questionsOf(result: QuizResult) {
  return result.body.questions as {
    sourceId: string;
    evidence: string;
  }[];
}

beforeAll(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  ollamaCalls = 0;
  ollamaOptions = [];
  ollamaUsers = [];
  responders = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;

      if (url.startsWith("http://127.0.0.1")) return nativeFetch(input, init);

      ollamaCalls += 1;
      ollamaOptions.push(
        (JSON.parse(String(init?.body)) as { options: (typeof ollamaOptions)[number] })
          .options,
      );

      ollamaUsers.push(
        JSON.parse(
          (JSON.parse(String(init?.body)) as { messages: { content: string }[] })
            .messages[1]?.content ?? "{}",
        ) as { alreadyAsked: string[] },
      );

      const responder = responders.shift();

      if (!responder) throw new Error(`Sem resposta simulada para ${url}.`);

      return responder(init?.signal);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/quiz", () => {
  it("recusa corpo sem ids", async () => {
    const result = await postQuiz({});

    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/notícias/);
    expect(ollamaCalls).toBe(0);
  });

  it("recusa questionCount fora do limite", async () => {
    const ids = storeNews(2);

    for (const questionCount of [0, 3, 4, 2.5, "2"]) {
      const result = await postQuiz({ ids, questionCount });

      expect(result.status).toBe(400);
    }

    expect(ollamaCalls).toBe(0);
  });

  it("responde 410 quando alguma notícia expirou", async () => {
    const [known] = storeNews(1);
    const result = await postQuiz({ ids: [known, freshId()] });

    expect(result.status).toBe(410);
    expect(result.body.error).toMatch(/expiraram/);
    expect(ollamaCalls).toBe(0);
  });

  it("usa uma pergunta para uma notícia quando não vem questionCount", async () => {
    const ids = storeNews(1);

    responders.push(quizReply(1));

    const result = await postQuiz({ ids });
    const questions = questionsOf(result);

    expect(result.status).toBe(200);
    expect(result.contentType).toMatch(/text\/event-stream/);
    expect(result.events.at(-1)?.event).toBe("questions");
    expect(questions).toHaveLength(1);
    expect(questions.every((q) => q.sourceId === ids[0])).toBe(true);
    expect(questions.every((q) => q.evidence.length > 0)).toBe(true);
  });

  it("usa 3 perguntas como padrão com 3 ou mais notícias", async () => {
    const ids = storeNews(5);

    responders.push(quizReply(3));

    const result = await postQuiz({ ids });

    expect(questionsOf(result)).toHaveLength(3);
  });

  it("respeita o questionCount e usa só as notícias sorteadas", async () => {
    const ids = storeNews(5);

    responders.push(quizReply(2));

    const result = await postQuiz({ ids, questionCount: 2 });
    const sources = questionsOf(result).map((q) => q.sourceId);

    expect(questionsOf(result)).toHaveLength(2);
    expect(new Set(sources).size).toBe(2);
    expect(sources.every((id) => ids.includes(id))).toBe(true);
  });

  it("serve o mesmo quiz do cache em JSON sem chamar o Ollama de novo", async () => {
    const ids = storeNews(3);

    responders.push(quizReply(3), quizReply(2));

    const first = await postQuiz({ ids, questionCount: 3 });
    const again = await postQuiz({ ids, questionCount: 3 });

    expect(again.contentType).toMatch(/application\/json/);
    expect(again.body).toEqual({ questions: first.body.questions });
    expect(ollamaCalls).toBe(1);

    // Outra quantidade é outro quiz.
    const other = await postQuiz({ ids, questionCount: 2 });

    expect(questionsOf(other)).toHaveLength(2);
    expect(ollamaCalls).toBe(2);
  });

  it("responde 502 quando poucas perguntas passam na conferência", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const ids = storeNews(3);
    const weak = () =>
      Response.json({
        message: {
          content: JSON.stringify({
            questions: [
              validQuestion(1),
              { ...validQuestion(2), evidence: "Trecho que não existe nas notícias" },
            ],
          }),
        },
      });

    responders.push(weak, emptyReply);

    const result = await postQuiz({ ids, questionCount: 3 });

    expect(result.events.at(-1)?.event).toBe("error");
    expect(result.body).toEqual({
      status: 502,
      message: "Não foi possível montar um quiz confiável. Tente novamente.",
    });
  });

  it("repete um quiz que falhou com outra temperatura e semente", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const ids = storeNews(3);

    responders.push(emptyReply, emptyReply, quizReply(3));

    const failed = await postQuiz({ ids, questionCount: 3 });

    expect(failed.body.status).toBe(502);
    // A primeira geração, e a nova tentativa dentro dela, são determinísticas.
    expect(ollamaOptions.map((options) => options.temperature)).toEqual([0, 0]);

    const retried = await postQuiz({ ids, questionCount: 3 });

    expect(retried.events.at(-1)?.event).toBe("questions");

    const varied = ollamaOptions.slice(2);

    expect(varied).toHaveLength(1);
    expect(varied[0]?.temperature).toBeGreaterThan(0);
    expect(typeof varied[0]?.seed).toBe("number");

    // Com o quiz em cache, nada mais é gerado.
    await postQuiz({ ids, questionCount: 3 });

    expect(ollamaOptions).toHaveLength(3);
  });

  it("fala em quiz, não em notícias, quando o Ollama falha", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const ids = storeNews(1);

    responders.push(() => new Response("falha", { status: 500 }));

    const result = await postQuiz({ ids });

    expect(result.body.status).toBe(502);
    expect(result.body.message).toMatch(/montar o quiz/);
    expect(result.body.message).not.toMatch(/notícias/);
  });

  it("explica o estouro de tempo do Ollama com 504", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const ids = storeNews(1);

    responders.push(() =>
      Promise.reject(new DOMException("tempo esgotado", "TimeoutError")),
    );

    const result = await postQuiz({ ids });

    expect(result.body.status).toBe(504);
    expect(result.body.message).toMatch(/demorou demais para montar o quiz/);
  });

  it("responde 429 como evento quando a fila já tem 3 esperando", async () => {
    const ids = storeNews(1);
    const holder = await generationQueue.acquire(new AbortController().signal);
    const controllers = [0, 1, 2].map(() => new AbortController());
    const waiting = controllers.map((controller) =>
      generationQueue.acquire(controller.signal),
    );

    expect(holder.status).toBe("acquired");
    expect(generationQueue.waiting).toBe(3);

    const result = await postQuiz({ ids });

    expect(result.body.status).toBe(429);
    expect(result.body.message).toMatch(/fila/);
    expect(ollamaCalls).toBe(0);

    for (const controller of controllers) controller.abort();

    await Promise.all(waiting);

    if (holder.status === "acquired") holder.release();

    expect(generationQueue.busy).toBe(false);
    expect(generationQueue.waiting).toBe(0);
  });

  it("avisa a posição na fila e responde quando o Ollama fica livre", async () => {
    const ids = storeNews(1);
    const holder = await generationQueue.acquire(new AbortController().signal);

    responders.push(quizReply(1));

    const pending = postQuiz({ ids });

    await vi.waitFor(() => expect(generationQueue.waiting).toBe(1));
    expect(ollamaCalls).toBe(0);

    if (holder.status === "acquired") holder.release();

    const result = await pending;

    expect(result.events.at(-1)?.event).toBe("questions");
    // Primeiro 1 geração na frente, depois a vez chegou.
    expect(result.ahead).toEqual([1, 0]);
    expect(ollamaCalls).toBe(1);
    expect(generationQueue.busy).toBe(false);
  });

  it("cancelar o pedido aborta o Ollama e libera a fila", async () => {
    const ids = storeNews(1);
    let ollamaSignal: AbortSignal | null | undefined;

    responders.push(
      (signal) =>
        new Promise<Response>((_, reject) => {
          ollamaSignal = signal;
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );

    const controller = new AbortController();
    const pending = postQuizRaw({ ids }, controller.signal)
      .then((response) => response.text())
      .catch(() => "cancelado");

    await vi.waitFor(() => expect(ollamaCalls).toBe(1));
    expect(generationQueue.busy).toBe(true);

    controller.abort();

    expect(await pending).toBe("cancelado");
    await vi.waitFor(() => expect(generationQueue.busy).toBe(false));
    expect(ollamaSignal?.aborted).toBe(true);
    expect(activeQuizJobs()).toBe(0);
  });

  describe("quiz novo (fresh)", () => {
    it("recusa fresh que não é booleano", async () => {
      const ids = storeNews(2);
      const result = await postQuiz({ ids, fresh: "sim" });

      expect(result.status).toBe(400);
    });

    it("ignora o cache, evita as perguntas anteriores e substitui o cache", async () => {
      const ids = storeNews(3);

      responders.push(quizReply(3, 0), quizReply(3, 1));

      const first = await postQuiz({ ids, questionCount: 3 });
      const again = await postQuiz({ ids, questionCount: 3, fresh: true });

      expect(again.contentType).toMatch(/text\/event-stream/);
      expect(again.events.at(-1)?.event).toBe("questions");
      expect(ollamaCalls).toBe(2);
      expect(again.body).not.toEqual(first.body);

      // O segundo pedido recebe os enunciados do quiz anterior e varia.
      expect(ollamaUsers[1]?.alreadyAsked).toEqual([
        "Pergunta v0 da notícia 1?",
        "Pergunta v0 da notícia 2?",
        "Pergunta v0 da notícia 3?",
      ]);
      expect(ollamaOptions[0]?.temperature).toBe(0);
      expect(ollamaOptions[1]?.temperature).toBeGreaterThan(0);
      expect(typeof ollamaOptions[1]?.seed).toBe("number");

      // Um pedido normal agora serve o quiz mais recente, sem gerar de novo.
      const cached = await postQuiz({ ids, questionCount: 3 });

      expect(cached.contentType).toMatch(/application\/json/);
      expect(cached.body).toEqual({ questions: again.body.questions });
      expect(ollamaCalls).toBe(2);
    });

    it("sem quiz anterior, gera normalmente", async () => {
      const ids = storeNews(2);

      responders.push(quizReply(2));

      const result = await postQuiz({ ids, questionCount: 2, fresh: true });

      expect(result.events.at(-1)?.event).toBe("questions");
      expect(ollamaUsers[0]?.alreadyAsked).toEqual([]);
    });

    it("falha de qualidade preserva o quiz anterior", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});

      const ids = storeNews(3);

      responders.push(quizReply(3, 0), emptyReply, emptyReply);

      const first = await postQuiz({ ids, questionCount: 3 });
      const failed = await postQuiz({ ids, questionCount: 3, fresh: true });

      expect(failed.body.status).toBe(502);

      const cached = await postQuiz({ ids, questionCount: 3 });

      expect(cached.contentType).toMatch(/application\/json/);
      expect(cached.body).toEqual({ questions: first.body.questions });
    });
  });

  describe("pedidos idênticos ao mesmo tempo", () => {
    function slowReply(release: { open: () => void }) {
      return () =>
        new Promise<Response>((resolve) => {
          release.open = () => resolve(quizReply(1)());
        });
    }

    it("geram o quiz uma única vez e os dois recebem o resultado", async () => {
      const ids = storeNews(1);
      const release = { open: () => {} };

      responders.push(slowReply(release));

      const first = postQuiz({ ids });
      const second = postQuiz({ ids });

      await vi.waitFor(() => expect(ollamaCalls).toBe(1));
      // Dá tempo de o segundo pedido chegar e entrar no mesmo job.
      await vi.waitFor(() => expect(activeQuizJobs()).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 50));

      release.open();

      const [one, two] = await Promise.all([first, second]);

      expect(ollamaCalls).toBe(1);
      expect(one.events.at(-1)?.event).toBe("questions");
      expect(two.body).toEqual(one.body);
    });

    it("não cancelam a geração quando só um deles sai", async () => {
      const ids = storeNews(1);
      const release = { open: () => {} };
      let ollamaSignal: AbortSignal | null | undefined;

      responders.push((signal) => {
        ollamaSignal = signal;

        return slowReply(release)();
      });

      const leaving = new AbortController();
      const gone = postQuizRaw({ ids }, leaving.signal)
        .then((response) => response.text())
        .catch(() => "saiu");
      const staying = postQuiz({ ids });

      await vi.waitFor(() => expect(ollamaCalls).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 50));

      leaving.abort();
      expect(await gone).toBe("saiu");
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(ollamaSignal?.aborted).toBe(false);

      release.open();

      const result = await staying;

      expect(result.events.at(-1)?.event).toBe("questions");
      expect(ollamaCalls).toBe(1);
    });

    it("cancelam a geração e liberam a fila quando os dois saem", async () => {
      const ids = storeNews(1);
      let ollamaSignal: AbortSignal | null | undefined;

      responders.push(
        (signal) =>
          new Promise<Response>((_, reject) => {
            ollamaSignal = signal;
            signal?.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          }),
      );

      const controllers = [new AbortController(), new AbortController()];
      const requests = controllers.map((controller) =>
        postQuizRaw({ ids }, controller.signal)
          .then((response) => response.text())
          .catch(() => "saiu"),
      );

      await vi.waitFor(() => expect(ollamaCalls).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 50));

      for (const controller of controllers) controller.abort();

      expect(await Promise.all(requests)).toEqual(["saiu", "saiu"]);
      await vi.waitFor(() => expect(generationQueue.busy).toBe(false));
      expect(ollamaSignal?.aborted).toBe(true);
      expect(ollamaCalls).toBe(1);
      expect(activeQuizJobs()).toBe(0);
    });
  });
});
