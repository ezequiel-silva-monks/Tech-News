import { describe, expect, it } from "vitest";
import {
  articleSchema,
  newsQuerySchema,
  quizModelSchema,
  quizQuestionSchema,
  quizRequestSchema,
  summarySchema,
} from "./schemas.ts";

describe("newsQuerySchema", () => {
  it.each(["latest", "headlines"])("aceita a categoria %s", (category) => {
    expect(
      newsQuerySchema.safeParse({ category, count: "5" }).success,
    ).toBe(true);
  });

  it.each(["1", "10"])("aceita count %s", (count) => {
    const parsed = newsQuerySchema.safeParse({ category: "latest", count });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.count).toBe(Number(count));
  });

  it.each(["0", "11", "1.5", "abc"])("recusa count %s", (count) => {
    expect(
      newsQuerySchema.safeParse({ category: "latest", count }).success,
    ).toBe(false);
  });

  it("recusa categoria inválida", () => {
    expect(
      newsQuerySchema.safeParse({ category: "sports", count: "5" }).success,
    ).toBe(false);
  });

  it("usa quizCount padrão 0 quando omitido", () => {
    const parsed = newsQuerySchema.safeParse({
      category: "latest",
      count: "5",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.quizCount).toBe(0);
  });

  it.each(["0", "1", "3", "10"])("aceita quizCount %s", (quizCount) => {
    const parsed = newsQuerySchema.safeParse({
      category: "latest",
      count: "5",
      quizCount,
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.quizCount).toBe(Number(quizCount));
  });

  it.each(["-1", "11", "1.5", "abc"])("recusa quizCount %s", (quizCount) => {
    expect(
      newsQuerySchema.safeParse({
        category: "latest",
        count: "5",
        quizCount,
      }).success,
    ).toBe(false);
  });
});

const article = {
  title: "Título",
  description: "Descrição",
  content: "Conteúdo",
  url: "https://example.com/noticia",
  image: "https://example.com/imagem.jpg",
  publishedAt: "2026-11-16T12:00:00Z",
  source: { name: "Fonte", url: "https://example.com" },
};

describe("articleSchema", () => {
  it("aceita o formato da GNews", () => {
    expect(articleSchema.safeParse(article).success).toBe(true);
  });

  it("aceita description, content e image ausentes", () => {
    expect(
      articleSchema.safeParse({
        ...article,
        description: null,
        content: undefined,
        image: null,
      }).success,
    ).toBe(true);
  });

  it("recusa item sem título", () => {
    expect(articleSchema.safeParse({ ...article, title: "" }).success).toBe(
      false,
    );
  });

  it("recusa item sem fonte", () => {
    const withoutSource: Record<string, unknown> = { ...article };

    delete withoutSource.source;

    expect(articleSchema.safeParse(withoutSource).success).toBe(false);
  });

  it("recusa data sem fuso válido", () => {
    expect(
      articleSchema.safeParse({ ...article, publishedAt: "ontem" }).success,
    ).toBe(false);
  });

  it.each([
    "javascript:alert(1)",
    "não é url",
    "https://user:pass@example.com/",
  ])("recusa a URL %s", (url) => {
    expect(articleSchema.safeParse({ ...article, url }).success).toBe(false);
  });
});

const summary = {
  title: "Resumo",
  subtitle: "Subtítulo",
  keywords: ["ia", "software"],
  paragraphs: ["Contexto", "Complemento", "Ponto principal"],
};

describe("summarySchema", () => {
  it("aceita o resumo completo", () => {
    expect(summarySchema.safeParse(summary).success).toBe(true);
  });

  it("aceita subtítulo e parágrafos nulos", () => {
    expect(
      summarySchema.safeParse({
        ...summary,
        subtitle: null,
        paragraphs: [null, null, null],
      }).success,
    ).toBe(true);
  });

  it("recusa mais de quatro palavras-chave", () => {
    expect(
      summarySchema.safeParse({
        ...summary,
        keywords: ["a", "b", "c", "d", "e"],
      }).success,
    ).toBe(false);
  });

  it("recusa menos de três parágrafos", () => {
    expect(
      summarySchema.safeParse({
        ...summary,
        paragraphs: ["Contexto", "Complemento"],
      }).success,
    ).toBe(false);
  });

  it.each(["title", "subtitle", "keywords", "paragraphs"])(
    "recusa resumo sem %s",
    (field) => {
      const incomplete: Record<string, unknown> = { ...summary };

      delete incomplete[field];

      expect(summarySchema.safeParse(incomplete).success).toBe(false);
    },
  );
});

function fakeId(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const quizQuestion = {
  prompt: "Qual é o fato central?",
  options: ["Alpha", "Beta", "Gamma", "Delta"],
  correctIndex: 0,
  sourceIndex: 1,
  evidence: "Trecho copiado do resumo da notícia",
};

describe("quizRequestSchema", () => {
  it("aceita de 1 a 10 ids", () => {
    expect(
      quizRequestSchema.safeParse({ ids: [fakeId(1)] }).success,
    ).toBe(true);
    expect(
      quizRequestSchema.safeParse({
        ids: Array.from({ length: 10 }, (_, index) => fakeId(index)),
      }).success,
    ).toBe(true);
  });

  it("recusa lista vazia e lista acima de 10", () => {
    expect(quizRequestSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(
      quizRequestSchema.safeParse({
        ids: Array.from({ length: 11 }, (_, index) => fakeId(index)),
      }).success,
    ).toBe(false);
  });

  it("recusa ids repetidos", () => {
    expect(
      quizRequestSchema.safeParse({ ids: [fakeId(1), fakeId(1)] }).success,
    ).toBe(false);
  });

  it.each(["noticia-1", "ABC", "A".repeat(64), `${fakeId(1)}0`])(
    "recusa o id %s fora do formato sha256",
    (id) => {
      expect(quizRequestSchema.safeParse({ ids: [id] }).success).toBe(false);
    },
  );

  it("ignora texto enviado pelo cliente", () => {
    const parsed = quizRequestSchema.safeParse({
      ids: [fakeId(1)],
      items: [{ title: "texto do cliente" }],
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ ids: [fakeId(1)] });
  });

  describe("questionCount", () => {
    const ids = (length: number) =>
      Array.from({ length }, (_, index) => fakeId(index));

    it("é opcional", () => {
      expect(quizRequestSchema.safeParse({ ids: ids(5) }).success).toBe(true);
    });

    it("aceita valores dentro dos limites", () => {
      for (const questionCount of [1, 2, 3]) {
        expect(
          quizRequestSchema.safeParse({ ids: ids(5), questionCount }).success,
        ).toBe(true);
      }
    });

    it("recusa abaixo do mínimo, acima do máximo e não inteiros", () => {
      for (const questionCount of [0, 4, 2.5, "2", null]) {
        expect(
          quizRequestSchema.safeParse({ ids: ids(5), questionCount }).success,
        ).toBe(false);
      }
    });

    it("não pede mais perguntas do que notícias", () => {
      expect(
        quizRequestSchema.safeParse({ ids: ids(2), questionCount: 2 }).success,
      ).toBe(true);
      expect(
        quizRequestSchema.safeParse({ ids: ids(2), questionCount: 3 }).success,
      ).toBe(false);
    });

    it("fixa 1 pergunta para uma notícia", () => {
      expect(
        quizRequestSchema.safeParse({ ids: ids(1), questionCount: 1 }).success,
      ).toBe(true);
      expect(
        quizRequestSchema.safeParse({ ids: ids(1), questionCount: 2 }).success,
      ).toBe(false);
    });
  });
});

describe("quizRequestSchema: fresh", () => {
  const ids = [fakeId(1), fakeId(2)];

  it("aceita fresh booleano e é opcional", () => {
    expect(quizRequestSchema.safeParse({ ids }).success).toBe(true);
    expect(quizRequestSchema.safeParse({ ids, fresh: true }).success).toBe(true);
    expect(quizRequestSchema.safeParse({ ids, fresh: false }).success).toBe(true);
  });

  it("recusa fresh que não é booleano", () => {
    for (const fresh of ["true", 1, null]) {
      expect(quizRequestSchema.safeParse({ ids, fresh }).success).toBe(false);
    }
  });
});

describe("quizQuestionSchema", () => {
  it("aceita quatro alternativas, índice correto, fonte e trecho", () => {
    expect(quizQuestionSchema.safeParse(quizQuestion).success).toBe(true);
  });

  it("recusa pergunta sem trecho ou sem fonte", () => {
    expect(
      quizQuestionSchema.safeParse({ ...quizQuestion, evidence: " " })
        .success,
    ).toBe(false);

    const withoutSource: Record<string, unknown> = { ...quizQuestion };

    delete withoutSource.sourceIndex;

    expect(quizQuestionSchema.safeParse(withoutSource).success).toBe(false);
  });

  it.each([0, 11, 1.5])("recusa sourceIndex %s", (sourceIndex) => {
    expect(
      quizQuestionSchema.safeParse({ ...quizQuestion, sourceIndex }).success,
    ).toBe(false);
  });

  it("deixa cada pergunta do modelo ser validada sozinha", () => {
    const parsed = quizModelSchema.safeParse({
      questions: [quizQuestion, { prompt: "quebrada" }],
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.questions).toHaveLength(2);
  });

  it("recusa índice fora da faixa", () => {
    expect(
      quizQuestionSchema.safeParse({ ...quizQuestion, correctIndex: 4 })
        .success,
    ).toBe(false);
  });

  it("recusa quantidade de alternativas diferente de quatro", () => {
    expect(
      quizQuestionSchema.safeParse({
        ...quizQuestion,
        options: ["Alpha", "Beta", "Gamma"],
      }).success,
    ).toBe(false);
  });

  it("recusa alternativas repetidas", () => {
    expect(
      quizQuestionSchema.safeParse({
        ...quizQuestion,
        options: ["Alpha", "Alpha", "Gamma", "Delta"],
      }).success,
    ).toBe(false);
  });

});
