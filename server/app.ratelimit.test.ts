import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "./app.ts";

vi.mock("./config.ts", () => ({
  PORT: 0,
  ORIGIN: "http://127.0.0.1:5173",
  MODEL: "modelo-de-teste",
  OLLAMA_URL: "http://ollama.mock",
  GNEWS_URL: "https://gnews.mock",
  LANGUAGE: "pt",
  GNEWS_KEY: "teste",
}));

let server: Server;
let base = "";

beforeAll(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("limite de requisições", () => {
  it("responde 429 em JSON com o campo error", async () => {
    // Sem parâmetros, /api/news responde 400 sem usar a rede.
    for (let call = 0; call < 30; call += 1) {
      const response = await fetch(`${base}/api/news`);

      expect(response.status).toBe(400);
    }

    const limited = await fetch(`${base}/api/news`);

    expect(limited.status).toBe(429);
    expect(limited.headers.get("content-type")).toMatch(/application\/json/);

    const body = (await limited.json()) as { error: string };

    expect(body.error).toMatch(/Muitas requisições/);
  });

  it("o proxy de imagem tem limite próprio de 60 por minuto", async () => {
    // O teste anterior esgotou o limite geral: se o proxy contasse nele, já
    // responderia 429. Sem URL, o proxy responde 400 sem usar a rede.
    for (let call = 0; call < 60; call += 1) {
      const response = await fetch(`${base}/api/image-proxy`);

      expect(response.status).toBe(400);
    }

    const limited = await fetch(`${base}/api/image-proxy`);

    expect(limited.status).toBe(429);
    expect(limited.headers.get("content-type")).toMatch(/application\/json/);

    const body = (await limited.json()) as { error: string };

    expect(body.error).toMatch(/Muitas imagens/);
  });
});
