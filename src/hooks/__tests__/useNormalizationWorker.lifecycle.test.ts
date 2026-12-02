import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

/**
 * Worker lifecycle of `useNormalizationWorker` (NORMALIZATION-WORKER-LIFECYCLE-001A).
 *
 * A scripted fake stands in for `Worker`: each instance records what it was
 * posted and whether it was terminated, and the test decides what it delivers
 * (a reply, an `error` event, a `messageerror`, or nothing). Fake timers drive
 * the deadline. `normalizePaperData` is replaced by a marker so the
 * main-thread path is visible.
 */

vi.mock("@/lib/normalizePaperData", () => ({
  normalizePaperData: (raw: object) => ({ ...raw, normalizedOn: "main" }),
}));

import {
  NORMALIZATION_TIMEOUT_BASE_MS,
  NORMALIZATION_TIMEOUT_PER_RECORD_MS,
  NormalizationWorkerError,
  normalizationDeadlineMs,
  useNormalizationWorker,
  type NormalizationFailure,
} from "../useNormalizationWorker";
import type { NormalizationConfig, NormalizedPaperData, RawPaperData } from "@/lib/normalizePaperData";

type Posted = { id: number; papers: RawPaperData[]; config: NormalizationConfig };

class FakeWorker {
  static instances: FakeWorker[] = [];
  /** How many of the next constructor calls throw. */
  static constructorFailures = 0;

  readonly url: string;
  readonly options: WorkerOptions | undefined;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly posted: Posted[] = [];
  terminated = false;
  /** How many of the next posts throw, as for a value that cannot be cloned. */
  postFailures = 0;

  constructor(url: URL | string, options?: WorkerOptions) {
    if (FakeWorker.constructorFailures > 0) {
      FakeWorker.constructorFailures -= 1;
      throw new DOMException("The Worker could not be created.", "SecurityError");
    }
    this.url = String(url);
    this.options = options;
    FakeWorker.instances.push(this);
  }

  postMessage(message: Posted): void {
    if (this.postFailures > 0) {
      this.postFailures -= 1;
      // A browser's DataCloneError can describe the value it could not clone,
      // so this one quotes the request's first record.
      throw new DOMException(`${message.papers[0]?.title} could not be cloned`, "DataCloneError");
    }
    this.posted.push(structuredClone(message));
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Deliver `data` as a message from the Worker, to whatever still listens. */
  deliver(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  /** Answer the `index`th request this Worker received, correctly. */
  answer(index = this.posted.length - 1): void {
    const { id } = this.posted[index];
    this.deliver({ id, results: answerFor(this.posted[index]) });
  }

  /** What a module Worker whose script did not load fires: a plain `Event`. */
  scriptMissing(): void {
    this.onerror?.(new Event("error"));
  }

  /** What an uncaught exception inside the Worker fires. */
  uncaught(message: string): void {
    this.onerror?.(new ErrorEvent("error", { message }));
  }

  unreadable(): void {
    this.onmessageerror?.(new MessageEvent("messageerror"));
  }
}

function answerFor(posted: Posted): object[] {
  return posted.papers.map((paper) => ({ ...paper, normalizedOn: "worker" }));
}

const CONFIG: NormalizationConfig = { synonymLookup: {}, poolStudyTypes: [], poolKeywords: [], synonymGroups: [] };

function papers(count: number, label = "Paper"): RawPaperData[] {
  return Array.from({ length: count }, (_, i) => ({
    title: `${label} ${i}`,
    authors: [],
    year: 2024,
    journal: null,
    pmid: null,
    doi: null,
    abstract: null,
    keywords: [],
    mesh_terms: [],
    substances: [],
    study_type: null,
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
  }));
}

type Tracked = { status: "pending" | "resolved" | "rejected"; value?: NormalizedPaperData[]; error?: unknown };

/** Record how a promise settles, with the handlers attached at once. */
function track(promise: Promise<NormalizedPaperData[]>): Tracked {
  const tracked: Tracked = { status: "pending" };
  promise.then(
    (value) => {
      tracked.status = "resolved";
      tracked.value = value;
    },
    (error) => {
      tracked.status = "rejected";
      tracked.error = error;
    },
  );
  return tracked;
}

function failureOf(tracked: Tracked): NormalizationFailure {
  expect(tracked.status).toBe("rejected");
  expect(tracked.error).toBeInstanceOf(NormalizationWorkerError);
  return (tracked.error as NormalizationWorkerError).failure;
}

function titles(tracked: Tracked): string[] {
  return (tracked.value ?? []).map((paper) => paper.title);
}

/** Run promise reactions, then advance the fake clock by `ms`. */
async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function mount() {
  return renderHook(() => useNormalizationWorker());
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  FakeWorker.instances = [];
  FakeWorker.constructorFailures = 0;
  vi.stubGlobal("Worker", FakeWorker);
  vi.useFakeTimers();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  consoleError.mockRestore();
});

describe("healthy execution", () => {
  it("runs 0, 1 and 10 records on the main thread, with no Worker and no timer", async () => {
    const { result } = mount();
    for (const count of [0, 1, 10]) {
      const out = await result.current.normalize(papers(count), CONFIG);
      expect(out).toHaveLength(count);
      expect(out.every((paper) => (paper as { normalizedOn?: string }).normalizedOn === "main")).toBe(true);
    }
    expect(FakeWorker.instances).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("creates a module Worker lazily for the first batch above ten, and leaves no timer once answered", async () => {
    const { result } = mount();
    expect(FakeWorker.instances).toHaveLength(0);

    // Frozen inputs: the hook must not write to what it is given.
    const input = Object.freeze(papers(11).map((paper) => Object.freeze(paper)));
    const config = Object.freeze({ ...CONFIG });
    const call = track(result.current.normalize(input as RawPaperData[], config));

    expect(FakeWorker.instances).toHaveLength(1);
    const [worker] = FakeWorker.instances;
    expect(worker.url).toContain("normalization.worker");
    expect(worker.options).toEqual({ type: "module" });
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0].papers).toEqual(papers(11));
    expect(worker.posted[0].config).toEqual(CONFIG);
    expect(vi.getTimerCount()).toBe(1);

    worker.answer();
    await advance();
    expect(call.status).toBe("resolved");
    expect(titles(call)).toEqual(papers(11).map((paper) => paper.title));
    expect(vi.getTimerCount()).toBe(0);
    expect(worker.terminated).toBe(false);
  });

  it("reuses a healthy Worker for later batches, with a new id for each request", async () => {
    const { result } = mount();
    const ids: number[] = [];
    for (let run = 0; run < 3; run++) {
      const call = track(result.current.normalize(papers(11 + run), CONFIG));
      const [worker] = FakeWorker.instances;
      ids.push(worker.posted[run].id);
      worker.answer(run);
      await advance();
      expect(call.status).toBe("resolved");
      expect(call.value).toHaveLength(11 + run);
    }
    expect(FakeWorker.instances).toHaveLength(1);
    expect(new Set(ids).size).toBe(3);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it("matches concurrent requests to their replies by id, whatever the reply order", async () => {
    const { result } = mount();
    const a = track(result.current.normalize(papers(11, "A"), CONFIG));
    const b = track(result.current.normalize(papers(12, "B"), CONFIG));
    const c = track(result.current.normalize(papers(13, "C"), CONFIG));
    expect(FakeWorker.instances).toHaveLength(1);
    const [worker] = FakeWorker.instances;
    expect(worker.posted).toHaveLength(3);

    worker.answer(1);
    await advance();
    expect([a.status, b.status, c.status]).toEqual(["pending", "resolved", "pending"]);

    worker.answer(2);
    worker.answer(0);
    await advance();
    expect(titles(a)).toEqual(papers(11, "A").map((paper) => paper.title));
    expect(titles(b)).toEqual(papers(12, "B").map((paper) => paper.title));
    expect(titles(c)).toEqual(papers(13, "C").map((paper) => paper.title));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("creating the Worker and posting to it", () => {
  it("a constructor that throws rejects that request; the next request creates a Worker and succeeds", async () => {
    const { result } = mount();
    FakeWorker.constructorFailures = 1;
    const first = track(result.current.normalize(papers(11), CONFIG));
    await advance();
    expect(failureOf(first)).toBe("worker-failed");
    expect(FakeWorker.instances).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    const second = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(1);
    FakeWorker.instances[0].answer();
    await advance();
    expect(second.status).toBe("resolved");
  });

  it("a request that cannot be posted fails alone: nothing of it stays pending and the Worker stays in use", async () => {
    const { result } = mount();
    const kept = track(result.current.normalize(papers(11, "kept"), CONFIG));
    const [worker] = FakeWorker.instances;
    worker.postFailures = 1;
    const unpostable = track(result.current.normalize(papers(12, "unpostable"), CONFIG));
    await advance();

    expect(failureOf(unpostable)).toBe("post-failed");
    expect(kept.status).toBe("pending");
    expect(worker.terminated).toBe(false);
    // Only `kept`'s deadline is left: the failed post's was cleared.
    expect(vi.getTimerCount()).toBe(1);

    worker.answer(0);
    await advance();
    expect(kept.status).toBe("resolved");
    expect(vi.getTimerCount()).toBe(0);

    // A request made after the failed post succeeds on the same Worker.
    const next = track(result.current.normalize(papers(11, "next"), CONFIG));
    worker.answer();
    await advance();
    expect(titles(next)).toEqual(papers(11, "next").map((paper) => paper.title));
    expect(vi.getTimerCount()).toBe(0);

    // Nor is the failed post counted ahead of a later request on the same
    // Worker: that request's deadline is its own 30 records' exactly. Had the
    // 12 unposted records stayed registered, it would be normalizationDeadlineMs(42).
    const later = track(result.current.normalize(papers(30, "later"), CONFIG));
    expect(worker.posted.map((posted) => posted.papers.length)).toEqual([11, 11, 30]);
    await advance(normalizationDeadlineMs(30) - 1);
    expect(later.status).toBe("pending");
    await advance(1);
    expect(failureOf(later)).toBe("worker-timeout");
    expect(FakeWorker.instances).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a Worker that fails is retired", () => {
  const triggers: [string, (worker: FakeWorker) => void, NormalizationFailure][] = [
    ["its script did not load (an error Event)", (worker) => worker.scriptMissing(), "worker-failed"],
    ["it threw (an ErrorEvent)", (worker) => worker.uncaught("Uncaught TypeError"), "worker-failed"],
    ["a reply could not be read (messageerror)", (worker) => worker.unreadable(), "invalid-reply"],
  ];

  it.each(triggers)(
    "%s: every pending request is rejected, the Worker is terminated, and the next request gets a new one",
    async (_label, trigger, failure) => {
      const { result } = mount();
      const a = track(result.current.normalize(papers(11), CONFIG));
      const b = track(result.current.normalize(papers(12), CONFIG));
      const [first] = FakeWorker.instances;

      trigger(first);
      await advance();
      expect(failureOf(a)).toBe(failure);
      expect(failureOf(b)).toBe(failure);
      expect(first.terminated).toBe(true);
      expect([first.onmessage, first.onerror, first.onmessageerror]).toEqual([null, null, null]);
      expect(vi.getTimerCount()).toBe(0);

      const c = track(result.current.normalize(papers(11), CONFIG));
      expect(FakeWorker.instances).toHaveLength(2);
      expect(first.posted).toHaveLength(2); // nothing more went to the failed Worker
      FakeWorker.instances[1].answer();
      await advance();
      expect(c.status).toBe("resolved");
    },
  );

  it("a Worker that fails every time still settles every request, each on a fresh Worker", async () => {
    const { result } = mount();
    for (let run = 0; run < 3; run++) {
      const call = track(result.current.normalize(papers(11), CONFIG));
      expect(FakeWorker.instances).toHaveLength(run + 1);
      FakeWorker.instances[run].scriptMissing();
      await advance();
      expect(failureOf(call)).toBe("worker-failed");
    }
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("what the message and the console carry", () => {
  // Every record of the failing batch has SECRET in its title, and so does any
  // text that the Worker, a reply or a thrown error brings along. The message
  // shown and the console line are the hook's own fixed text.
  const SECRET = "Secret title";
  type Normalize = ReturnType<typeof useNormalizationWorker>["normalize"];
  const secretBatch = () => papers(11, SECRET);

  /** Request `secretBatch()`, which starts the first Worker, then make that Worker misbehave. */
  function onFirstWorker(fault: (worker: FakeWorker) => void) {
    return async (normalize: Normalize): Promise<Tracked> => {
      const call = track(normalize(secretBatch(), CONFIG));
      fault(FakeWorker.instances[0]);
      return call;
    };
  }

  const failures: [string, NormalizationFailure, (normalize: Normalize) => Promise<Tracked>][] = [
    [
      "the Worker cannot be created",
      "worker-failed",
      async (normalize) => {
        FakeWorker.constructorFailures = 1;
        return track(normalize(secretBatch(), CONFIG));
      },
    ],
    [
      "the request cannot be posted, with an error quoting a record",
      "post-failed",
      async (normalize) => {
        // A first batch starts the Worker, so that the failed post is to a live one.
        const first = track(normalize(papers(11), CONFIG));
        FakeWorker.instances[0].answer();
        await advance();
        expect(first.status).toBe("resolved");
        FakeWorker.instances[0].postFailures = 1;
        return track(normalize(secretBatch(), CONFIG));
      },
    ],
    ["its script did not load", "worker-failed", onFirstWorker((worker) => worker.scriptMissing())],
    [
      "it threw, with a message quoting a record",
      "worker-failed",
      onFirstWorker((worker) => worker.uncaught(`Cannot read '${SECRET} 3'`)),
    ],
    ["a reply could not be read (messageerror)", "invalid-reply", onFirstWorker((worker) => worker.unreadable())],
    [
      "a reply without a request id",
      "invalid-reply",
      onFirstWorker((worker) => worker.deliver({ results: answerFor(worker.posted[0]) })),
    ],
    [
      "a reply to a request that is not pending",
      "invalid-reply",
      onFirstWorker((worker) => worker.deliver({ id: worker.posted[0].id + 1000, results: answerFor(worker.posted[0]) })),
    ],
    [
      "a reply whose results do not match the request",
      "invalid-reply",
      onFirstWorker((worker) => worker.deliver({ id: worker.posted[0].id, results: answerFor(worker.posted[0]).slice(1) })),
    ],
    [
      "no reply before the deadline",
      "worker-timeout",
      async (normalize) => {
        const call = track(normalize(secretBatch(), CONFIG));
        await advance(normalizationDeadlineMs(11));
        return call;
      },
    ],
  ];

  it.each(failures)(
    "%s: the fixed message, and one fixed console line that names no record",
    async (_label, failure, provoke) => {
      // The hook logs only through console.error. Any other console method would
      // be a second way out, so each is watched too.
      const otherConsole = [
        vi.spyOn(console, "warn").mockImplementation(() => undefined),
        vi.spyOn(console, "info").mockImplementation(() => undefined),
        vi.spyOn(console, "log").mockImplementation(() => undefined),
        vi.spyOn(console, "debug").mockImplementation(() => undefined),
      ];
      try {
        const { result } = mount();
        const call = await provoke(result.current.normalize);
        await advance();
        expect(failureOf(call)).toBe(failure);
        const message = (call.error as Error).message;
        expect(message).toBe(new NormalizationWorkerError(failure).message);
        expect(message).toMatch(/^Paper normalization /);
        expect(message).not.toContain(SECRET);
        // One console call, with one string argument. An event or error object
        // passed along would show its own message in the browser console, which
        // is where the Worker's or the browser's text is.
        expect(consoleError).toHaveBeenCalledTimes(1);
        const [args] = consoleError.mock.calls;
        expect(args).toEqual([expect.stringMatching(/^\[NormalizationWorker\] /)]);
        expect(args[0]).not.toContain(SECRET);
        for (const spy of otherConsole) expect(spy).not.toHaveBeenCalled();
      } finally {
        for (const spy of otherConsole) spy.mockRestore();
      }
    },
  );
});

describe("the deadline", () => {
  it("is a fixed allowance plus a per-record allowance", () => {
    expect(NORMALIZATION_TIMEOUT_BASE_MS).toBe(60_000);
    expect(NORMALIZATION_TIMEOUT_PER_RECORD_MS).toBe(100);
    expect(normalizationDeadlineMs(11)).toBe(61_100);
    expect(normalizationDeadlineMs(9_999)).toBe(1_059_900);
  });

  it("rejects a silent Worker's request at its deadline and not before, then replaces the Worker", async () => {
    const { result } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    const [first] = FakeWorker.instances;

    await advance(normalizationDeadlineMs(11) - 1);
    expect(call.status).toBe("pending");
    expect(first.terminated).toBe(false);
    await advance(1);
    expect(failureOf(call)).toBe("worker-timeout");
    expect(first.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const next = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.instances[1].answer();
    await advance();
    expect(next.status).toBe("resolved");
  });

  it("counts the records queued ahead on the same Worker", async () => {
    const { result } = mount();
    const first = track(result.current.normalize(papers(11), CONFIG));
    const second = track(result.current.normalize(papers(20), CONFIG));
    const [worker] = FakeWorker.instances;
    worker.answer(0);
    await advance();
    expect(first.status).toBe("resolved");

    // A deadline for its own 20 records alone would already have passed.
    await advance(normalizationDeadlineMs(20));
    expect(second.status).toBe("pending");
    // It counts the 11 records ahead of it, not the one request that held them.
    await advance(normalizationDeadlineMs(31) - normalizationDeadlineMs(20) - 1);
    expect(second.status).toBe("pending");
    await advance(1);
    expect(failureOf(second)).toBe("worker-timeout");
  });

  it("one timeout rejects every request pending on that Worker", async () => {
    const { result } = mount();
    const a = track(result.current.normalize(papers(11), CONFIG));
    const b = track(result.current.normalize(papers(12), CONFIG));
    await advance(normalizationDeadlineMs(11));
    expect(failureOf(a)).toBe("worker-timeout");
    expect(failureOf(b)).toBe("worker-timeout");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is cleared by an answer: nothing fires later", async () => {
    const { result } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    const [worker] = FakeWorker.instances;
    worker.answer();
    await advance();
    expect(vi.getTimerCount()).toBe(0);
    await advance(normalizationDeadlineMs(11) * 2);
    expect(call.status).toBe("resolved");
    expect(worker.terminated).toBe(false);
  });

  it("a late answer from a timed-out Worker settles nothing, and cannot reach its replacement", async () => {
    const { result } = mount();
    const old = track(result.current.normalize(papers(11), CONFIG));
    const [first] = FakeWorker.instances;
    const staleOnMessage = first.onmessage!;
    const staleOnError = first.onerror!;
    await advance(normalizationDeadlineMs(11));
    expect(failureOf(old)).toBe("worker-timeout");

    const fresh = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    const second = FakeWorker.instances[1];
    expect(second.posted[0].id).toBeGreaterThan(first.posted[0].id);
    staleOnMessage(new MessageEvent("message", { data: { id: first.posted[0].id, results: answerFor(first.posted[0]) } }));
    // Even a reply naming the replacement's request.
    staleOnMessage(new MessageEvent("message", { data: { id: second.posted[0].id, results: answerFor(second.posted[0]) } }));
    staleOnError(new Event("error"));
    await advance();
    expect(old.status).toBe("rejected");
    expect(fresh.status).toBe("pending");
    expect(second.terminated).toBe(false);

    second.answer();
    await advance();
    expect(fresh.status).toBe("resolved");
  });
});

describe("a reply that does not answer a pending request correctly", () => {
  const replies: [string, (posted: Posted) => unknown][] = [
    ["no data", () => null],
    ["a string", () => "results"],
    ["no id", (posted) => ({ results: answerFor(posted) })],
    ["a string id", (posted) => ({ id: String(posted.id), results: answerFor(posted) })],
    ["a fractional id", (posted) => ({ id: posted.id + 0.5, results: answerFor(posted) })],
    ["an unknown id", (posted) => ({ id: posted.id + 1000, results: answerFor(posted) })],
    ["no results", (posted) => ({ id: posted.id })],
    ["results that are not an array", (posted) => ({ id: posted.id, results: "results" })],
    ["one result too few", (posted) => ({ id: posted.id, results: answerFor(posted).slice(1) })],
    ["one result too many", (posted) => ({ id: posted.id, results: [...answerFor(posted), {}] })],
    ["a result that is not an object", (posted) => ({ id: posted.id, results: [...answerFor(posted).slice(1), null] })],
    ["a first result that is an array", (posted) => ({ id: posted.id, results: [[], ...answerFor(posted).slice(1)] })],
    [
      "a missing result (a hole in the array)",
      (posted) => {
        const results = answerFor(posted);
        delete results[5];
        return { id: posted.id, results };
      },
    ],
  ];

  it.each(replies)("%s: rejected, never resolved, and the Worker is replaced", async (_label, reply) => {
    const { result } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    const [worker] = FakeWorker.instances;
    worker.deliver(reply(worker.posted[0]));
    await advance();
    expect(failureOf(call)).toBe("invalid-reply");
    expect(worker.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const next = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.instances[1].answer();
    await advance();
    expect(next.status).toBe("resolved");
  });

  it("a duplicate answer retires the Worker: the request it answered stays resolved, the others are rejected", async () => {
    const { result } = mount();
    const a = track(result.current.normalize(papers(11), CONFIG));
    const b = track(result.current.normalize(papers(12), CONFIG));
    const [worker] = FakeWorker.instances;
    worker.answer(0);
    await advance();
    expect(a.status).toBe("resolved");

    worker.answer(0);
    await advance();
    expect(a.status).toBe("resolved");
    expect(titles(a)).toEqual(papers(11).map((paper) => paper.title));
    expect(failureOf(b)).toBe("invalid-reply");
    expect(worker.terminated).toBe(true);
  });

  it("after an invalid reply, the retired Worker's valid replies settle nothing, not even for the replacement's request", async () => {
    const { result } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    const [first] = FakeWorker.instances;
    const staleOnMessage = first.onmessage!;
    first.deliver({ id: first.posted[0].id, results: answerFor(first.posted[0]).slice(1) });
    await advance();
    expect(failureOf(call)).toBe("invalid-reply");

    const next = track(result.current.normalize(papers(11, "next"), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    const second = FakeWorker.instances[1];
    // Well-formed replies from the retired Worker: to its own request, then
    // one naming the replacement's request, with eleven results of its own.
    staleOnMessage(new MessageEvent("message", { data: { id: first.posted[0].id, results: answerFor(first.posted[0]) } }));
    staleOnMessage(new MessageEvent("message", { data: { id: second.posted[0].id, results: answerFor(first.posted[0]) } }));
    await advance();
    expect(next.status).toBe("pending");
    expect(second.terminated).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    second.answer();
    await advance();
    expect(titles(next)).toEqual(papers(11, "next").map((paper) => paper.title));
  });
});

describe("a retired Worker cannot touch its replacement", () => {
  it("nothing it still delivers settles, rejects or stops the replacement's request", async () => {
    const { result } = mount();
    const old = track(result.current.normalize(papers(11), CONFIG));
    const [first] = FakeWorker.instances;
    const stale = { message: first.onmessage!, error: first.onerror!, messageerror: first.onmessageerror };
    first.scriptMissing();
    await advance();
    expect(failureOf(old)).toBe("worker-failed");

    const fresh = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    const second = FakeWorker.instances[1];
    const { id } = second.posted[0];
    stale.message(new MessageEvent("message", { data: { id, results: answerFor(second.posted[0]).slice(1) } }));
    stale.message(new MessageEvent("message", { data: { id, results: answerFor(second.posted[0]) } }));
    stale.message(new MessageEvent("message", { data: null }));
    stale.error(new Event("error"));
    stale.messageerror?.(new MessageEvent("messageerror"));
    await advance();
    expect(fresh.status).toBe("pending");
    expect(second.terminated).toBe(false);
    expect(second.onmessage).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    second.answer();
    await advance();
    expect(fresh.status).toBe("resolved");
    expect(fresh.value!.every((paper) => (paper as { normalizedOn?: string }).normalizedOn === "worker")).toBe(true);
  });
});

describe("unmount", () => {
  it("a re-render is not an unmount: the request in flight and its Worker carry on, and the Worker is reused", async () => {
    const { result, rerender } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    const [worker] = FakeWorker.instances;
    rerender();
    await advance();
    expect(call.status).toBe("pending");
    expect(worker.terminated).toBe(false);
    worker.answer();
    await advance();
    expect(call.status).toBe("resolved");

    rerender();
    const next = track(result.current.normalize(papers(11, "next"), CONFIG));
    expect(FakeWorker.instances).toHaveLength(1);
    expect(worker.posted).toHaveLength(2);
    worker.answer();
    await advance();
    expect(titles(next)).toEqual(papers(11, "next").map((paper) => paper.title));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects every pending request, terminates the Worker and leaves no timer", async () => {
    const { result, unmount } = mount();
    const a = track(result.current.normalize(papers(11), CONFIG));
    const b = track(result.current.normalize(papers(12), CONFIG));
    const [worker] = FakeWorker.instances;
    unmount();
    await advance();
    expect(failureOf(a)).toBe("closed");
    expect(failureOf(b)).toBe("closed");
    expect((a.error as Error).message).toBe(
      "Paper normalization stopped because the page that started it was closed. You can start the import again.",
    );
    expect(worker.terminated).toBe(true);
    expect([worker.onmessage, worker.onerror, worker.onmessageerror]).toEqual([null, null, null]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("terminates an idle Worker", async () => {
    const { result, unmount } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    const [worker] = FakeWorker.instances;
    worker.answer();
    await advance();
    expect(call.status).toBe("resolved");
    unmount();
    expect(worker.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("after a failure there is nothing left to stop, and unmount still succeeds", async () => {
    const { result, unmount } = mount();
    const call = track(result.current.normalize(papers(11), CONFIG));
    FakeWorker.instances[0].scriptMissing();
    await advance();
    expect(failureOf(call)).toBe("worker-failed");
    expect(() => unmount()).not.toThrow();
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("a callback kept after unmount rejects a large batch without creating a Worker; small batches still run", async () => {
    const { result, unmount } = mount();
    const kept = result.current.normalize;
    unmount();
    const large = track(kept(papers(11), CONFIG));
    await advance();
    expect(failureOf(large)).toBe("closed");
    expect(FakeWorker.instances).toHaveLength(0);
    await expect(kept(papers(3), CONFIG)).resolves.toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("StrictMode's effect replay leaves the hook working, and unmount still cleans up", async () => {
    const { result, unmount } = renderHook(() => useNormalizationWorker(), { reactStrictMode: true });
    const call = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(1);
    const [worker] = FakeWorker.instances;
    worker.answer();
    await advance();
    expect(call.status).toBe("resolved");
    expect(worker.terminated).toBe(false);

    const pending = track(result.current.normalize(papers(11), CONFIG));
    unmount();
    await advance();
    expect(failureOf(pending)).toBe("closed");
    expect(worker.terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("a new mount after an unmount gets a Worker of its own", async () => {
    const first = mount();
    track(first.result.current.normalize(papers(11), CONFIG));
    first.unmount();

    const second = mount();
    const call = track(second.result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.instances[1].answer();
    await advance();
    expect(call.status).toBe("resolved");
    expect(FakeWorker.instances[0].terminated).toBe(true);
    expect(FakeWorker.instances[1].terminated).toBe(false);
  });
});
