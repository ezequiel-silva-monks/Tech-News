import { describe, expect, it } from "vitest";
import {
  clampQuizQuestionCount,
  isValidQuizQuestionCount,
  quizMinAccepted,
  quizQuestionLimits,
  shuffleQuizQuestion,
} from "./quiz.ts";
import type { QuizQuestion } from "./types.ts";

describe("shuffleQuizQuestion", () => {
  const question: QuizQuestion = {
    prompt: "Qual é o fato central?",
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctIndex: 0,
    sourceId: "a".repeat(64),
    evidence: "Trecho copiado do resumo da notícia",
  };

  it("mantém a alternativa correta depois de embaralhar", () => {
    const moved = shuffleQuizQuestion(question, () => 0);

    expect(moved.options[moved.correctIndex]).toBe("Alpha");
    expect(moved.options).toEqual(["Beta", "Gamma", "Delta", "Alpha"]);
    expect(moved.correctIndex).toBe(3);
  });

  it("preserva a fonte e o trecho", () => {
    const moved = shuffleQuizQuestion(question, () => 0);

    expect(moved.sourceId).toBe(question.sourceId);
    expect(moved.evidence).toBe(question.evidence);
  });

  it("preserva a ordem quando o sorteio não troca posições", () => {
    const same = shuffleQuizQuestion(question, () => 0.999);

    expect(same.options).toEqual(question.options);
    expect(same.correctIndex).toBe(0);
  });

  it("não altera a pergunta original", () => {
    shuffleQuizQuestion(question, () => 0);

    expect(question.options).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);
  });

  it("embaralhar de novo mantém a correta em qualquer ordem", () => {
    let current = question;

    for (let round = 0; round < 20; round += 1) {
      current = shuffleQuizQuestion(current);

      expect(current.options[current.correctIndex]).toBe("Alpha");
      expect(new Set(current.options).size).toBe(4);
    }
  });
});

describe("quizQuestionLimits", () => {
  it("dá uma pergunta para uma notícia", () => {
    expect(quizQuestionLimits(1)).toEqual({ min: 1, max: 1, default: 1 });
  });

  it("permite até uma pergunta por notícia", () => {
    expect(quizQuestionLimits(2)).toEqual({ min: 1, max: 2, default: 2 });
    expect(quizQuestionLimits(3)).toEqual({ min: 1, max: 3, default: 3 });
  });

  it("nunca passa de 3", () => {
    expect(quizQuestionLimits(5)).toEqual({ min: 1, max: 3, default: 3 });
    expect(quizQuestionLimits(10)).toEqual({ min: 1, max: 3, default: 3 });
  });

  it("mantém o padrão dentro dos limites", () => {
    for (let items = 1; items <= 10; items += 1) {
      const limits = quizQuestionLimits(items);

      expect(limits.default).toBeGreaterThanOrEqual(limits.min);
      expect(limits.default).toBeLessThanOrEqual(limits.max);
    }
  });
});

describe("isValidQuizQuestionCount", () => {
  it("aceita só inteiros dentro dos limites", () => {
    expect(isValidQuizQuestionCount(1, 5)).toBe(true);
    expect(isValidQuizQuestionCount(3, 5)).toBe(true);
    expect(isValidQuizQuestionCount(0, 5)).toBe(false);
    expect(isValidQuizQuestionCount(4, 10)).toBe(false);
    expect(isValidQuizQuestionCount(2.5, 5)).toBe(false);
    expect(isValidQuizQuestionCount(2, 1)).toBe(false);
    expect(isValidQuizQuestionCount(1, 1)).toBe(true);
    expect(isValidQuizQuestionCount(3, 2)).toBe(false);
  });
});

describe("clampQuizQuestionCount", () => {
  it("usa o padrão quando não há escolha", () => {
    expect(clampQuizQuestionCount(null, 1)).toBe(1);
    expect(clampQuizQuestionCount(null, 2)).toBe(2);
    expect(clampQuizQuestionCount(null, 10)).toBe(3);
  });

  it("mantém a escolha dentro dos limites", () => {
    expect(clampQuizQuestionCount(1, 5)).toBe(1);
    expect(clampQuizQuestionCount(2, 5)).toBe(2);
    expect(clampQuizQuestionCount(3, 10)).toBe(3);
  });

  it("limita escolhas fora do intervalo", () => {
    expect(clampQuizQuestionCount(0, 5)).toBe(1);
    expect(clampQuizQuestionCount(3, 2)).toBe(2);
    expect(clampQuizQuestionCount(50, 10)).toBe(3);
  });

  it("fixa 1 para uma notícia", () => {
    expect(clampQuizQuestionCount(3, 1)).toBe(1);
    expect(clampQuizQuestionCount(1, 1)).toBe(1);
  });

  it("sempre devolve um valor aceito pelo servidor", () => {
    for (let items = 1; items <= 10; items += 1) {
      for (const choice of [null, 0, 1, 2, 3, 5, 8, 100]) {
        expect(
          isValidQuizQuestionCount(
            clampQuizQuestionCount(choice, items),
            items,
          ),
        ).toBe(true);
      }
    }
  });
});

describe("quizMinAccepted", () => {
  it("exige metade das perguntas, com piso de 2 quando há mais de uma", () => {
    expect(quizMinAccepted(3)).toBe(2);
    expect(quizMinAccepted(2)).toBe(2);
  });

  it("nunca excede o alvo", () => {
    expect(quizMinAccepted(1)).toBe(1);
  });
});
