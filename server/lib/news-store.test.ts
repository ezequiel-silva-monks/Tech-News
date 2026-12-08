import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { News } from "../../shared/types.ts";
import {
  NEWS_STORE_TTL_MS,
  recallNews,
  rememberNews,
} from "./news-store.ts";

function makeNews(id: string): News {
  return {
    id,
    title: `Título ${id}`,
    subtitle: null,
    keywords: [],
    paragraphs: ["Contexto", null, null],
    date: "2026-11-30T21:37:00.000Z",
    sourceUrl: "https://example.com/noticia",
    sourceName: "Fonte",
    imageUrl: null,
    hasSourceText: true,
  };
}

describe("news-store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("devolve as notícias guardadas na ordem dos ids", () => {
    rememberNews(makeNews("ordem-1"));
    rememberNews(makeNews("ordem-2"));

    const found = recallNews(["ordem-2", "ordem-1"]);

    expect(found?.map((item) => item.id)).toEqual(["ordem-2", "ordem-1"]);
  });

  it("devolve null quando algum id não existe", () => {
    rememberNews(makeNews("existe"));

    expect(recallNews(["existe", "ausente"])).toBeNull();
  });

  it("expira depois da validade", () => {
    rememberNews(makeNews("expira"));

    vi.advanceTimersByTime(NEWS_STORE_TTL_MS - 1);
    expect(recallNews(["expira"])).not.toBeNull();

    vi.advanceTimersByTime(2);
    expect(recallNews(["expira"])).toBeNull();
  });

  it("guardar de novo renova a validade", () => {
    rememberNews(makeNews("renova"));

    vi.advanceTimersByTime(NEWS_STORE_TTL_MS - 1000);
    rememberNews(makeNews("renova"));
    vi.advanceTimersByTime(2000);

    expect(recallNews(["renova"])).not.toBeNull();
  });
});
