import { useRef, useCallback, useEffect } from "react";
import type { RawPaperData, NormalizedPaperData, NormalizationConfig } from "@/lib/normalizePaperData";
import { normalizePaperData } from "@/lib/normalizePaperData";
import type { NormalizationRequest } from "@/workers/normalization.worker";

/** Minimum batch size to justify spinning up the worker. */
const WORKER_THRESHOLD = 10;

/**
 * How long a Worker request may go unanswered before the Worker is treated as
 * stuck: a fixed allowance, plus a per-record allowance for every record the
 * Worker must finish first. A Worker handles one message at a time, in order,
 * so that is this request's records and those of every request still pending
 * ahead of it on the same Worker.
 *
 * Measured on the production Worker bundle (NORMALIZATION-WORKER-LIFECYCLE-001A,
 * Chromium 145 and Node 26 on one desktop): about 0.16 ms per record with empty
 * keyword and synonym pools, 1.6 ms with typical pools, 7 ms with 1,000 pool
 * keywords and 19 ms with 3,000. The per-record allowance is about five times
 * the largest of those, for slower devices; the fixed one also covers loading
 * the Worker script. Imports have no record cap (a PubMed run can carry 9,999
 * PMIDs, a file any number of records), so the deadline grows with the batch
 * rather than capping it: a fixed deadline would cut off a large import that is
 * still progressing. The cost is that a Worker that goes silent on a very large
 * batch is noticed late. Timers are not exact in a hidden or frozen tab, so this
 * bounds the wait; it is not a precise time.
 */
export const NORMALIZATION_TIMEOUT_BASE_MS = 60_000;
export const NORMALIZATION_TIMEOUT_PER_RECORD_MS = 100;

/** The deadline, in ms from posting, of a request with `queuedRecords` ahead of and including it. */
export function normalizationDeadlineMs(queuedRecords: number): number {
  return NORMALIZATION_TIMEOUT_BASE_MS + NORMALIZATION_TIMEOUT_PER_RECORD_MS * queuedRecords;
}

/** Why a Worker request failed. */
export type NormalizationFailure =
  /** The Worker could not be created, or reported an error: its script did not load, or it threw. */
  | "worker-failed"
  /** No reply before the deadline. */
  | "worker-timeout"
  /** A reply could not be read (`messageerror`), or did not answer a pending request correctly. */
  | "invalid-reply"
  /** The request could not be posted; nothing reached the Worker. */
  | "post-failed"
  /** The component that owned the Worker unmounted. */
  | "closed";

const RETRY = "You can try the import again; if it keeps failing, refresh the page.";

/**
 * What the importers show in their "Normalization failed" toast. Never the
 * Worker's own error text, which can quote record or pool contents.
 */
const MESSAGES: Record<NormalizationFailure, string> = {
  "worker-failed": `Paper normalization could not complete. ${RETRY}`,
  "invalid-reply": `Paper normalization could not complete. ${RETRY}`,
  "post-failed": `Paper normalization could not start. ${RETRY}`,
  "worker-timeout": `Paper normalization did not finish in time. ${RETRY}`,
  closed: "Paper normalization stopped because the page that started it was closed. You can start the import again.",
};

export class NormalizationWorkerError extends Error {
  readonly failure: NormalizationFailure;

  constructor(failure: NormalizationFailure) {
    super(MESSAGES[failure]);
    this.name = "NormalizationWorkerError";
    this.failure = failure;
  }
}

interface PendingRequest {
  resolve: (results: NormalizedPaperData[]) => void;
  reject: (error: NormalizationWorkerError) => void;
  /** Records posted; the reply must carry exactly this many results. */
  records: number;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * One Worker instance and the requests posted to it. Its handlers and timers
 * close over the generation, not over whichever Worker the hook holds now, so
 * once it is retired nothing it delivers can settle, time out or retire a
 * request of its replacement.
 */
interface WorkerGeneration {
  readonly worker: Worker;
  readonly pending: Map<number, PendingRequest>;
  retired: boolean;
}

interface WorkerOwner {
  /** False once the owning component has unmounted; a StrictMode effect re-run sets it again. */
  active: boolean;
  /** The Worker in use, if any. A retired generation is never reused. */
  current: WorkerGeneration | null;
  /** Request ids are never reused, across generations. */
  nextId: number;
}

/**
 * The error handler a retired Worker keeps. An error the Worker had already
 * thrown can still be dispatched at the Worker object after `terminate()`
 * (Chromium does, as the HTML Standard asks). With no handler, the browser
 * would report its message, which can quote record or pool contents, at
 * `window` and in its console. This handler only cancels the event: it logs
 * nothing, settles nothing and starts nothing. It is defined once, here, so it
 * holds no hook, request or Worker state.
 */
function cancelRetiredWorkerError(event: Event): void {
  event.preventDefault();
}

/**
 * Stop a generation for good: detach its message handlers and leave an error
 * handler that only cancels the event, so the browser does not report an error
 * that reaches the Worker afterwards (one from a request queued behind the
 * failure, or one queued as the page closes). Then reject and unschedule every
 * request still pending on it, and terminate the Worker. Idempotent. A later
 * request starts a fresh Worker; nothing is retried automatically.
 */
function retire(owner: WorkerOwner, generation: WorkerGeneration, error: NormalizationWorkerError): void {
  if (generation.retired) return;
  generation.retired = true;
  if (owner.current === generation) owner.current = null;
  const { worker } = generation;
  worker.onmessage = null;
  worker.onerror = cancelRetiredWorkerError;
  worker.onmessageerror = null;
  const requests = [...generation.pending.values()];
  generation.pending.clear();
  for (const request of requests) {
    clearTimeout(request.timer);
    request.reject(error);
  }
  try {
    worker.terminate();
  } catch {
    // Nothing else to release: the message handlers are detached, the error handler only cancels, and every request is settled.
  }
}

/** Retire a generation that failed, saying why in the console (never the Worker's own error text). */
function fail(owner: WorkerOwner, generation: WorkerGeneration, failure: NormalizationFailure, reason: string): void {
  if (generation.retired) return;
  console.error(
    `[NormalizationWorker] ${reason}; the Worker was stopped and ${generation.pending.size} pending request(s) were rejected.`,
  );
  retire(owner, generation, new NormalizationWorkerError(failure));
}

/**
 * A reply's results: one object, not null and not an array, per posted record.
 * Each position is read by index, so a hole fails like a missing record. Their
 * content is the Worker's.
 */
function isResultList(value: unknown, records: number): value is NormalizedPaperData[] {
  if (!Array.isArray(value) || value.length !== records) return false;
  for (let index = 0; index < records; index++) {
    const item: unknown = value[index];
    if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
  }
  return true;
}

/**
 * The Worker only ever answers a request it was sent, once, with one result
 * per record. Anything else is a protocol violation that retires the
 * generation: an unattributable message, an id that is not pending (unknown,
 * already settled, or a duplicate), or results of the wrong shape or count.
 */
function handleReply(owner: WorkerOwner, generation: WorkerGeneration, data: unknown): void {
  if (generation.retired) return;
  const id = typeof data === "object" && data !== null ? (data as { id?: unknown }).id : undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    fail(owner, generation, "invalid-reply", "the Worker sent a reply without a request id");
    return;
  }
  const request = generation.pending.get(id);
  if (!request) {
    fail(owner, generation, "invalid-reply", "the Worker answered a request that is not pending");
    return;
  }
  const results = (data as { results?: unknown }).results;
  if (!isResultList(results, request.records)) {
    fail(owner, generation, "invalid-reply", "the Worker sent results that do not match the request");
    return;
  }
  generation.pending.delete(id);
  clearTimeout(request.timer);
  request.resolve(results);
}

/**
 * A module script that fails to load fires a plain `Event`; an uncaught
 * exception inside the Worker fires an `ErrorEvent`, whose message is not
 * logged because it can quote record or pool contents.
 */
function describeError(event: unknown): string {
  return typeof ErrorEvent !== "undefined" && event instanceof ErrorEvent
    ? "the Worker raised an uncaught error"
    : "the Worker script did not load or could not start";
}

function startGeneration(owner: WorkerOwner): WorkerGeneration {
  let worker: Worker;
  try {
    worker = new Worker(new URL("../workers/normalization.worker.ts", import.meta.url), { type: "module" });
  } catch {
    console.error("[NormalizationWorker] the Worker could not be created; the request was rejected.");
    throw new NormalizationWorkerError("worker-failed");
  }
  const generation: WorkerGeneration = { worker, pending: new Map(), retired: false };
  worker.onmessage = (event: MessageEvent<unknown>) => handleReply(owner, generation, event?.data);
  // Cancelled so that the browser does not also report the Worker's uncaught
  // error as one of the page's own (at `window` and in its console): its message
  // can quote record or pool contents. Other listeners on the Worker still get it.
  // Once the Worker is retired, `retire()` leaves `cancelRetiredWorkerError` in
  // this handler's place, so an error event that arrives later is cancelled too.
  worker.onerror = (event: ErrorEvent | Event) => {
    event.preventDefault();
    fail(owner, generation, "worker-failed", describeError(event));
  };
  worker.onmessageerror = () =>
    fail(owner, generation, "invalid-reply", "a reply from the Worker could not be read (messageerror)");
  owner.current = generation;
  return generation;
}

/**
 * Normalizes import batches: up to ten records on the main thread, larger
 * batches in a Web Worker created on first use and reused while healthy.
 *
 * Every Worker request settles: with results that answer it, or with a
 * `NormalizationWorkerError` when the Worker fails, replies wrongly, misses its
 * deadline (`normalizationDeadlineMs`) or is closed by unmount. A failure or
 * timeout retires that Worker and rejects every request pending on it; the next
 * request starts a fresh one. A request that cannot be posted fails alone, and
 * the Worker, which never saw it, stays in use.
 */
export function useNormalizationWorker() {
  const ownerRef = useRef<WorkerOwner | null>(null);
  if (ownerRef.current === null) ownerRef.current = { active: true, current: null, nextId: 0 };

  useEffect(() => {
    const owner = ownerRef.current!;
    owner.active = true;
    return () => {
      owner.active = false;
      if (owner.current) retire(owner, owner.current, new NormalizationWorkerError("closed"));
    };
  }, []);

  const normalize = useCallback(
    async (papers: RawPaperData[], config: NormalizationConfig): Promise<NormalizedPaperData[]> => {
      if (papers.length <= WORKER_THRESHOLD) {
        return papers.map((raw) => normalizePaperData(raw, config));
      }

      const owner = ownerRef.current!;
      // A callback kept past unmount must not start a Worker nothing would terminate.
      if (!owner.active) throw new NormalizationWorkerError("closed");
      const generation = owner.current ?? startGeneration(owner);
      const id = owner.nextId++;

      return new Promise<NormalizedPaperData[]>((resolve, reject) => {
        let queued = papers.length;
        for (const request of generation.pending.values()) queued += request.records;
        const deadline = normalizationDeadlineMs(queued);
        const timer = setTimeout(() => {
          if (generation.pending.has(id)) {
            fail(owner, generation, "worker-timeout", `the Worker did not reply within ${Math.round(deadline / 1000)} s`);
          }
        }, deadline);
        generation.pending.set(id, { resolve, reject, records: papers.length, timer });

        const message: NormalizationRequest = { id, papers, config };
        try {
          generation.worker.postMessage(message);
        } catch {
          // A message that cannot be cloned throws before it is queued, so the
          // Worker never saw it: only this request fails, and the Worker stays.
          generation.pending.delete(id);
          clearTimeout(timer);
          console.error("[NormalizationWorker] a request could not be posted to the Worker; it was rejected and the Worker was kept.");
          reject(new NormalizationWorkerError("post-failed"));
        }
      });
    },
    [],
  );

  return { normalize };
}
