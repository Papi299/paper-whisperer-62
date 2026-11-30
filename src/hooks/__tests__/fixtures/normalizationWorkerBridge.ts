import { vi } from "vitest";

/**
 * Runs the committed normalization Worker module (`src/workers/normalization.worker.ts`)
 * in-process, behind a `Worker` stand-in, for tests of `useNormalizationWorker` and
 * the importers that use it.
 *
 * Messages cross with `structuredClone` in both directions: the algorithm a real
 * `postMessage` applies. So whatever a request or a response holds that a real
 * Worker boundary would drop or change is dropped or changed here too. Replies
 * arrive asynchronously, as from a real Worker.
 */

type WorkerScope = {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: (message: unknown) => void;
};

/** Run `fn` with the global `self` replaced, as inside a Worker. */
async function withSelf<T>(scope: WorkerScope, fn: () => T | Promise<T>): Promise<T> {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "self");
  Object.defineProperty(globalThis, "self", { value: scope, configurable: true, writable: true });
  try {
    return await fn();
  } finally {
    if (previous) Object.defineProperty(globalThis, "self", previous);
    else delete (globalThis as { self?: unknown }).self;
  }
}

export interface NormalizationWorkerBridge {
  /** Each request as the Worker received it, after the clone. */
  requests: unknown[];
  /** Each response as the page received it, after the clone. */
  responses: unknown[];
  /** How many Worker instances the code under test created. */
  workersCreated: () => number;
}

/**
 * Load the Worker module and stub the global `Worker` with the bridge. Call once
 * per test file, before rendering the hook; `vi.unstubAllGlobals` removes it.
 */
export async function installNormalizationWorkerBridge(): Promise<NormalizationWorkerBridge> {
  const loader: WorkerScope = { onmessage: null, postMessage: () => undefined };
  await withSelf(loader, () => import("@/workers/normalization.worker"));
  const registered = loader.onmessage;
  if (!registered) throw new Error("the normalization worker registered no message handler");
  const handler: (event: { data: unknown }) => void = registered;

  const requests: unknown[] = [];
  const responses: unknown[] = [];
  let created = 0;

  class BridgeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;

    constructor() {
      created += 1;
    }

    postMessage(message: unknown): void {
      const request = structuredClone(message);
      requests.push(request);
      setTimeout(() => {
        const scope: WorkerScope = {
          onmessage: handler,
          postMessage: (reply: unknown) => {
            const response = structuredClone(reply);
            responses.push(response);
            setTimeout(() => this.onmessage?.({ data: response }), 0);
          },
        };
        void withSelf(scope, () => handler({ data: request }));
      }, 0);
    }

    terminate(): void {}
  }

  vi.stubGlobal("Worker", BridgeWorker);
  return { requests, responses, workersCreated: () => created };
}
