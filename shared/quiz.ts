// Regras do quiz usadas pelo servidor e pela tela.
import type { QuizQuestion } from "./types.ts";

export const QUIZ_ABSOLUTE_MAX = 3;
export const QUIZ_ABSOLUTE_MIN = 1;

export type QuizLimits = {
  min: number;
  max: number;
  default: number;
};

// Até uma pergunta por notícia, no máximo 3.
export function quizQuestionLimits(itemCount: number): QuizLimits {
  const max = Math.max(
    QUIZ_ABSOLUTE_MIN,
    Math.min(QUIZ_ABSOLUTE_MAX, itemCount),
  );

  return { min: QUIZ_ABSOLUTE_MIN, max, default: max };
}

export function isValidQuizQuestionCount(
  count: number,
  itemCount: number,
): boolean {
  const limits = quizQuestionLimits(itemCount);

  return (
    Number.isInteger(count) && count >= limits.min && count <= limits.max
  );
}

// Ajusta a escolha do usuário ao limite das notícias; sem escolha, o padrão.
export function clampQuizQuestionCount(
  count: number | null,
  itemCount: number,
): number {
  const limits = quizQuestionLimits(itemCount);

  if (count === null || !Number.isFinite(count)) return limits.default;

  return Math.min(Math.max(Math.round(count), limits.min), limits.max);
}

// Menor número de perguntas válidas para aceitar o quiz.
export function quizMinAccepted(target: number): number {
  return Math.min(target, Math.max(2, Math.ceil(target / 2)));
}

function asCorrectIndex(index: number): QuizQuestion["correctIndex"] {
  if (index === 0 || index === 1 || index === 2 || index === 3) {
    return index;
  }

  throw new Error("Não foi possível embaralhar as alternativas.");
}

// Embaralha as alternativas e acompanha a posição da correta.
export function shuffleQuizQuestion(
  question: QuizQuestion,
  random: () => number = Math.random,
): QuizQuestion {
  const order = [0, 1, 2, 3];

  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const current = order[index];
    const other = order[swap];

    if (current === undefined || other === undefined) continue;

    order[index] = other;
    order[swap] = current;
  }

  const first = question.options[order[0] ?? 0];
  const second = question.options[order[1] ?? 1];
  const third = question.options[order[2] ?? 2];
  const fourth = question.options[order[3] ?? 3];

  if (!first || !second || !third || !fourth) {
    throw new Error("Não foi possível embaralhar as alternativas.");
  }

  return {
    ...question,
    options: [first, second, third, fourth],
    correctIndex: asCorrectIndex(order.indexOf(question.correctIndex)),
  };
}
