import { describe, expect, it } from "vitest";
import {
  createGenerationQueue,
  type GenerationSlot,
} from "./generation-queue.ts";

function acquired(slot: GenerationSlot): () => void {
  if (slot.status !== "acquired") {
    throw new Error(`esperava acquired, veio ${slot.status}`);
  }

  return slot.release;
}

// Deixa as promessas pendentes resolverem antes de conferir o estado.
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("generation-queue", () => {
  it("entrega a vez na hora quando está livre", async () => {
    const queue = createGenerationQueue();
    const slot = await queue.acquire(new AbortController().signal);

    expect(slot.status).toBe("acquired");
    expect(queue.busy).toBe(true);
  });

  it("faz o segundo pedido esperar até o primeiro soltar", async () => {
    const queue = createGenerationQueue();
    const releaseFirst = acquired(
      await queue.acquire(new AbortController().signal),
    );

    let secondStatus: string | undefined;
    const second = queue
      .acquire(new AbortController().signal)
      .then((slot) => {
        secondStatus = slot.status;
        return slot;
      });

    await tick();
    expect(secondStatus).toBeUndefined();
    expect(queue.waiting).toBe(1);

    releaseFirst();

    expect((await second).status).toBe("acquired");
    expect(queue.waiting).toBe(0);
    expect(queue.busy).toBe(true);
  });

  it("segue a ordem de chegada", async () => {
    const queue = createGenerationQueue();
    const releaseFirst = acquired(
      await queue.acquire(new AbortController().signal),
    );
    const order: string[] = [];

    const second = queue.acquire(new AbortController().signal).then((slot) => {
      order.push("segundo");
      return acquired(slot);
    });
    const third = queue.acquire(new AbortController().signal).then((slot) => {
      order.push("terceiro");
      return acquired(slot);
    });

    releaseFirst();
    const releaseSecond = await second;

    await tick();
    expect(order).toEqual(["segundo"]);

    releaseSecond();
    const releaseThird = await third;

    expect(order).toEqual(["segundo", "terceiro"]);

    releaseThird();
    expect(queue.busy).toBe(false);
  });

  it("tira da fila o pedido cancelado e não trava o seguinte", async () => {
    const queue = createGenerationQueue();
    const releaseFirst = acquired(
      await queue.acquire(new AbortController().signal),
    );

    const cancelled = new AbortController();
    const cancelledSlot = queue.acquire(cancelled.signal);
    const nextSlot = queue.acquire(new AbortController().signal);

    expect(queue.waiting).toBe(2);

    cancelled.abort();

    expect((await cancelledSlot).status).toBe("aborted");
    expect(queue.waiting).toBe(1);

    releaseFirst();

    expect((await nextSlot).status).toBe("acquired");
  });

  it("não deixa soltar duas vezes liberar a vez de outro", async () => {
    const queue = createGenerationQueue();
    const releaseFirst = acquired(
      await queue.acquire(new AbortController().signal),
    );

    const second = queue.acquire(new AbortController().signal);
    const third = queue.acquire(new AbortController().signal);

    releaseFirst();

    const releaseSecond = acquired(await second);

    // Soltar de novo a vez do primeiro não pode passar a vez ao terceiro.
    releaseFirst();
    await tick();

    expect(queue.busy).toBe(true);
    expect(queue.waiting).toBe(1);

    releaseSecond();

    expect((await third).status).toBe("acquired");
  });

  it("devolve full quando a fila está cheia", async () => {
    const queue = createGenerationQueue(2);

    acquired(await queue.acquire(new AbortController().signal));

    void queue.acquire(new AbortController().signal);
    void queue.acquire(new AbortController().signal);

    const slot = await queue.acquire(new AbortController().signal);

    expect(slot.status).toBe("full");
    expect(queue.waiting).toBe(2);
  });

  it("devolve aborted quando o sinal já chegou abortado", async () => {
    const queue = createGenerationQueue();
    const controller = new AbortController();

    controller.abort();

    expect((await queue.acquire(controller.signal)).status).toBe("aborted");
    expect(queue.busy).toBe(false);
  });

  it("volta a ficar livre quando ninguém espera", async () => {
    const queue = createGenerationQueue();
    const release = acquired(
      await queue.acquire(new AbortController().signal),
    );

    release();

    expect(queue.busy).toBe(false);
    expect(
      (await queue.acquire(new AbortController().signal)).status,
    ).toBe("acquired");
  });
});

describe("generation-queue: posição", () => {
  it("informa quantas gerações há na frente e atualiza quando andam", async () => {
    const queue = createGenerationQueue();
    const releaseFirst = acquired(
      await queue.acquire(new AbortController().signal),
    );

    const secondPositions: number[] = [];
    const thirdPositions: number[] = [];
    const second = queue.acquire(new AbortController().signal, (ahead) =>
      secondPositions.push(ahead),
    );
    const third = queue.acquire(new AbortController().signal, (ahead) =>
      thirdPositions.push(ahead),
    );

    expect(secondPositions).toEqual([1]);
    expect(thirdPositions).toEqual([2]);

    releaseFirst();

    const releaseSecond = acquired(await second);

    // A segunda começou; a terceira passa a ter só a segunda na frente.
    expect(secondPositions).toEqual([1, 0]);
    expect(thirdPositions).toEqual([2, 1]);

    releaseSecond();
    acquired(await third)();

    expect(thirdPositions).toEqual([2, 1, 0]);
  });

  it("atualiza quem espera quando alguém da frente cancela", async () => {
    const queue = createGenerationQueue();
    const releaseFirst = acquired(
      await queue.acquire(new AbortController().signal),
    );
    const leaving = new AbortController();

    void queue.acquire(leaving.signal);

    const positions: number[] = [];
    const waiting = queue.acquire(new AbortController().signal, (ahead) =>
      positions.push(ahead),
    );

    expect(positions).toEqual([2]);

    leaving.abort();
    await tick();

    expect(positions).toEqual([2, 1]);

    releaseFirst();
    acquired(await waiting)();
  });

  it("não chama onPosition quando a vez vem na hora", async () => {
    const queue = createGenerationQueue();
    const calls: number[] = [];

    acquired(
      await queue.acquire(new AbortController().signal, (ahead) =>
        calls.push(ahead),
      ),
    )();

    expect(calls).toEqual([]);
  });
});
