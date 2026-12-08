import { createHash } from "node:crypto";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { clampQuizQuestionCount, quizQuestionLimits } from "../shared/quiz.ts";
import type { News, NewsSummary, QuizQuestion } from "../shared/types.ts";
import { LANGUAGE, MODEL, ORIGIN } from "./config.ts";
import {
  errorDetails,
  itemErrorMessage,
  publicError,
  quizPublicError,
} from "./lib/errors.ts";
import {
  GENERATION_BUSY_MESSAGE,
  generationQueue,
} from "./lib/generation-queue.ts";
import { joinQuizJob, QUIZ_CACHE_TTL } from "./lib/quiz-jobs.ts";
import { getCached, setCached } from "./lib/memory-cache.ts";
import { recallNews, rememberNews } from "./lib/news-store.ts";
import { plainText, safeUrl } from "./lib/security.ts";
import { beginSse, replayCachedNews, writeEvent } from "./lib/sse.ts";
import { newsQuerySchema, quizRequestSchema, summarySchema } from "./schemas.ts";
import { getArticles } from "./services/gnews.ts";
import {
  fetchImageAsJpeg,
  parseImageTarget,
} from "./services/image-proxy.ts";
import {
  checkOllama,
  PROMPT_HASH,
  summarize,
} from "./services/ollama.ts";
import { buildQuizCacheKey, createQuiz } from "./services/quiz.ts";
import {
  buildSummaryKey,
  deleteSummary,
  getSummary,
  setSummary,
  SUMMARY_TTL_MS,
} from "./summary-cache.ts";

export const app = express();

app.disable("x-powered-by");

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (origin && origin !== ORIGIN) {
    res.status(403).json({ error: "Origem não permitida." });
    return;
  }

  next();
});

app.use(cors({ origin: ORIGIN }));

// O PDF pede uma imagem por notícia; esses pedidos têm limite próprio para
// não esgotar o limite geral (nem o do quiz).
app.use(
  "/api/image-proxy",
  rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      error:
        "Muitas imagens pedidas em pouco tempo. " +
        "Aguarde um minuto e tente novamente.",
    },
  }),
);

app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    limit: 30,
    // O proxy de imagem tem o próprio limite, acima.
    skip: (req) => req.path.startsWith("/image-proxy"),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    // JSON, para a tela exibir o aviso em vez de "backend desligado".
    message: {
      error:
        "Muitas requisições em pouco tempo. " +
        "Aguarde um minuto e tente novamente.",
    },
  }),
);

function articleId(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

// Resposta quando a fila de gerações já está cheia.
const generationBusy = { error: GENERATION_BUSY_MESSAGE };

async function streamQuizForNews(
  res: express.Response,
  news: News[],
  quizCount: number,
  signal: AbortSignal,
): Promise<void> {
  if (
    quizCount <= 0 ||
    news.length === 0 ||
    signal.aborted ||
    res.writableEnded
  ) {
    return;
  }

  const target = clampQuizQuestionCount(quizCount, news.length);
  const quizCacheKey = buildQuizCacheKey(news, target);
  const cachedQuiz = getCached<QuizQuestion[]>(quizCacheKey);

  if (cachedQuiz) {
    writeEvent(res, "quiz", { questions: cachedQuiz });
    return;
  }

  writeEvent(res, "stage", { stage: "quiz" });

  try {
    const questions = await createQuiz(news, target, signal);

    if (signal.aborted || res.writableEnded) return;

    setCached(quizCacheKey, questions, QUIZ_CACHE_TTL);
    writeEvent(res, "quiz", { questions });
  } catch (error) {
    if (signal.aborted || res.writableEnded) return;

    console.error("[GET /api/news:quiz]", errorDetails(error));
    writeEvent(res, "quiz-error", {
      message: quizPublicError(error).message,
    });
  }
}

app.get("/api/news", async (req, res) => {
  const query = newsQuerySchema.safeParse(req.query);

  if (!query.success) {
    res.status(400).json({
      error:
        "Informe uma categoria válida e uma quantidade entre 1 e 10.",
    });
    return;
  }

  const { category, count, quizCount } = query.data;

  const listKey =
    `list:${MODEL}:${PROMPT_HASH}:${LANGUAGE}:${category}:${count}`;

  const cached = getCached<News[]>(listKey);

  if (cached) {
    // Renova a validade das notícias que o quiz pode usar.
    for (const item of cached) rememberNews(item);

    const needsQuiz = quizCount > 0 && cached.length > 0;
    const cachedQuiz = needsQuiz
      ? getCached<QuizQuestion[]>(
          buildQuizCacheKey(
            cached,
            clampQuizQuestionCount(quizCount, cached.length),
          ),
        )
      : undefined;

    if (!needsQuiz || cachedQuiz) {
      try {
        replayCachedNews(res, cached, count, cachedQuiz);
      } catch (error) {
        console.error("[GET /api/news]", errorDetails(error));

        if (!res.headersSent) {
          res.status(502).json({
            error: "Não foi possível preparar as notícias.",
          });
        } else if (!res.writableEnded) {
          res.end();
        }
      }

      return;
    }
  }

  // O abort e o listener nascem antes da espera: cancelar a tela
  // também tira este pedido da fila.
  const clientAbort = new AbortController();
  let streamClosed = false;
  let release: (() => void) | undefined;

  const onClose = () => {
    if (!streamClosed) {
      clientAbort.abort();
      release?.();
    }
  };

  res.on("close", onClose);

  try {
    const slot = await generationQueue.acquire(clientAbort.signal);

    if (slot.status === "aborted") return;

    if (slot.status === "full") {
      streamClosed = true;
      res.status(429).json(generationBusy);
      return;
    }

    release = slot.release;

    if (cached) {
      beginSse(res);
      writeEvent(res, "meta", {
        total: cached.length,
        requested: count,
      });

      for (const item of cached) {
        if (clientAbort.signal.aborted || res.writableEnded) return;

        writeEvent(res, "item", item);
      }

      await streamQuizForNews(res, cached, quizCount, clientAbort.signal);

      if (!clientAbort.signal.aborted && !res.writableEnded) {
        writeEvent(res, "done", {
          delivered: cached.length,
          failed: 0,
        });
        streamClosed = true;
        res.end();
      }

      return;
    }

    const articles = await getArticles(category, clientAbort.signal);

    if (clientAbort.signal.aborted || res.writableEnded) return;

    beginSse(res);

    const selected = articles.slice(0, count);
    const news: News[] = [];
    let failed = 0;

    writeEvent(res, "meta", {
      total: selected.length,
      requested: count,
    });

    for (const article of selected) {
      if (clientAbort.signal.aborted) break;

      const id = articleId(article.url);
      const title = plainText(article.title).slice(0, 500);
      const description = plainText(article.description ?? "");
      const content = plainText(article.content ?? "");
      const sourceName = plainText(article.source.name);

      try {
        const summaryKey = buildSummaryKey(MODEL, PROMPT_HASH, id, {
          title,
          description,
          content,
        });

        const stored = await getSummary<unknown>(summaryKey);
        const parsedStored = summarySchema.safeParse(stored);
        let summary: NewsSummary | undefined;

        if (stored !== undefined && parsedStored.success) {
          summary = parsedStored.data;
        } else if (stored !== undefined) {
          await deleteSummary(summaryKey);
        }

        if (!summary) {
          summary = await summarize(
            title,
            description,
            content,
            clientAbort.signal,
          );

          await setSummary(summaryKey, summary, SUMMARY_TTL_MS);
        }

        if (clientAbort.signal.aborted) break;

        const item: News = {
          ...summary,
          id,
          date: new Date(article.publishedAt).toISOString(),
          sourceUrl: article.url,
          sourceName,
          imageUrl: safeUrl(article.image),
          hasSourceText: Boolean(description || content),
        };

        news.push(item);
        rememberNews(item);
        writeEvent(res, "item", item);
      } catch (error) {
        if (clientAbort.signal.aborted) break;

        failed += 1;
        console.error("[GET /api/news]", errorDetails(error));

        writeEvent(res, "item-error", {
          id,
          title,
          sourceName,
          sourceUrl: article.url,
          message: itemErrorMessage(error),
        });
      }
    }

    await streamQuizForNews(res, news, quizCount, clientAbort.signal);

    if (!clientAbort.signal.aborted && !res.writableEnded) {
      writeEvent(res, "done", {
        delivered: news.length,
        failed,
      });

      if (failed === 0) {
        setCached(listKey, news, 5 * 60_000);
      }

      streamClosed = true;
      res.end();
    }
  } catch (error) {
    if (clientAbort.signal.aborted) return;

    console.error("[GET /api/news]", errorDetails(error));

    if (!res.headersSent) {
      const result = publicError(error);

      streamClosed = true;
      res.status(result.status).json({
        error: result.message,
      });
    } else if (!res.writableEnded) {
      streamClosed = true;
      res.end();
    }
  } finally {
    release?.();
    res.off("close", onClose);
  }
});

app.post(
  "/api/quiz",
  express.json({ limit: "8kb" }),
  async (req, res) => {
    const body = quizRequestSchema.safeParse(req.body);

    if (!body.success) {
      res.status(400).json({
        error:
          "Informe de 1 a 10 notícias e uma quantidade de perguntas válida " +
          "para montar o quiz.",
      });
      return;
    }

    // O texto vem do que o servidor entregou, nunca do cliente.
    const news = recallNews(body.data.ids);

    if (!news) {
      res.status(410).json({
        error:
          "As notícias expiraram no servidor. " +
          "Busque as notícias novamente para fazer o quiz.",
      });
      return;
    }

    const questionCount =
      body.data.questionCount ?? quizQuestionLimits(news.length).default;
    const cacheKey = buildQuizCacheKey(news, questionCount);
    const cached = getCached<QuizQuestion[]>(cacheKey);
    const fresh = body.data.fresh === true;

    // Quiz novo ignora o cache e evita as perguntas que ele guarda.
    if (cached && !fresh) {
      res.json({ questions: cached });
      return;
    }

    // Quem pede o mesmo quiz junto compartilha a geração; o resultado e a
    // posição na fila chegam por eventos.
    beginSse(res);

    const leave = joinQuizJob(
      cacheKey,
      news,
      questionCount,
      (event) => {
        if (res.writableEnded) return;

        writeEvent(res, event.event, event.data);

        if (event.event !== "queue") res.end();
      },
      { fresh, previous: fresh ? (cached ?? []) : [] },
    );

    res.on("close", leave);
  },
);

app.get("/api/image-proxy", async (req, res) => {
  const target = parseImageTarget(req.query);

  if (!target) {
    res.status(400).json({
      error: "Informe uma URL HTTP ou HTTPS pública.",
    });
    return;
  }

  try {
    const jpeg = await fetchImageAsJpeg(target);

    res.status(200);
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Length", String(jpeg.length));
    res.end(jpeg);
  } catch (error) {
    console.error(
      "[GET /api/image-proxy]",
      error instanceof Error ? error.name : "UnknownError",
    );

    if (!res.headersSent) {
      res.status(502).json({
        error: "Não foi possível obter a imagem.",
      });
    }
  }
});

app.get("/api/health", async (_req, res) => {
  const { status, report } = await checkOllama();

  res.status(status).json(report);
});
