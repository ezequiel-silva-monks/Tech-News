import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "./app.ts";
import { generationQueue } from "./lib/generation-queue.ts";

vi.mock("./config.ts", () => ({
  PORT: 0,
  ORIGIN: "http://127.0.0.1:5173",
  MODEL: "modelo-news-teste",
  OLLAMA_URL: "http://ollama.news.mock",
  GNEWS_URL: "https://gnews.news.mock",
  LANGUAGE: "pt",
  GNEWS_KEY: "teste",
}));

vi.mock("./summary-cache.ts", () => ({
  SUMMARY_TTL_MS: 60_000,
  buildSummaryKey: (...parts: unknown[]) => JSON.stringify(parts),
  getSummary: async () => undefined,
  setSummary: async () => {},
  deleteSummary: async () => {},
}));

vi.mock("express-rate-limit", () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const nativeFetch = globalThis.fetch.bind(globalThis);
const EVIDENCE = "O governo anunciou um programa de segurança digital para empresas";

let server: Server;
let base = "";
let ollamaCalls = 0;
let gnewsCalls = 0;
let quizResponder:
  | ((signal?: AbortSignal | null) => Response | Promise<Response>)
  | null = null;
let articleSeed = 1;

function gnewsReply(count: number) {
  const articles = Array.from({ length: count }, (_, index) => {
    const id = articleSeed + index;

    return {
      title: `Notícia ${id}`,
      description: EVIDENCE,
      content: `${EVIDENCE}. O programa oferece treinamento gratuito.`,
      url: `https://example.com/news-stream-${id}`,
      image: null,
      publishedAt: "2026-12-08T12:00:00Z",
      source: { name: "Fonte Teste", url: "https://example.com" },
    };
  });

  articleSeed += count;

  return Response.json({ articles });
}

function summaryReply(index: number) {
  return Response.json({
    message: {
      content: JSON.stringify({
        title: `Resumo ${index}`,
        subtitle: "Subtítulo teste",
        keywords: ["segurança"],
        paragraphs: [
          EVIDENCE,
          "O programa oferece treinamento gratuito e auditorias periódicas.",
          null,
        ],
      }),
    },
  });
}

function defaultQuizReply(count: number) {
  return Response.json({
    message: {
      content: JSON.stringify({
        questions: Array.from({ length: count }, (_, index) => ({
          prompt: `O que foi anunciado na notícia ${index + 1}?`,
          options: [
            "Um programa de segurança digital",
            "Uma moeda nova",
            "Um satélite novo",
            "Uma rodovia nova",
          ],
          correctIndex: 0,
          sourceIndex: index + 1,
          evidence: EVIDENCE,
        })),
      }),
    },
  });
}

type SseEvent = { event: string; data: Record<string, unknown> };

async function getNewsSse(
  query: string,
  signal?: AbortSignal,
): Promise<{ status: number; events: SseEvent[] }> {
  const response = await nativeFetch(`${base}/api/news?${query}`, { signal });
  const text = await response.text();
  const events: SseEvent[] = [];

  for (const block of text.split("\n\n")) {
    const lines = block.split("\n");
    const event = lines
      .find((line) => line.startsWith("event:"))
      ?.slice(6)
      .trim();
    const data = lines
      .find((line) => line.startsWith("data:"))
      ?.slice(5)
      .trim();

    if (event && data) {
      events.push({ event, data: JSON.parse(data) as Record<string, unknown> });
    }
  }

  return { status: response.status, events };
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
  gnewsCalls = 0;
  quizResponder = null;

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

      if (url.startsWith("https://gnews.news.mock")) {
        gnewsCalls += 1;
        return gnewsReply(5);
      }

      if (url.startsWith("http://ollama.news.mock")) {
        ollamaCalls += 1;
        const body = JSON.parse(String(init?.body)) as {
          format?: { properties?: { questions?: unknown } };
        };
        const isQuiz = Boolean(body.format?.properties?.questions);

        if (isQuiz) {
          if (quizResponder) return quizResponder(init?.signal);

          return defaultQuizReply(1);
        }

        return summaryReply(ollamaCalls);
      }

      throw new Error(`URL inesperada: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /api/news com quiz unificado", () => {
  it("não gera quiz quando quizCount é 0", async () => {
    const result = await getNewsSse("category=latest&count=1&quizCount=0");

    expect(result.status).toBe(200);
    expect(result.events.map((e) => e.event)).toEqual(["meta", "item", "done"]);
    expect(ollamaCalls).toBe(1);
    expect(gnewsCalls).toBe(1);
  });

  it("gera notícias e quiz no mesmo stream e reutiliza o cache", async () => {
    quizResponder = () => defaultQuizReply(2);

    const first = await getNewsSse("category=headlines&count=2&quizCount=2");

    expect(first.status).toBe(200);
    expect(first.events.map((e) => e.event)).toEqual([
      "meta",
      "item",
      "item",
      "stage",
      "quiz",
      "done",
    ]);
    expect(first.events[3]?.data).toEqual({ stage: "quiz" });
    expect(
      (first.events[4]?.data.questions as unknown[] | undefined)?.length,
    ).toBe(2);
    expect(ollamaCalls).toBe(3);

    // Segunda chamada idêntica vem direto do cache (sem chamar Ollama).
    const second = await getNewsSse("category=headlines&count=2&quizCount=2");

    expect(second.events.map((e) => e.event)).toEqual([
      "meta",
      "item",
      "item",
      "quiz",
      "done",
    ]);
    expect(ollamaCalls).toBe(3);
  });

  it("emite quiz-error sem invalidar as notícias quando o quiz falha", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    quizResponder = () =>
      Response.json({ message: { content: JSON.stringify({ questions: [] }) } });

    const result = await getNewsSse("category=latest&count=2&quizCount=2");

    expect(result.status).toBe(200);
    expect(result.events.map((e) => e.event)).toEqual([
      "meta",
      "item",
      "item",
      "stage",
      "quiz-error",
      "done",
    ]);
    expect(typeof result.events[4]?.data.message).toBe("string");
    expect(result.events[5]?.data).toEqual({ delivered: 2, failed: 0 });
  });

  it("aborta o Ollama e libera a fila quando o cliente cancela na etapa do quiz", async () => {
    let quizSignal: AbortSignal | null | undefined;
    let quizStartedResolve: () => void = () => {};
    const quizStarted = new Promise<void>((resolve) => {
      quizStartedResolve = resolve;
    });

    quizResponder = (signal) => {
      quizSignal = signal;
      quizStartedResolve();

      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () =>
          reject(new DOMException("Abortado", "AbortError")),
        );
      });
    };

    const controller = new AbortController();
    const request = nativeFetch(
      `${base}/api/news?category=latest&count=3&quizCount=2`,
      { signal: controller.signal },
    ).catch(() => null);

    await quizStarted;
    controller.abort();
    await request;

    await vi.waitFor(() => {
      expect(quizSignal?.aborted).toBe(true);
      expect(generationQueue.busy).toBe(false);
    });
  });
});
