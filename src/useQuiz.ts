import { useCallback, useEffect, useRef, useState } from "react";
import {
  clampQuizQuestionCount,
  quizMinAccepted,
} from "../shared/quiz.ts";
import type { News, QuizQuestion } from "../shared/types.ts";
import { readServerSentEvents } from "./parseSse";

export type QuizState =
  | { phase: "idle" }
  // ahead: gerações na frente deste quiz na fila do servidor.
  | { phase: "loading"; ahead: number }
  | { phase: "error"; message: string; expired: boolean }
  | { phase: "ready"; questions: QuizQuestion[] };

const backendOffline = "O backend não está em execução.";

// Erro com o aviso do servidor; `expired` quando as notícias foram perdidas.
class QuizRequestError extends Error {
  expired: boolean;

  constructor(message: string, expired = false) {
    super(message);
    this.expired = expired;
  }
}

function isCorrectIndex(value: unknown): value is QuizQuestion["correctIndex"] {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function isQuizQuestion(value: unknown): value is QuizQuestion {
  if (!value || typeof value !== "object") return false;

  const question = value as QuizQuestion;

  return (
    typeof question.prompt === "string" &&
    question.prompt.length > 0 &&
    Array.isArray(question.options) &&
    question.options.length === 4 &&
    question.options.every(
      (option) => typeof option === "string" && option.length > 0,
    ) &&
    new Set(question.options).size === 4 &&
    isCorrectIndex(question.correctIndex) &&
    typeof question.sourceId === "string" &&
    question.sourceId.length > 0 &&
    typeof question.evidence === "string" &&
    question.evidence.length > 0
  );
}

function isQuiz(
  value: unknown,
  requested: number,
): value is { questions: QuizQuestion[] } {
  if (!value || typeof value !== "object") return false;

  const quiz = value as { questions?: unknown };

  return (
    Array.isArray(quiz.questions) &&
    quiz.questions.length >= quizMinAccepted(requested) &&
    quiz.questions.length <= requested &&
    quiz.questions.every(isQuizQuestion)
  );
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";

  if (!contentType.includes("application/json")) {
    throw new Error(backendOffline);
  }

  try {
    return await response.json();
  } catch {
    throw new Error(backendOffline);
  }
}

function messageOf(payload: unknown, fallback: string): string {
  const message =
    payload && typeof payload === "object"
      ? (payload as { error?: unknown; message?: unknown }).error ??
        (payload as { message?: unknown }).message
      : undefined;

  return typeof message === "string" && message ? message : fallback;
}

// O pedido do quiz mora aqui (e não no painel): ele pode vir pronto no fluxo
// de notícias ou nascer do clique em "Fazer quiz" / "Novo quiz".
export function useQuiz(news: News[], questionCount: number | null) {
  const [state, setState] = useState<QuizState>({ phase: "idle" });
  // Perguntas prontas da consulta atual (pré-carregadas ou geradas sob demanda).
  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  // Modo do último pedido: "Tentar novamente" repete o mesmo tipo de quiz.
  const freshRef = useRef(false);

  // Sair da tela cancela o pedido e libera a fila no servidor.
  useEffect(() => {
    return () => controllerRef.current?.abort();
  }, []);

  const close = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState({ phase: "idle" });
  }, []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState({ phase: "idle" });
    setQuestions(null);
  }, []);

  const hydrate = useCallback((ready: QuizQuestion[]) => {
    setQuestions(ready);
  }, []);

  const openReady = useCallback(() => {
    if (!questions) return;

    setState({ phase: "ready", questions });
  }, [questions]);

  // `fresh`: pede perguntas novas, diferentes das do quiz anterior.
  async function start({ fresh = false }: { fresh?: boolean } = {}) {
    controllerRef.current?.abort();
    freshRef.current = fresh;

    const controller = new AbortController();
    const requested = clampQuizQuestionCount(questionCount, news.length);

    controllerRef.current = controller;
    setState({ phase: "loading", ahead: 0 });

    try {
      const response = await fetch("/api/quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: news.map((item) => item.id),
          questionCount: requested,
          ...(fresh ? { fresh: true } : {}),
        }),
        signal: controller.signal,
      });

      const contentType = response.headers.get("content-type") ?? "";

      if (response.ok && contentType.includes("text/event-stream")) {
        if (!response.body) throw new Error(backendOffline);

        for await (const event of readServerSentEvents(
          response.body,
          controller.signal,
        )) {
          if (controller.signal.aborted) return;

          let payload: unknown;

          try {
            payload = JSON.parse(event.data);
          } catch {
            continue;
          }

          if (event.event === "queue") {
            const ahead = (payload as { ahead?: unknown }).ahead;

            if (typeof ahead === "number") {
              setState({ phase: "loading", ahead });
            }

            continue;
          }

          if (event.event === "questions") {
            if (!isQuiz(payload, requested)) {
              throw new QuizRequestError("O backend não enviou o quiz.");
            }

            setQuestions(payload.questions);
            setState({ phase: "ready", questions: payload.questions });
            return;
          }

          if (event.event === "error") {
            throw new QuizRequestError(
              messageOf(payload, "Não foi possível montar o quiz."),
            );
          }
        }

        throw new QuizRequestError("A conexão com o backend foi interrompida.");
      }

      const payload = await readJsonResponse(response);

      if (!response.ok) {
        throw new QuizRequestError(
          messageOf(payload, "Não foi possível montar o quiz."),
          // 410: o servidor perdeu as notícias; repetir não adianta.
          response.status === 410,
        );
      }

      if (!isQuiz(payload, requested)) {
        throw new QuizRequestError("O backend não enviou o quiz.");
      }

      setQuestions(payload.questions);
      setState({ phase: "ready", questions: payload.questions });
    } catch (caught) {
      if (controller.signal.aborted) return;

      setState({
        phase: "error",
        expired: caught instanceof QuizRequestError && caught.expired,
        message:
          caught instanceof TypeError
            ? backendOffline
            : caught instanceof Error
              ? caught.message
              : "Ocorreu um erro inesperado.",
      });
    }
  }

  function retry() {
    return start({ fresh: freshRef.current });
  }

  return {
    state,
    questions,
    hydrate,
    openReady,
    start,
    retry,
    close,
    reset,
  };
}
