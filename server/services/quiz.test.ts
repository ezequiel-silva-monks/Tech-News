import { describe, expect, it, vi } from "vitest";
import type { News, QuizQuestion } from "../../shared/types.ts";
import type { QuizModelQuestion } from "../schemas.ts";
import {
  acceptQuestions,
  buildQuizCacheKey,
  normalizeText,
  normalizeWithMap,
  pickQuizNews,
  QUIZ_PROMPT,
  quizContextSize,
  quizTimeoutMs,
  quizTokenBudget,
  validateQuestion,
} from "./quiz.ts";

// config.ts exige GNEWS_API_KEY; os testes não precisam do ambiente real.
vi.mock("../config.ts", () => ({
  MODEL: "modelo-de-teste",
  OLLAMA_URL: "http://127.0.0.1:1",
}));

function makeNews(id: string, overrides: Partial<News> = {}): News {
  return {
    id,
    title: "Virginia pede conselho à inteligência artificial",
    subtitle: "Influenciadora testou o ChatGPT em uma tendência",
    keywords: ["ia"],
    paragraphs: [
      "A influenciadora Virginia Fonseca participou de uma tendência nas redes sociais.",
      "Ela usou o ChatGPT, uma ferramenta de inteligência artificial, e recebeu uma resposta que a deixou surpresa.",
      null,
    ],
    date: "2026-11-30T21:37:00.000Z",
    sourceUrl: "https://example.com/noticia",
    sourceName: "Fonte",
    imageUrl: null,
    hasSourceText: true,
    ...overrides,
  };
}

const first = makeNews("a".repeat(64));
const second = makeNews("b".repeat(64), {
  title: "Novo processador chega ao mercado",
  subtitle: null,
  paragraphs: [
    "A fabricante apresentou um processador com foco em eficiência energética.",
    null,
    null,
  ],
});

const base: QuizModelQuestion = {
  prompt: "Qual ferramenta de inteligência artificial foi usada?",
  options: ["ChatGPT", "Siri", "Alexa", "Cortana"],
  correctIndex: 0,
  sourceIndex: 1,
  evidence: "Ela usou o ChatGPT, uma ferramenta de inteligência artificial",
};

describe("normalizeText", () => {
  it("remove acentos, pontuação e espaços extras", () => {
    expect(normalizeText("  Inteligência,   ARTIFICIAL! ")).toBe(
      "inteligencia artificial",
    );
  });
});

describe("normalizeWithMap", () => {
  it("mapeia cada caractere normalizado para o original", () => {
    const input = "  Inteligência,   ARTIFICIAL! ";
    const mapped = normalizeWithMap(input);

    expect(mapped.text).toBe("inteligencia artificial");

    const from = mapped.starts[0] ?? -1;
    const to = mapped.ends[mapped.text.length - 1] ?? -1;

    expect(input.slice(from, to)).toBe("Inteligência,   ARTIFICIAL");
  });
});

describe("validateQuestion", () => {
  it("aceita trecho que existe na notícia de origem", () => {
    const question = validateQuestion(base, [first, second]);

    expect(question).not.toBeNull();
    expect(question?.sourceId).toBe(first.id);
    expect(question?.evidence).toBe(base.evidence);
  });

  it("aceita trecho com acentos e pontuação diferentes", () => {
    const question = validateQuestion(
      {
        ...base,
        evidence: "ela usou o chatgpt uma ferramenta de INTELIGENCIA artificial.",
      },
      [first],
    );

    expect(question).not.toBeNull();
  });

  it("recusa trecho inventado", () => {
    expect(
      validateQuestion(
        { ...base, evidence: "Ela usou o Gemini para escrever um poema longo" },
        [first],
      ),
    ).toBeNull();
  });

  it("recusa trecho que existe só em outra notícia", () => {
    expect(
      validateQuestion(
        {
          ...base,
          evidence:
            "A fabricante apresentou um processador com foco em eficiência",
        },
        [first, second],
      ),
    ).toBeNull();
  });

  it("recusa trecho curto demais", () => {
    expect(
      validateQuestion({ ...base, evidence: "ChatGPT" }, [first]),
    ).toBeNull();
  });

  it("recusa fonte inexistente", () => {
    expect(
      validateQuestion({ ...base, sourceIndex: 3 }, [first, second]),
    ).toBeNull();
  });

  it("recusa alternativa correta sem relação com o trecho", () => {
    expect(
      validateQuestion({ ...base, correctIndex: 1 }, [first]),
    ).toBeNull();
  });

  it("devolve o trecho original do resumo, não o texto do modelo", () => {
    const question = validateQuestion(
      {
        ...base,
        evidence: "ela usou o chatgpt uma ferramenta de INTELIGENCIA artificial.",
      },
      [first],
    );

    expect(question?.evidence).toBe(
      "Ela usou o ChatGPT, uma ferramenta de inteligência artificial",
    );
  });

  it("aceita resposta curta que aparece inteira no trecho", () => {
    const numeric = makeNews("c".repeat(64), {
      paragraphs: [
        "A empresa afirmou que o preço subiu 50% depois do anúncio recente.",
        null,
        null,
      ],
    });
    const question = validateQuestion(
      {
        prompt: "Quanto o preço subiu?",
        options: ["50%", "10%", "20%", "30%"],
        correctIndex: 0,
        sourceIndex: 1,
        evidence: "o preço subiu 50% depois do anúncio recente",
      },
      [numeric],
    );

    expect(question).not.toBeNull();
  });

  it("recusa resposta curta que não está no trecho", () => {
    expect(
      validateQuestion(
        {
          ...base,
          options: ["Sim", "Não", "Talvez", "Nunca"],
          correctIndex: 0,
        },
        [first],
      ),
    ).toBeNull();

    expect(
      validateQuestion(
        { ...base, options: ["99%", "10%", "20%", "30%"], correctIndex: 0 },
        [first],
      ),
    ).toBeNull();
  });

  it("recusa resposta que só aparece como parte de outra palavra", () => {
    const numeric = makeNews("c".repeat(64), {
      paragraphs: ["O lote tinha 150 unidades prontas para venda hoje.", null, null],
    });

    expect(
      validateQuestion(
        {
          prompt: "Quantas unidades?",
          options: ["50", "10", "20", "30"],
          correctIndex: 0,
          sourceIndex: 1,
          evidence: "O lote tinha 150 unidades prontas para venda",
        },
        [numeric],
      ),
    ).toBeNull();
  });
});

describe("acceptQuestions", () => {
  it("descarta inválidas e repetidas e respeita o limite", () => {
    const accepted: QuizQuestion[] = [];

    acceptQuestions(
      [
        { prompt: "quebrada" },
        { ...base, evidence: "texto que não existe em lugar nenhum aqui" },
        base,
        { ...base, prompt: "QUAL ferramenta de inteligência artificial foi usada" },
      ],
      [first],
      accepted,
      3,
    );

    expect(accepted).toHaveLength(1);
    expect(accepted[0]?.sourceId).toBe(first.id);
  });

  it("aceita só uma pergunta por notícia", () => {
    const accepted: QuizQuestion[] = [];

    acceptQuestions(
      [
        base,
        // Outro enunciado, mesmo trecho.
        { ...base, prompt: "Que recurso a influenciadora experimentou?" },
        // Outro trecho, mas a mesma notícia.
        {
          prompt: "Quem testou o ChatGPT em uma tendência?",
          options: ["Influenciadora", "Médica", "Atleta", "Cantora"],
          correctIndex: 0,
          sourceIndex: 1,
          evidence: "Influenciadora testou o ChatGPT em uma tendência",
        },
      ],
      [first],
      accepted,
      3,
    );

    expect(accepted).toHaveLength(1);
  });

  it("não aceita notícia que já tem pergunta de uma passada anterior", () => {
    const accepted: QuizQuestion[] = [];

    acceptQuestions([base], [first], accepted, 3);
    acceptQuestions(
      [{ ...base, prompt: "Outra pergunta, mesma notícia?" }],
      [first],
      accepted,
      3,
    );

    expect(accepted).toHaveLength(1);
  });

  it("aceita o mesmo trecho em notícias diferentes", () => {
    const twin = makeNews("d".repeat(64));
    const accepted: QuizQuestion[] = [];

    acceptQuestions(
      [base, { ...base, prompt: "Outra pergunta, outra notícia?", sourceIndex: 2 }],
      [first, twin],
      accepted,
      4,
    );

    expect(accepted).toHaveLength(2);
  });

  it("não repete pergunta de um quiz anterior, nem pelo enunciado nem pelo trecho", () => {
    const earlier: QuizQuestion[] = [];

    acceptQuestions([base], [first], earlier, 3);

    const accepted: QuizQuestion[] = [];

    acceptQuestions(
      [
        // Mesmo enunciado.
        base,
        // Outro enunciado sobre o mesmo trecho.
        { ...base, prompt: "Que ferramenta a influenciadora usou?" },
        // Trecho contido no anterior.
        {
          ...base,
          prompt: "Quem recebeu uma resposta de inteligência artificial?",
          evidence: "usou o ChatGPT, uma ferramenta de inteligência",
        },
      ],
      [first],
      accepted,
      3,
      earlier,
    );

    expect(accepted).toHaveLength(0);
  });

  it("aceita outro fato da mesma notícia quando há quiz anterior", () => {
    const earlier: QuizQuestion[] = [];

    acceptQuestions([base], [first], earlier, 3);

    const accepted: QuizQuestion[] = [];

    acceptQuestions(
      [
        {
          prompt: "Quem testou o ChatGPT em uma tendência?",
          options: ["Influenciadora", "Médica", "Atleta", "Cantora"],
          correctIndex: 0,
          sourceIndex: 1,
          evidence: "Influenciadora testou o ChatGPT em uma tendência",
        },
      ],
      [first],
      accepted,
      3,
      earlier,
    );

    expect(accepted).toHaveLength(1);
  });

  it("não passa do limite pedido", () => {
    const accepted: QuizQuestion[] = [];

    acceptQuestions(
      [base, { ...base, prompt: "Outra pergunta diferente sobre o tema?" }],
      [first],
      accepted,
      1,
    );

    expect(accepted).toHaveLength(1);
  });
});

describe("buildQuizCacheKey", () => {
  it("não depende da ordem das notícias", () => {
    expect(buildQuizCacheKey([first, second], 3)).toBe(
      buildQuizCacheKey([second, first], 3),
    );
  });

  it("muda quando o texto do resumo muda", () => {
    const changed = makeNews(first.id, { subtitle: "Outro subtítulo" });

    expect(buildQuizCacheKey([changed], 3)).not.toBe(
      buildQuizCacheKey([first], 3),
    );
  });

  it("muda com a quantidade de perguntas", () => {
    expect(buildQuizCacheKey([first, second], 3)).not.toBe(
      buildQuizCacheKey([first, second], 2),
    );
  });
});

describe("orçamento do modelo", () => {
  it("cresce com a quantidade de perguntas", () => {
    expect(quizTokenBudget(3)).toBe(1200);
    expect(quizTokenBudget(8)).toBe(2800);
    expect(quizTimeoutMs(8)).toBeGreaterThan(quizTimeoutMs(3));
  });
});

describe("pickQuizNews", () => {
  const items = ["a", "b", "c", "d", "e"].map((letter) =>
    makeNews(letter.repeat(64)),
  );

  it("devolve todas quando as perguntas cobrem as notícias", () => {
    expect(pickQuizNews(items, 5)).toEqual(items);
    expect(pickQuizNews(items.slice(0, 2), 3)).toEqual(items.slice(0, 2));
  });

  it("sorteia a quantidade pedida de notícias distintas", () => {
    for (let round = 0; round < 30; round += 1) {
      const picked = pickQuizNews(items, 3);

      expect(picked).toHaveLength(3);
      expect(new Set(picked.map((item) => item.id)).size).toBe(3);
    }
  });

  it("mantém a ordem original", () => {
    const picked = pickQuizNews(items, 3, () => 0.7);
    const positions = picked.map((item) => items.indexOf(item));

    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("usa o sorteio recebido", () => {
    expect(pickQuizNews(items, 2, () => 0).map((item) => item.id)).toEqual([
      items[0]?.id,
      items[1]?.id,
    ]);
    expect(
      pickQuizNews(items, 2, () => 0.999).map((item) => item.id),
    ).toEqual([items[0]?.id, items[4]?.id]);
  });

  it("prefere notícias que não foram usadas antes", () => {
    const avoid = [items[0]?.id ?? "", items[1]?.id ?? ""];

    for (let round = 0; round < 30; round += 1) {
      const picked = pickQuizNews(items, 3, Math.random, avoid);

      expect(picked.map((item) => item.id).sort()).toEqual(
        items.slice(2).map((item) => item.id),
      );
    }
  });

  it("completa com as já usadas quando faltam notícias novas", () => {
    const avoid = [items[0]?.id ?? "", items[1]?.id ?? "", items[2]?.id ?? ""];

    for (let round = 0; round < 30; round += 1) {
      const picked = pickQuizNews(items, 3, Math.random, avoid);
      const ids = picked.map((item) => item.id);

      expect(new Set(ids).size).toBe(3);
      expect(ids).toContain(items[3]?.id);
      expect(ids).toContain(items[4]?.id);

      const positions = picked.map((item) => items.indexOf(item));

      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
  });

  it("ignora a preferência quando todas foram usadas", () => {
    const avoid = items.map((item) => item.id);

    expect(pickQuizNews(items, 3, Math.random, avoid)).toHaveLength(3);
  });

  it("não altera a lista original", () => {
    const before = [...items];

    pickQuizNews(items, 2, () => 0.5);

    expect(items).toEqual(before);
  });
});

describe("quizContextSize", () => {
  it("usa o mínimo de 4096 para resumos comuns", () => {
    expect(quizContextSize([first, second], 2)).toBe(4096);
    expect(QUIZ_PROMPT.length).toBeGreaterThan(0);
  });

  it("cresce com resumos longos, em múltiplos de 1024", () => {
    const long = makeNews("e".repeat(64), {
      title: "T".repeat(300),
      subtitle: "S".repeat(500),
      paragraphs: ["P".repeat(1500), "Q".repeat(1500), "R".repeat(1500)],
    });
    const size = quizContextSize([long, long], 2);

    expect(size).toBeGreaterThan(4096);
    expect(size % 1024).toBe(0);
  });

  it("nunca passa de 8192, nem no pior caso de 3 resumos máximos", () => {
    const worst = makeNews("f".repeat(64), {
      title: "T".repeat(300),
      subtitle: "S".repeat(500),
      paragraphs: ["P".repeat(1500), "Q".repeat(1500), "R".repeat(1500)],
    });
    const asked = ["Pergunta repetida ".repeat(10)];

    expect(quizContextSize([worst, worst, worst], 3, asked)).toBe(8192);
  });
});
