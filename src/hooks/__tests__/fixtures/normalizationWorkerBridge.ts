import { vi } from "vitest";

/**
 * Runs the committed normalization Worker module (`src/workers/normalization.worker.ts`)
 * in-process, behind a `Worker` stand-in, for tests of `useNormalizationWorker` and
 * the importers that use it.
 *
 * Messages cross with `structuredClone` in both directions: the algorithm a real
 * `postMessage` applies. So whatever a request or a response holds that a real
 * Worker boundary would drop or change is dropped or changed here too. Replies
 * arrive asynchronously, as from a real Worker, and stop once it is terminated.
 *
 * A test can script how the next Workers behave (`scriptWorkers`): healthy, a
 * script that does not load, silent, or answering with one result too few.
 */

/** How one bridge Worker behaves. */
export type BridgeWorkerMode =
  /** Runs the committed Worker module and answers every request. */
  | "healthy"
  /** Its script does not load, as for a deleted asset: one `error` event (a plain `Event`); requests are dropped. */
  | "missing-script"
  /** Receives requests and never answers. */
  | "silent"
  /** Answers each request with its last result missing. */
  | "short-reply";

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
  /** How many of them it terminated. */
  workersTerminated: () => number;
  /** Behaviours for the next Workers created, in order, replacing any not yet used; later ones are healthy. */
  scriptWorkers: (...modes: BridgeWorkerMode[]) => void;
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
  const scripted: BridgeWorkerMode[] = [];
  let created = 0;
  let terminated = 0;

  class BridgeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onmessageerror: ((event: unknown) => void) | null = null;
    private readonly mode: BridgeWorkerMode;
    private terminated = false;

    constructor() {
      created += 1;
      this.mode = scripted.shift() ?? "healthy";
      if (this.mode === "missing-script") {
        setTimeout(() => {
          if (!this.terminated) this.onerror?.(new Event("error"));
        }, 0);
      }
    }

    postMessage(message: unknown): void {
      const request = structuredClone(message);
      if (this.mode === "missing-script") return;
      requests.push(request);
      if (this.mode === "silent") return;
      setTimeout(() => {
        const scope: WorkerScope = {
          onmessage: handler,
          postMessage: (reply: unknown) => {
            const response = structuredClone(reply) as { results?: unknown[] };
            if (this.mode === "short-reply" && Array.isArray(response.results)) response.results.pop();
            responses.push(response);
            setTimeout(() => {
              if (!this.terminated) this.onmessage?.({ data: response });
            }, 0);
          },
        };
        void withSelf(scope, () => handler({ data: request }));
      }, 0);
    }

    terminate(): void {
      if (this.terminated) return;
      this.terminated = true;
      terminated += 1;
    }
  }

  vi.stubGlobal("Worker", BridgeWorker);
  return {
    requests,
    responses,
    workersCreated: () => created,
    workersTerminated: () => terminated,
    scriptWorkers: (...modes) => {
      scripted.splice(0, scripted.length, ...modes);
    },
  };
}
