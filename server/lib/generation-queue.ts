// Uma geração por vez para não sobrecarregar o Ollama local.
// Quem chega com a vez ocupada espera em fila (FIFO) e sai dela se cancelar.

export type GenerationSlot =
  | { status: "acquired"; release: () => void }
  | { status: "aborted" }
  | { status: "full" };

export const MAX_WAITING_GENERATIONS = 3;

// Mensagem quando a fila de gerações já está cheia.
export const GENERATION_BUSY_MESSAGE =
  "Há muitas gerações na fila. Aguarde e tente novamente.";

type Waiter = {
  grant: () => void;
  onPosition?: (ahead: number) => void;
};

export function createGenerationQueue(
  maxWaiting: number = MAX_WAITING_GENERATIONS,
) {
  let running = false;
  const waiters: Waiter[] = [];

  // Avisa cada espera de quantas gerações há na frente dela: a que está
  // rodando e as que chegaram antes.
  function notifyPositions() {
    waiters.forEach((waiter, index) => {
      waiter.onPosition?.(index + (running ? 1 : 0));
    });
  }

  function makeRelease(): () => void {
    let released = false;

    // Só vale uma vez: soltar de novo não libera a vez de outro.
    return () => {
      if (released) return;

      released = true;
      running = false;

      const next = waiters.shift();

      next?.grant();
      notifyPositions();
    };
  }

  function acquire(
    signal: AbortSignal,
    onPosition?: (ahead: number) => void,
  ): Promise<GenerationSlot> {
    if (signal.aborted) {
      return Promise.resolve({ status: "aborted" });
    }

    if (!running) {
      running = true;

      return Promise.resolve({ status: "acquired", release: makeRelease() });
    }

    if (waiters.length >= maxWaiting) {
      return Promise.resolve({ status: "full" });
    }

    return new Promise<GenerationSlot>((resolve) => {
      const onAbort = () => {
        const position = waiters.indexOf(waiter);

        if (position >= 0) waiters.splice(position, 1);

        resolve({ status: "aborted" });
        notifyPositions();
      };

      const waiter: Waiter = {
        grant: () => {
          signal.removeEventListener("abort", onAbort);
          running = true;
          onPosition?.(0);
          resolve({ status: "acquired", release: makeRelease() });
        },
        onPosition,
      };

      signal.addEventListener("abort", onAbort, { once: true });
      waiters.push(waiter);
      onPosition?.(waiters.length - 1 + (running ? 1 : 0));
    });
  }

  return {
    acquire,
    get waiting() {
      return waiters.length;
    },
    get busy() {
      return running;
    },
  };
}

export const generationQueue = createGenerationQueue();
