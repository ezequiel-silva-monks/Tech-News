import { useEffect, useRef, useState } from "react";
import { shuffleQuizQuestion } from "../../shared/quiz.ts";
import type { News, QuizQuestion } from "../../shared/types.ts";
import { formatElapsed } from "../formatElapsed";
import type { QuizState } from "../useQuiz";

type Phase = "question" | "score";

// Foca o título na montagem e a cada mudança, para leitores de tela.
function useHeadingFocus(...dependencies: unknown[]) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);

  return headingRef;
}

// Monta a cada espera, então o tempo recomeça sozinho após uma nova tentativa.
function QuizLoading({
  ahead,
  onCancel,
}: {
  ahead: number;
  onCancel: () => void;
}) {
  const headingRef = useHeadingFocus();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  return (
    <section
      className="feedback-panel quiz-panel"
      aria-labelledby="quiz-title"
      aria-busy="true"
    >
      <h2 id="quiz-title" ref={headingRef} tabIndex={-1}>
        Montando o quiz…
      </h2>
      <p role="status">
        As perguntas usam os resumos que você acabou de ler.
        <br />
        Isso pode levar alguns minutos.
      </p>
      {ahead > 0 && (
        <p className="quiz-queue" role="status">
          Seu quiz está na fila: {ahead}{" "}
          {ahead === 1 ? "geração" : "gerações"} na frente. Ele começa assim
          que chegar a vez.
        </p>
      )}
      <p className="loading-elapsed">
        Montando há {formatElapsed(elapsedSeconds)}.
      </p>
      <div className="quiz-actions">
        <button type="button" className="button button--ghost" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </section>
  );
}

function QuizFailure({
  message,
  expired,
  onRetry,
  onRefreshNews,
  onClose,
}: {
  message: string;
  expired: boolean;
  onRetry: () => void;
  onRefreshNews: () => void;
  onClose: () => void;
}) {
  const headingRef = useHeadingFocus();

  return (
    <section className="feedback-panel quiz-panel" aria-labelledby="quiz-title">
      <h2 id="quiz-title" ref={headingRef} tabIndex={-1}>
        {expired ? "As notícias expiraram" : "Não foi possível montar o quiz"}
      </h2>
      <p className="error-message" role="alert">
        {message}
      </p>
      <div className="quiz-actions">
        {expired ? (
          <button
            type="button"
            className="button button--primary"
            onClick={onRefreshNews}
          >
            Buscar notícias de novo
          </button>
        ) : (
          <button
            type="button"
            className="button button--primary"
            onClick={onRetry}
          >
            Tentar novamente
          </button>
        )}
        <button type="button" className="button button--ghost" onClick={onClose}>
          Voltar às notícias
        </button>
      </div>
    </section>
  );
}

function SourceLink({ source }: { source: News | undefined }) {
  if (!source) return null;

  return (
    <p className="quiz-source__link">
      Fonte:{" "}
      <a href={source.sourceUrl} target="_blank" rel="noopener noreferrer">
        {source.title}
      </a>
    </p>
  );
}

// Perguntas já prontas: responde, avança e revisa. Remonta a cada quiz novo.
function QuizSession({
  news,
  initialQuestions,
  onNewQuiz,
  onClose,
}: {
  news: News[];
  initialQuestions: QuizQuestion[];
  onNewQuiz: () => void;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("question");
  const [questions, setQuestions] = useState(initialQuestions);
  const [index, setIndex] = useState(0);
  // Alternativa escolhida em cada pergunta (null = ainda sem resposta).
  const [picks, setPicks] = useState<(number | null)[]>(() =>
    initialQuestions.map(() => null),
  );
  const headingRef = useHeadingFocus(phase, index);

  const question = questions[index];
  const selected = picks[index] ?? null;
  const correctCount = questions.filter(
    (item, position) => picks[position] === item.correctIndex,
  ).length;

  function choose(optionIndex: number) {
    if (!question || selected !== null) return;

    setPicks((current) =>
      current.map((value, position) =>
        position === index ? optionIndex : value,
      ),
    );
  }

  function showNext() {
    if (selected === null) return;

    if (index + 1 >= questions.length) {
      setPhase("score");
      return;
    }

    setIndex((current) => current + 1);
  }

  // Atalhos: 1 a 4 escolhem, Enter avança. O ouvinte é estável e chama sempre
  // a versão mais recente do tratador.
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});

  useEffect(() => {
    keyHandlerRef.current = (event) => {
      if (phase !== "question") return;

      if (event.defaultPrevented) return;

      if (event.altKey || event.ctrlKey || event.metaKey) return;

      const target =
        event.target instanceof HTMLElement ? event.target : null;

      if (target?.closest("input, textarea, select, [contenteditable]")) {
        return;
      }

      if (/^[1-4]$/.test(event.key)) {
        event.preventDefault();
        choose(Number(event.key) - 1);
        return;
      }

      if (event.key === "Enter" && selected !== null) {
        // Botões e links fora das alternativas já reagem ao Enter sozinhos.
        if (target?.closest("button, a") && !target.closest(".quiz-options")) {
          return;
        }

        event.preventDefault();
        showNext();
      }
    };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keyHandlerRef.current(event);

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function replay() {
    // Sorteia no clique, nunca no render: a ordem das alternativas muda.
    const reshuffled = questions.map((item) => shuffleQuizQuestion(item));

    setQuestions(reshuffled);
    setIndex(0);
    setPicks(reshuffled.map(() => null));
    setPhase("question");
  }

  if (phase === "score") {
    const percent = Math.round((correctCount / questions.length) * 100);
    const missed = questions.flatMap((item, position) =>
      picks[position] === item.correctIndex
        ? []
        : [{ item, pick: picks[position] ?? null }],
    );

    return (
      <section className="feedback-panel quiz-panel" aria-labelledby="quiz-title">
        <h2 id="quiz-title" ref={headingRef} tabIndex={-1}>
          Você acertou {correctCount} de {questions.length} ({percent}%)
        </h2>
        {missed.length === 0 ? (
          <p>Sem erros. Parabéns!</p>
        ) : (
          <div className="quiz-review">
            <h3 className="quiz-review__title">Revise o que errou</h3>
            <ol className="quiz-review__list">
              {missed.map(({ item, pick }) => (
                <li className="quiz-review__item" key={item.prompt}>
                  <p className="quiz-review__prompt">{item.prompt}</p>
                  <p>
                    <strong>Sua resposta:</strong>{" "}
                    {pick === null ? "Sem resposta" : item.options[pick]}
                  </p>
                  <p>
                    <strong>Resposta correta:</strong>{" "}
                    {item.options[item.correctIndex]}
                  </p>
                  <div className="quiz-source">
                    <p className="quiz-source__label">Trecho do resumo</p>
                    <blockquote className="quiz-source__evidence">
                      {item.evidence}
                    </blockquote>
                    <SourceLink
                      source={news.find((entry) => entry.id === item.sourceId)}
                    />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className="quiz-actions">
          <button type="button" className="button button--primary" onClick={replay}>
            Refazer
          </button>
          <button
            type="button"
            className="button button--ghost"
            onClick={onNewQuiz}
          >
            Novo quiz
          </button>
          <button type="button" className="button button--ghost" onClick={onClose}>
            Voltar às notícias
          </button>
        </div>
      </section>
    );
  }

  if (!question) {
    return null;
  }

  const revealed = selected !== null;
  const lastQuestion = index + 1 >= questions.length;
  const source = news.find((item) => item.id === question.sourceId);

  return (
    <section className="feedback-panel quiz-panel" aria-labelledby="quiz-title">
      <p className="quiz-progress">
        Pergunta {index + 1} de {questions.length}
      </p>
      <h2 id="quiz-title" ref={headingRef} tabIndex={-1}>
        {question.prompt}
      </h2>
      <div className="quiz-options" role="group" aria-label="Alternativas">
        {question.options.map((option, optionIndex) => {
          const chosen = selected === optionIndex;
          const correct = optionIndex === question.correctIndex;
          let className = "quiz-option";
          let badge: { icon: string; text: string } | null = null;

          if (revealed && correct) {
            className += " quiz-option--correct";
            badge = {
              icon: "✓",
              text: chosen ? "Correta, sua resposta" : "Correta",
            };
          }

          if (revealed && chosen && !correct) {
            className += " quiz-option--wrong";
            badge = { icon: "✗", text: "Sua resposta, incorreta" };
          }

          // aria-disabled, e não disabled: o botão clicado mantém o foco.
          return (
            <button
              key={option}
              type="button"
              className={className}
              aria-disabled={revealed}
              aria-keyshortcuts={String(optionIndex + 1)}
              onClick={() => choose(optionIndex)}
            >
              <span className="quiz-option__number" aria-hidden="true">
                {optionIndex + 1}
              </span>
              <span className="quiz-option__text">{option}</span>
              {badge && (
                <span className="quiz-option__badge">
                  <span aria-hidden="true">{badge.icon}</span> {badge.text}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="quiz-hint">Atalhos: 1 a 4 escolhem, Enter avança.</p>
      {revealed && (
        <p role="status">
          {selected === question.correctIndex
            ? "Resposta certa."
            : "A alternativa certa está destacada."}
        </p>
      )}
      {revealed && (
        <div className="quiz-source">
          <p className="quiz-source__label">Trecho do resumo</p>
          <blockquote className="quiz-source__evidence">
            {question.evidence}
          </blockquote>
          <SourceLink source={source} />
        </div>
      )}
      <div className="quiz-actions">
        <button
          type="button"
          className="button button--primary"
          disabled={!revealed}
          onClick={showNext}
        >
          {lastQuestion ? "Ver resultado" : "Próxima"}
        </button>
        <button type="button" className="button button--ghost" onClick={onClose}>
          Voltar às notícias
        </button>
      </div>
    </section>
  );
}

export default function QuizPanel({
  news,
  quiz,
  onRetry,
  onNewQuiz,
  onCancel,
  onClose,
  onRefreshNews,
}: {
  news: News[];
  quiz: QuizState;
  onRetry: () => void;
  // Gera perguntas novas, diferentes das que acabaram de ser feitas.
  onNewQuiz: () => void;
  // Cancela a montagem e volta às notícias.
  onCancel: () => void;
  onClose: () => void;
  // Busca as notícias de novo quando o servidor perdeu o texto delas.
  onRefreshNews: () => void;
}) {
  if (quiz.phase === "loading") {
    return <QuizLoading ahead={quiz.ahead} onCancel={onCancel} />;
  }

  if (quiz.phase === "error") {
    return (
      <QuizFailure
        message={quiz.message}
        expired={quiz.expired}
        onRetry={onRetry}
        onRefreshNews={onRefreshNews}
        onClose={onClose}
      />
    );
  }

  if (quiz.phase === "ready") {
    return (
      <QuizSession
        // Um quiz novo (nova tentativa) recomeça do zero.
        key={quiz.questions.map((item) => item.prompt).join("|")}
        news={news}
        initialQuestions={quiz.questions}
        onNewQuiz={onNewQuiz}
        onClose={onClose}
      />
    );
  }

  return null;
}
