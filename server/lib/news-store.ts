import type { News } from "../../shared/types.ts";
import { getCached, setCached } from "./memory-cache.ts";

// Mesma validade dos resumos em disco (SUMMARY_TTL_MS).
export const NEWS_STORE_TTL_MS = 30 * 60_000;

function storeKey(id: string): string {
  return `news:${id}`;
}

// Guarda a notícia entregue ao cliente para o quiz buscar só por id.
export function rememberNews(item: News): void {
  setCached(storeKey(item.id), item, NEWS_STORE_TTL_MS);
}

// Devolve as notícias na ordem dos ids, ou null se alguma não existir
// (expirou ou o servidor reiniciou).
export function recallNews(ids: string[]): News[] | null {
  const found: News[] = [];

  for (const id of ids) {
    const item = getCached<News>(storeKey(id));

    if (!item) return null;

    found.push(item);
  }

  return found;
}
