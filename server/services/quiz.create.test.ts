import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { News } from "../../shared/types.ts";
import { quizMinAccepted } from "../../shared/quiz.ts";
import { ServiceError } from "../lib/http.ts";
import {
  createQuiz,
  newQuizVariation,
  QuizQualityError,
  quizTokenBudget,
} from "./quiz.ts";

vi.mock("../config.ts", () => ({
  MODEL: "modelo-de-teste",
  OLLAMA_URL: "http://ollama.mock",
}));

function makeNews(id: string, title: string, paragraph: string): News {
  return {
    id,
    title,
    subtitle: "Resumo curto da notícia",
    keywords: ["tecnologia"],
    paragraphs: [paragraph, null, null],
    date: "2026-11-30T21:37:00.000Z",
    sourceUrl: `https://example.com/${id.slice(0, 4)}`,
    sourceName: "Fonte",
    imageUrl: null,
    hasSourceText: true,
  };
}

const news = [
  makeNews(
    "a".repeat(64),
    "Governo lança programa de segurança digital",
    "O governo anunciou um programa de segurança digital para empresas.",
  ),
  makeNews(
    "b".repeat(64),
    "Fabricante apresenta novo processador",
    "A fabricante apresentou um processador com foco em eficiência energética.",
  ),
  makeNews(
    "c".repeat(64),
    "Prefeitura abre biblioteca digital",
    "A prefeitura inaugurou uma biblioteca digital no centro da cidade.",
  ),
];

const CASES = [
  {
    evidence: "O governo anunciou um programa de segurança digital para empresas",
    correct: "Um programa de segurança digital",
  },
  {
    evidence:
      "A fabricante apresentou um processador com foco em eficiência energética",
    correct: "Um processador eficiente",
  },
  {
    evidence: "A prefeitura inaugurou uma biblioteca digital no centro da cidade",
    correct: "Uma biblioteca digital",
  },
];

// Pergunta válida sobre a notícia `newsNumber` (1 a 3); `sourceIndex` é a
// posição dessa notícia na lista enviada ao modelo.
function valid(newsNumber: number, sourceIndex = newsNumber) {
  const chosen = CASES[newsNumber - 1] ?? CASES[0];

  return {
    prompt: `Pergunta sobre a notícia ${newsNumber}?`,
    options: [
      chosen?.correct ?? "",
      "Uma moeda nova",
      "Um satélite novo",
      "Uma rodovia nova",
    ],
    correctIndex: 0,
    sourceIndex,
    evidence: chosen?.evidence ?? "",
  };
}

type Sent = {
  url: string;
  body: {
    model: string;
    format: { properties: { questions: { minItems: number; maxItems: number } } };
    options: {
      temperature: number;
      seed?: number;
      num_predict: number;
      num_ctx: number;
    };
    messages: { role: string; content: string }[];
  };
  signal: AbortSignal | null | undefined;
};

type UserContent = {
  questionCount: number;
  alreadyAsked: string[];
  items: { number: number; title: string }[];
};

let sent: Sent[] = [];
let responders: Array<(signal?: AbortSignal | null) => Response | Promise<Response>> =
  [];

function reply(questions: unknown[], doneReason?: string) {
  return () =>
    Response.json({
      message: { content: JSON.stringify({ questions }) },
      ...(doneReason ? { done_reason: doneReason } : {}),
    });
}

function userContent(request: Sent | undefined): UserContent {
  return JSON.parse(request?.body.messages[1]?.content ?? "{}") as UserContent;
}

beforeEach(() => {
  sent = [];
  responders = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({
        url,
        body: JSON.parse(String(init?.body)),
        signal: init?.signal,
      });

      const responder = responders.shift();

      if (!responder) throw new Error("Sem resposta simulada.");

      return responder(init?.signal);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function signal() {
  return new AbortController().signal;
}

describe("createQuiz", () => {
  it("devolve uma pergunta por notícia, com fonte e trecho original", async () => {
    responders.push(reply([valid(1), valid(2), valid(3)]));

    const quiz = await createQuiz(news, 3, signal());

    expect(quiz).toHaveLength(3);
    expect(sent).toHaveLength(1);
    expect(quiz.map((question) => question.sourceId)).toEqual(
      news.map((item) => item.id),
    );
    expect(quiz[0]?.evidence).toBe(
      "O governo anunciou um programa de segurança digital para empresas",
    );

    for (const question of quiz) {
      expect(new Set(question.options).size).toBe(4);
    }
  });

  it("devolve o trecho original mesmo quando o modelo o reescreve", async () => {
    responders.push(
      reply([
        {
          ...valid(1),
          evidence: "o GOVERNO anunciou um programa de seguranca digital para empresas.",
        },
        valid(2),
        valid(3),
      ]),
    );

    const quiz = await createQuiz(news, 3, signal());

    expect(quiz[0]?.evidence).toBe(
      "O governo anunciou um programa de segurança digital para empresas",
    );
  });

  it("mantém a alternativa correta depois de embaralhar", async () => {
    responders.push(reply([valid(1), valid(2), valid(3)]));

    const quiz = await createQuiz(news, 3, signal());

    expect(quiz[0]?.options[quiz[0].correctIndex]).toBe(
      "Um programa de segurança digital",
    );
    expect(quiz[2]?.options[quiz[2].correctIndex]).toBe(
      "Uma biblioteca digital",
    );
  });

  it("envia ao Ollama modelo, formato, orçamento e contexto", async () => {
    responders.push(reply([valid(1), valid(2), valid(3)]));

    await createQuiz(news, 3, signal());

    const [request] = sent;

    expect(request?.url).toBe("http://ollama.mock/api/chat");
    expect(request?.body.model).toBe("modelo-de-teste");
    expect(request?.body.options.temperature).toBe(0);
    expect(request?.body.options.num_predict).toBe(quizTokenBudget(3));
    expect(request?.body.options.num_ctx).toBe(4096);
    expect(request?.body.format.properties.questions).toMatchObject({
      minItems: 3,
      maxItems: 3,
    });
    expect(request?.body.messages[0]?.content).toContain(
      "Gere exatamente 3 perguntas",
    );

    const user = userContent(request);

    expect(user.questionCount).toBe(3);
    expect(user.alreadyAsked).toEqual([]);
    expect(user.items.map((item) => item.number)).toEqual([1, 2, 3]);
  });

  it("sorteia só as notícias que viram pergunta", async () => {
    // Com o sorteio mais baixo possível, ficam as duas primeiras.
    vi.spyOn(Math, "random").mockReturnValue(0);
    responders.push(reply([valid(1), valid(2)]));

    const quiz = await createQuiz(news, 2, signal());
    const user = userContent(sent[0]);

    expect(user.items).toHaveLength(2);
    expect(sent[0]?.body.format.properties.questions).toMatchObject({
      minItems: 2,
      maxItems: 2,
    });
    expect(quiz).toHaveLength(2);
  });

  it("faz uma pergunta para uma notícia só", async () => {
    responders.push(reply([valid(1)]));

    const quiz = await createQuiz([news[0] as News], 1, signal());

    expect(quiz).toHaveLength(1);
    expect(userContent(sent[0]).items).toHaveLength(1);
  });

  it("descarta inválidas e repetidas e pede só as notícias que faltam", async () => {
    const first = valid(1);

    responders.push(
      reply([
        first,
        // Trecho que não está em nenhuma notícia.
        { ...valid(2), evidence: "Texto que não aparece em lugar nenhum da notícia" },
        // Mesmo enunciado da primeira.
        { ...valid(3), prompt: first.prompt },
        // Notícia que não existe.
        { ...valid(3), sourceIndex: 5 },
      ]),
      // Na nova tentativa a lista tem só as notícias 2 e 3.
      reply([valid(2, 1), valid(3, 2)]),
    );

    const quiz = await createQuiz(news, 3, signal());

    expect(quiz).toHaveLength(3);
    expect(sent).toHaveLength(2);

    const retry = userContent(sent[1]);

    expect(retry.questionCount).toBe(2);
    expect(retry.alreadyAsked).toEqual([first.prompt]);
    expect(retry.items.map((item) => item.title)).toEqual([
      news[1]?.title,
      news[2]?.title,
    ]);
  });

  it("aceita só uma pergunta por notícia", async () => {
    responders.push(
      reply([
        valid(1),
        // Outra pergunta sobre a mesma notícia.
        { ...valid(1), prompt: "Outra pergunta sobre a notícia 1?" },
        valid(2),
        valid(3),
      ]),
    );

    const quiz = await createQuiz(news, 3, signal());

    expect(quiz).toHaveLength(3);
    expect(new Set(quiz.map((question) => question.sourceId)).size).toBe(3);
    expect(sent).toHaveLength(1);
  });

  it("entrega o quiz curto se passar do mínimo aceito", async () => {
    responders.push(reply([valid(1), valid(2)]), reply([]));

    const quiz = await createQuiz(news, 3, signal());

    expect(quiz).toHaveLength(quizMinAccepted(3));
    expect(sent).toHaveLength(2);
  });

  it("recusa o quiz abaixo do mínimo aceito", async () => {
    responders.push(reply([valid(1)]), reply([]));

    await expect(createQuiz(news, 3, signal())).rejects.toBeInstanceOf(
      QuizQualityError,
    );
  });

  it("exige as duas perguntas quando pede duas", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    responders.push(reply([valid(1)]), reply([]));

    await expect(createQuiz(news, 2, signal())).rejects.toBeInstanceOf(
      QuizQualityError,
    );
  });

  it("trata resposta ilegível como zero perguntas", async () => {
    const garbage = () =>
      Response.json({ message: { content: "isto não é JSON" } });

    responders.push(garbage, garbage);

    await expect(createQuiz(news, 3, signal())).rejects.toBeInstanceOf(
      QuizQualityError,
    );
    expect(sent).toHaveLength(2);
  });

  it("avisa no log quando o Ollama corta a resposta", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    responders.push(reply([valid(1), valid(2), valid(3)], "length"));

    await createQuiz(news, 3, signal());

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cortou"));
  });

  it("propaga erro HTTP do Ollama sem virar erro de qualidade", async () => {
    responders.push(() => new Response("falha", { status: 500 }));

    const error = await createQuiz(news, 3, signal()).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceError).status).toBe(500);
    expect(sent).toHaveLength(1);
  });

  it("usa temperatura e semente da variação em todas as passadas", async () => {
    responders.push(reply([valid(1)]), reply([valid(2, 1), valid(3, 2)]));

    const variation = { temperature: 0.6, seed: 1234 };

    await createQuiz(news, 3, signal(), variation);

    expect(sent).toHaveLength(2);

    for (const request of sent) {
      expect(request.body.options.temperature).toBe(0.6);
      expect(request.body.options.seed).toBe(1234);
    }
  });

  it("com quiz anterior, pede outras perguntas e prefere outras notícias", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);

    const earlier = [
      {
        prompt: "Pergunta antiga sobre a notícia 1?",
        options: ["A", "B", "C", "D"] as [string, string, string, string],
        correctIndex: 0 as const,
        sourceId: news[0]?.id ?? "",
        evidence: CASES[0]?.evidence ?? "",
      },
    ];

    responders.push(reply([valid(2, 1), valid(3, 2)]));

    const quiz = await createQuiz(news, 2, signal(), undefined, earlier);
    const user = userContent(sent[0]);

    // A notícia 1 já foi usada, então o sorteio fica com as outras duas.
    expect(user.items.map((item) => item.title)).toEqual([
      news[1]?.title,
      news[2]?.title,
    ]);
    expect(user.alreadyAsked).toEqual(["Pergunta antiga sobre a notícia 1?"]);
    expect(quiz).toHaveLength(2);
  });

  it("descarta pergunta repetida do quiz anterior", async () => {
    const earlier = [
      {
        prompt: valid(1).prompt,
        options: ["A", "B", "C", "D"] as [string, string, string, string],
        correctIndex: 0 as const,
        sourceId: news[0]?.id ?? "",
        evidence: CASES[0]?.evidence ?? "",
      },
    ];

    responders.push(reply([valid(1), valid(2), valid(3)]), reply([]));

    const quiz = await createQuiz(news, 3, signal(), undefined, earlier);

    // A pergunta 1 é a antiga: sobram 2, o mínimo aceito para 3.
    expect(quiz).toHaveLength(2);
    expect(quiz.some((question) => question.sourceId === news[0]?.id)).toBe(
      false,
    );
    // A segunda passada também recebe o enunciado antigo.
    expect(userContent(sent[1]).alreadyAsked).toContain(valid(1).prompt);
  });

  it("sem variação não envia semente e usa temperatura 0", async () => {
    responders.push(reply([valid(1), valid(2), valid(3)]));

    await createQuiz(news, 3, signal());

    expect(sent[0]?.body.options.temperature).toBe(0);
    expect(sent[0]?.body.options).not.toHaveProperty("seed");
  });

  it("gera variações com temperatura maior que zero e sementes diferentes", () => {
    const seeds = new Set(
      Array.from({ length: 5 }, () => newQuizVariation().seed),
    );

    expect(newQuizVariation().temperature).toBeGreaterThan(0);
    expect(seeds.size).toBeGreaterThan(1);
  });

  it("cancela a chamada ao Ollama quando o sinal aborta", async () => {
    responders.push(
      (requestSignal) =>
        new Promise<Response>((_, reject) => {
          requestSignal?.addEventListener(
            "abort",
            () => reject(requestSignal.reason),
            { once: true },
          );
        }),
    );

    const controller = new AbortController();
    const pending = createQuiz(news, 3, controller.signal);

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.signal?.aborted).toBe(false);

    controller.abort();

    await expect(pending).rejects.toBeDefined();
    expect(sent[0]?.signal?.aborted).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
