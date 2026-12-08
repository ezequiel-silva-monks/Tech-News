import { describe, expect, it } from "vitest";
import { ServiceError } from "./http.ts";
import { publicError, quizPublicError } from "./errors.ts";

describe("quizPublicError", () => {
  it("explica o estouro de tempo do Ollama", () => {
    const result = quizPublicError(
      new DOMException("The operation timed out.", "TimeoutError"),
    );

    expect(result.status).toBe(504);
    expect(result.message).toMatch(/demorou demais para montar o quiz/);
  });

  it("explica o modelo ausente sem citar um modelo fixo", () => {
    const result = quizPublicError(new ServiceError("ollama", 404));

    expect(result.status).toBe(502);
    expect(result.message).toMatch(/modelo configurado/);
    expect(result.message).not.toMatch(/llama3\.1/);
  });

  it.each([
    new ServiceError("ollama", 500),
    new TypeError("fetch failed"),
    "erro desconhecido",
  ])("fala em quiz nas demais falhas (%s)", (error) => {
    const result = quizPublicError(error);

    expect(result.status).toBe(502);
    expect(result.message).toMatch(/montar o quiz/);
    expect(result.message).not.toMatch(/notícias/);
  });

  it("mantém a mensagem de notícias no publicError", () => {
    expect(publicError(new ServiceError("ollama", 500)).message).toMatch(
      /preparar as notícias/,
    );
  });
});
