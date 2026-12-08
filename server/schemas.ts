import { z } from "zod";
import { isValidQuizQuestionCount } from "../shared/quiz.ts";
import { safeUrl } from "./lib/security.ts";

export const MAX_NEWS = 10;

export const categorySchema = z.enum(["latest", "headlines"]);

export const newsQuerySchema = z.object({
  category: categorySchema,
  count: z.coerce.number().int().min(1).max(MAX_NEWS),
  quizCount: z.coerce.number().int().min(0).max(MAX_NEWS).default(0),
});

export const articleSchema = z.object({
  title: z.string().min(1),
  description: z.string().nullish(),
  content: z.string().nullish(),
  url: z.string().refine((value) => safeUrl(value) !== null),
  image: z.string().nullish(),
  publishedAt: z.string().datetime({ offset: true }),
  source: z.object({
    name: z.string(),
    url: z.string().optional(),
  }),
});

export type Article = z.infer<typeof articleSchema>;

export const gnewsEnvelopeSchema = z.object({
  articles: z.array(z.unknown()),
});

export const summarySchema = z.object({
  title: z.string().min(1).max(300),
  subtitle: z.string().max(500).nullable(),
  keywords: z.array(z.string().min(1).max(60)).max(4),
  paragraphs: z.tuple([
    z.string().max(1500).nullable(),
    z.string().max(1500).nullable(),
    z.string().max(1500).nullable(),
  ]),
});

export type Summary = z.infer<typeof summarySchema>;

export const ollamaChatSchema = z.object({
  message: z.object({
    content: z.string(),
  }),
  done_reason: z.string().optional(),
});

export const outputFormat = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string" },
    subtitle: { type: ["string", "null"] },
    keywords: {
      type: "array",
      maxItems: 4,
      items: { type: "string" },
    },
    paragraphs: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: { type: ["string", "null"] },
    },
  },
  required: ["title", "subtitle", "keywords", "paragraphs"],
};

export const ollamaTagsSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string().optional(),
        model: z.string().optional(),
      }),
    )
    .optional(),
});

export const imageProxyQuerySchema = z.object({
  url: z.string().min(1).max(2_000),
});

// O id é o sha256 hexadecimal da URL (ver articleId em index.ts).
export const articleIdSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const quizRequestSchema = z
  .object({
    ids: z
      .array(articleIdSchema)
      .min(1)
      .max(MAX_NEWS)
      .refine((ids) => new Set(ids).size === ids.length, "Ids repetidos."),
    questionCount: z.number().int().optional(),
    // Pede perguntas novas, diferentes das do quiz em cache.
    fresh: z.boolean().optional(),
  })
  .refine(
    (body) =>
      body.questionCount === undefined ||
      isValidQuizQuestionCount(body.questionCount, body.ids.length),
    {
      message: "Quantidade de perguntas fora do limite.",
      path: ["questionCount"],
    },
  );

export const quizQuestionSchema = z
  .object({
    prompt: z.string().trim().min(1).max(400),
    sourceIndex: z.number().int().min(1).max(MAX_NEWS),
    evidence: z.string().trim().min(1).max(400),
    options: z.tuple([
      z.string().trim().min(1).max(300),
      z.string().trim().min(1).max(300),
      z.string().trim().min(1).max(300),
      z.string().trim().min(1).max(300),
    ]),
    correctIndex: z.union([
      z.literal(0),
      z.literal(1),
      z.literal(2),
      z.literal(3),
    ]),
  })
  .refine(
    (question) => new Set(question.options).size === 4,
    "As alternativas devem ser diferentes.",
  );

export type QuizModelQuestion = z.infer<typeof quizQuestionSchema>;

// Cada pergunta é validada sozinha: uma inválida não derruba as demais.
export const quizModelSchema = z.object({
  questions: z.array(z.unknown()),
});

export function quizOutputFormat(questionCount: number, itemCount: number) {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      questions: {
        type: "array",
        minItems: questionCount,
        maxItems: questionCount,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            prompt: { type: "string" },
            options: {
              type: "array",
              minItems: 4,
              maxItems: 4,
              items: { type: "string" },
            },
            correctIndex: {
              type: "integer",
              minimum: 0,
              maximum: 3,
            },
            sourceIndex: {
              type: "integer",
              minimum: 1,
              maximum: itemCount,
            },
            evidence: { type: "string" },
          },
          required: [
            "prompt",
            "options",
            "correctIndex",
            "sourceIndex",
            "evidence",
          ],
        },
      },
    },
    required: ["questions"],
  } as const;
}
