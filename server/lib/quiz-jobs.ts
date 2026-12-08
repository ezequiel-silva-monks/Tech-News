// Uma geração de quiz por pedido distinto, compartilhada entre quem pede o
// mesmo quiz ao mesmo tempo (duplo clique, duas abas). A geração só é
// cancelada quando o último interessado sai.
import type { News, QuizQuestion } from "../../shared/types.ts";
import {
  createQuiz,
  newQuizVariation,
  QuizQualityError,
} from "../services/quiz.ts";
import { errorDetails, quizPublicError } from "./errors.ts";
import {
  GENERATION_BUSY_MESSAGE,
  generationQueue,
} from "./generation-queue.ts";
import { getCached, setCached } from "./memory-cache.ts";

export type QuizJobEvent =
  | { event: "queue"; data: { ahead: number } }
  | { event: "questions"; data: { questions: QuizQuestion[] } }
  | { event: "error"; data: { status: number; message: string } };

export type QuizJobListener = (event: QuizJobEvent) => void;

type Job = {
  controller: AbortController;
  listeners: Set<QuizJobListener>;
  lastAhead: number | null;
  finished: boolean;
};

const jobs = new Map<string, Job>();

export const QUIZ_CACHE_TTL = 30 * 60_000;
const FAILURE_TTL = 10 * 60_000;

function emit(job: Job, event: QuizJobEvent) {
  if (event.event === "queue") job.lastAhead = event.data.ahead;

  for (const listener of [...job.listeners]) listener(event);
}

export type QuizJobOptions = {
  // Perguntas novas: ignora o cache e evita as perguntas anteriores.
  fresh?: boolean;
  previous?: QuizQuestion[];
};

async function run(
  job: Job,
  jobKey: string,
  cacheKey: string,
  news: News[],
  questionCount: number,
  options: QuizJobOptions,
) {
  const { signal } = job.controller;
  const failedKey = `${cacheKey}:falhou`;
  let release: (() => void) | undefined;

  try {
    const slot = await generationQueue.acquire(signal, (ahead) =>
      emit(job, { event: "queue", data: { ahead } }),
    );

    if (slot.status === "aborted") return;

    if (slot.status === "full") {
      emit(job, {
        event: "error",
        data: { status: 429, message: GENERATION_BUSY_MESSAGE },
      });
      return;
    }

    release = slot.release;

    // Um quiz que acabou de falhar por qualidade é gerado de outro jeito
    // na repetição, senão o resultado seria o mesmo.
    // Um quiz novo também varia: com temperatura 0 repetiria o anterior.
    const retrying = options.fresh || getCached<boolean>(failedKey) === true;
    const questions = await createQuiz(
      news,
      questionCount,
      signal,
      retrying ? newQuizVariation() : undefined,
      options.previous,
    );

    if (signal.aborted) return;

    setCached(failedKey, false, 0);
    setCached(cacheKey, questions, QUIZ_CACHE_TTL);
    emit(job, { event: "questions", data: { questions } });
  } catch (error) {
    if (signal.aborted) return;

    console.error("[POST /api/quiz]", errorDetails(error));

    if (error instanceof QuizQualityError) {
      // Falha de um quiz novo não apaga nem marca o quiz que já existe.
      if (!options.fresh) setCached(failedKey, true, FAILURE_TTL);
      emit(job, {
        event: "error",
        data: { status: 502, message: error.message },
      });
      return;
    }

    const result = quizPublicError(error);

    emit(job, {
      event: "error",
      data: { status: result.status, message: result.message },
    });
  } finally {
    release?.();
    job.finished = true;
    job.listeners.clear();

    if (jobs.get(jobKey) === job) jobs.delete(jobKey);
  }
}

// Inscreve o ouvinte na geração do quiz, criando-a se ainda não existir.
// Devolve a função que cancela o interesse.
export function joinQuizJob(
  cacheKey: string,
  news: News[],
  questionCount: number,
  listener: QuizJobListener,
  options: QuizJobOptions = {},
): () => void {
  // Um quiz novo não se mistura com o pedido normal da mesma chave.
  const jobKey = options.fresh ? `${cacheKey}:novo` : cacheKey;
  let job = jobs.get(jobKey);

  if (!job) {
    job = {
      controller: new AbortController(),
      listeners: new Set(),
      lastAhead: null,
      finished: false,
    };
    jobs.set(jobKey, job);
    void run(job, jobKey, cacheKey, news, questionCount, options);
  }

  const current = job;

  current.listeners.add(listener);

  if (current.lastAhead !== null) {
    listener({ event: "queue", data: { ahead: current.lastAhead } });
  }

  let left = false;

  return () => {
    if (left) return;

    left = true;
    current.listeners.delete(listener);

    if (current.listeners.size === 0 && !current.finished) {
      // Sem ninguém esperando: cancela e deixa um pedido novo começar do zero.
      if (jobs.get(jobKey) === current) jobs.delete(jobKey);

      current.controller.abort();
    }
  };
}

export function activeQuizJobs(): number {
  return jobs.size;
}
