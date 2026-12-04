import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

/**
 * Worker lifecycle of `useNormalizationWorker` (NORMALIZATION-WORKER-LIFECYCLE-001A).
 *
 * A scripted fake stands in for `Worker`: each instance records what it was
 * posted and whether it was terminated, and the test decides what it delivers
 * (a reply, an `error` event, a `messageerror`, or nothing). Fake timers drive
 * the deadline. `normalizePaperData` is replaced by a marker so the
 * main-thread path is visible. Each failed request a test checks must reject
 * with the hook's own error, carrying only its kind and that kind's fixed
 * message (`failureOf`). After every test, each console.error call, those made
 * while the test's hook unmounts included, must be one of the hook's own lines
 * (`HOOK_LINES`).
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
  /** The text of the error they throw. */
  static constructorErrorText = "The Worker could not be created.";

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
      throw new DOMException(FakeWorker.constructorErrorText, "SecurityError");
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

  /**
   * What an uncaught exception inside the Worker fires: an `ErrorEvent` that,
   * as in a browser, also gives the script and the place in it, and can be
   * cancelled. Returned, to show whether the hook cancelled it.
   */
  uncaught(message: string): ErrorEvent {
    const event = new ErrorEvent("error", { message, filename: this.url, lineno: 1, colno: 2345, cancelable: true });
    this.onerror?.(event);
    return event;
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

const RETRY = "You can try the import again; if it keeps failing, refresh the page.";

/** What the importers show for each kind of failure, written out here so that any change to it is seen. */
const FIXED_MESSAGES: Record<NormalizationFailure, string> = {
  "worker-failed": `Paper normalization could not complete. ${RETRY}`,
  "invalid-reply": `Paper normalization could not complete. ${RETRY}`,
  "post-failed": `Paper normalization could not start. ${RETRY}`,
  "worker-timeout": `Paper normalization did not finish in time. ${RETRY}`,
  closed: "Paper normalization stopped because the page that started it was closed. You can start the import again.",
};

/**
 * How a request failed. It must reject with the hook's own error (`ErrorClass`,
 * that of the module imported again in the privacy cases), carrying its kind
 * and that kind's fixed message, and nothing else: no `cause` and no other
 * property, which a console or an error monitor would show with it.
 */
function failureOf(tracked: Tracked, ErrorClass: typeof NormalizationWorkerError = NormalizationWorkerError): NormalizationFailure {
  expect(tracked.status).toBe("rejected");
  expect(tracked.error).toBeInstanceOf(ErrorClass);
  const error = tracked.error as NormalizationWorkerError;
  expect(error.name).toBe("NormalizationWorkerError");
  expect(error.message).toBe(FIXED_MESSAGES[error.failure]);
  expect(Object.getOwnPropertyNames(error).filter((name) => name !== "stack").sort()).toEqual(["failure", "message", "name"]);
  return error.failure;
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

/**
 * Every line the hook may log. A failure that stops the Worker gives one of
 * seven fixed reasons (a deadline in whole seconds) and how many requests were
 * rejected; the other two lines are fixed.
 */
const HOOK_LINES = [
  /^\[NormalizationWorker\] (the Worker script did not load or could not start|the Worker raised an uncaught error|a reply from the Worker could not be read \(messageerror\)|the Worker sent a reply without a request id|the Worker answered a request that is not pending|the Worker sent results that do not match the request|the Worker did not reply within \d+ s); the Worker was stopped and \d+ pending request\(s\) were rejected\.$/,
  /^\[NormalizationWorker\] the Worker could not be created; the request was rejected\.$/,
  /^\[NormalizationWorker\] a request could not be posted to the Worker; it was rejected and the Worker was kept\.$/,
];

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  FakeWorker.instances = [];
  FakeWorker.constructorFailures = 0;
  FakeWorker.constructorErrorText = "The Worker could not be created.";
  vi.stubGlobal("Worker", FakeWorker);
  vi.useFakeTimers();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  // Unmount what the test left mounted while the spy still watches: Testing
  // Library's own cleanup runs only after this hook.
  cleanup();
  const calls = [...consoleError.mock.calls];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  consoleError.mockRestore();
  // In every test of this file, whatever it provoked (a malformed reply, a
  // repeated failure, an unmount), each console.error call is one of the
  // hook's lines, alone, as text.
  for (const args of calls) {
    expect(args, `a console.error call with ${args.length} arguments`).toHaveLength(1);
    expect(typeof args[0], `not text: ${String(args[0])}`).toBe("string");
    expect(
      HOOK_LINES.some((line) => line.test(args[0] as string)),
      `not one of the hook's lines: ${String(args[0])}`,
    ).toBe(true);
  }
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
      // Its message handlers are detached; its error handler only cancels a later
      // error and adds no line (see "a late error on a retired Worker").
      expect([first.onmessage, first.onmessageerror]).toEqual([null, null]);
      expect(first.uncaught("Uncaught Error: a later batch").defaultPrevented).toBe(true);
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);

      const c = track(result.current.normalize(papers(11), CONFIG));
      expect(FakeWorker.instances).toHaveLength(2);
      expect(first.posted).toHaveLength(2); // nothing more went to the failed Worker
      FakeWorker.instances[1].answer();
      await advance();
      expect(c.status).toBe("resolved");
    },
  );

  it("an uncaught error is cancelled, so the browser does not report it as the page's own, and is handled as before", async () => {
    const { result } = mount();
    const a = track(result.current.normalize(papers(11), CONFIG));
    const b = track(result.current.normalize(papers(12), CONFIG));
    const [first] = FakeWorker.instances;

    const event = first.uncaught("Uncaught Error: Paper 3 could not be normalized");
    expect(event.defaultPrevented).toBe(true);
    await advance();
    expect([failureOf(a), failureOf(b)]).toEqual(["worker-failed", "worker-failed"]);
    expect(consoleError.mock.calls).toEqual([
      ["[NormalizationWorker] the Worker raised an uncaught error; the Worker was stopped and 2 pending request(s) were rejected."],
    ]);
    expect(first.terminated).toBe(true);
    expect([first.onmessage, first.onmessageerror]).toEqual([null, null]);
    // A later error from the same Worker, such as the second batch's, is cancelled too and adds no line.
    expect(first.uncaught("Uncaught Error: Paper 11 could not be normalized").defaultPrevented).toBe(true);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    const next = track(result.current.normalize(papers(11), CONFIG));
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.instances[1].answer();
    await advance();
    expect(next.status).toBe("resolved");
  });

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
  // The marker SECRET is in each record's title, authors and their provenance
  // (names, affiliations, identifiers), journal, PMID, DOI, abstract,
  // keywords, MeSH terms, substances, study and publication types and links,
  // and in every pool entry: all the text a record or a pool holds, except
  // labels such as the provenance's source and kind. So is any text that the
  // Worker, a reply or a thrown error brings along, the error of the Worker's
  // constructor included.
  // The message shown is the hook's fixed text, and the console gets exactly
  // the hook's own line through console.error: one per failure, and nothing
  // when a batch succeeds or the page closes. Every other method of the console
  // these tests run with is spied, and so is reportError, which jsdom lacks.
  // The hook module is imported again once the spies are in place, so a
  // console method it keeps a reference to when it loads is a spied one too.
  const SECRET = "Secret title";
  type Hook = typeof import("../useNormalizationWorker");
  type Normalize = ReturnType<Hook["useNormalizationWorker"]>["normalize"];

  /** `count` records with the marker in all of their text, not only the title. */
  const secretBatch = (count = 11): RawPaperData[] =>
    papers(count, SECRET).map(
      (paper, i): RawPaperData => ({
        ...paper,
        authors: [`${SECRET} author ${i}`],
        author_provenance: [
          {
            source: "pubmed",
            source_field: null,
            kind: "personal",
            source_name: `${SECRET} author ${i}`,
            given_name: `${SECRET} given name ${i}`,
            family_name: `${SECRET} family name ${i}`,
            initials: null,
            suffix: null,
            collective_name: null,
            affiliations: [`${SECRET} affiliation ${i}`],
            identifiers: [{ scheme: "ORCID", value: `${SECRET} identifier ${i}` }],
            orcid: null,
            orcid_authenticated: null,
          },
        ],
        journal: `${SECRET} journal ${i}`,
        pmid: `${SECRET} pmid ${i}`,
        doi: `10.5555/${SECRET} ${i}`,
        abstract: `${SECRET} abstract ${i}`,
        keywords: [`${SECRET} keyword ${i}`],
        mesh_terms: [`${SECRET} mesh term ${i}`],
        substances: [`${SECRET} substance ${i}`],
        study_type: `${SECRET} study type ${i}`,
        publication_types: [`${SECRET} publication type ${i}`],
        pubmed_url: `https://example.org/${SECRET} ${i}`,
        journal_url: `https://example.org/${SECRET} journal ${i}`,
        drive_url: `https://example.org/${SECRET} drive ${i}`,
      }),
    );

  /** Pools with the marker in every entry. */
  const SECRET_CONFIG: NormalizationConfig = {
    synonymLookup: { [`${SECRET} keyword 0`]: `${SECRET} canonical term` },
    poolStudyTypes: [{ study_type: `${SECRET} pool study type`, specificity_weight: 1, hierarchy_rank: 1 }],
    poolKeywords: [`${SECRET} pool keyword`],
    synonymGroups: [{ canonical_term: `${SECRET} canonical term`, synonyms: [`${SECRET} synonym`] }],
  };

  /** Spy on, and silence, every method of this console but `error`, which the whole file watches; and stub reportError. */
  function watchTheRestOfTheConsole() {
    const names = (Object.keys(console) as (keyof Console)[]).filter(
      (name) => name !== "error" && typeof console[name] === "function",
    );
    // dir and dirxml write without going through log, so a check of log alone misses them.
    expect(names).toEqual(expect.arrayContaining(["warn", "log", "info", "debug", "dir", "dirxml", "table", "trace"]));
    const watched = names.map((name) => ({
      name: `console.${name}`,
      spy: vi.spyOn(console, name as "warn").mockImplementation(() => undefined),
    }));
    // jsdom has no reportError, so a call guarded by `typeof reportError` would
    // be skipped here. Stubbed, it runs and is seen, as a browser prints what is
    // reported to it.
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    return [...watched, { name: "reportError", spy: reportError }];
  }

  function expectNoneCalled(watched: ReturnType<typeof watchTheRestOfTheConsole>) {
    for (const { name, spy } of watched) expect(spy, name).not.toHaveBeenCalled();
  }

  /**
   * The hook module, imported again once the console is watched, so that a
   * console method it keeps a reference to when it loads is a watched one, and
   * a line it logs as it loads is seen.
   */
  async function freshHook(): Promise<Hook> {
    vi.resetModules();
    return import("../useNormalizationWorker");
  }

  /** How a call failed, with its fixed message; a module imported again has an error class of its own. */
  function failureIn(hook: Hook, tracked: Tracked): NormalizationFailure {
    return failureOf(tracked, hook.NormalizationWorkerError);
  }

  /** Request `secretBatch()`, which starts a Worker, then make that Worker misbehave. */
  function onNewWorker(fault: (worker: FakeWorker) => void) {
    return async (normalize: Normalize): Promise<Tracked> => {
      const call = track(normalize(secretBatch(), SECRET_CONFIG));
      fault(FakeWorker.instances[FakeWorker.instances.length - 1]);
      return call;
    };
  }

  /** The hook's line for a failure that stops the Worker. */
  const stopped = (reason: string, pending = 1) =>
    `[NormalizationWorker] ${reason}; the Worker was stopped and ${pending} pending request(s) were rejected.`;

  const failures: [string, NormalizationFailure, string, (normalize: Normalize) => Promise<Tracked>][] = [
    [
      "the Worker cannot be created, with an error carrying the marker",
      "worker-failed",
      "[NormalizationWorker] the Worker could not be created; the request was rejected.",
      async (normalize) => {
        FakeWorker.constructorFailures = 1;
        FakeWorker.constructorErrorText = `${SECRET}: the Worker could not be created.`;
        return track(normalize(secretBatch(), SECRET_CONFIG));
      },
    ],
    [
      "the request cannot be posted, with an error quoting a record",
      "post-failed",
      "[NormalizationWorker] a request could not be posted to the Worker; it was rejected and the Worker was kept.",
      async (normalize) => {
        // A first batch starts the Worker, or reuses the kept one, so that the failed post is to a live Worker.
        const first = track(normalize(papers(11), CONFIG));
        FakeWorker.instances[0].answer();
        await advance();
        expect(first.status).toBe("resolved");
        FakeWorker.instances[0].postFailures = 1;
        return track(normalize(secretBatch(), SECRET_CONFIG));
      },
    ],
    [
      "its script did not load",
      "worker-failed",
      stopped("the Worker script did not load or could not start"),
      onNewWorker((worker) => worker.scriptMissing()),
    ],
    [
      "it threw, with a message quoting a record",
      "worker-failed",
      stopped("the Worker raised an uncaught error"),
      onNewWorker((worker) => worker.uncaught(`Cannot read '${SECRET} 3'`)),
    ],
    [
      "a reply could not be read (messageerror)",
      "invalid-reply",
      stopped("a reply from the Worker could not be read (messageerror)"),
      onNewWorker((worker) => worker.unreadable()),
    ],
    [
      "a reply without a request id",
      "invalid-reply",
      stopped("the Worker sent a reply without a request id"),
      onNewWorker((worker) => worker.deliver({ results: answerFor(worker.posted[0]) })),
    ],
    [
      "a reply to a request that is not pending",
      "invalid-reply",
      stopped("the Worker answered a request that is not pending"),
      onNewWorker((worker) => worker.deliver({ id: worker.posted[0].id + 1000, results: answerFor(worker.posted[0]) })),
    ],
    [
      "a reply whose results do not match the request",
      "invalid-reply",
      stopped("the Worker sent results that do not match the request"),
      onNewWorker((worker) => worker.deliver({ id: worker.posted[0].id, results: answerFor(worker.posted[0]).slice(1) })),
    ],
    [
      "no reply before the deadline",
      "worker-timeout",
      stopped("the Worker did not reply within 61 s"),
      async (normalize) => {
        const call = track(normalize(secretBatch(), SECRET_CONFIG));
        await advance(normalizationDeadlineMs(11));
        return call;
      },
    ],
  ];

  it.each(failures)(
    "%s, twice on one mount: the fixed message and exactly the hook's line, each time",
    async (_label, failure, line, provoke) => {
      const otherConsole = watchTheRestOfTheConsole();
      try {
        const hook = await freshHook();
        const { result, unmount } = renderHook(() => hook.useNormalizationWorker());
        // The second failure is the user trying the import again: it must not
        // bring out anything the first one did not.
        for (let round = 1; round <= 2; round++) {
          const call = await provoke(result.current.normalize);
          await advance();
          // The hook's own error, with the fixed message written out in this file.
          expect(failureIn(hook, call)).toBe(failure);
          expect((call.error as Error).message).not.toContain(SECRET);
          // One console call per failure, with one argument: the hook's own line,
          // whole. An event or error object passed along would show its own
          // message in a browser's console, which is where the Worker's or the
          // browser's text is.
          expect(consoleError.mock.calls).toEqual(Array.from({ length: round }, () => [line]));
          expectNoneCalled(otherConsole);
        }
        // Closing the page afterwards adds nothing: no error text is kept to report later.
        unmount();
        await advance();
        expect(consoleError).toHaveBeenCalledTimes(2);
        expectNoneCalled(otherConsole);
      } finally {
        for (const { spy } of otherConsole) spy.mockRestore();
      }
    },
  );

  it("a failure with two requests pending: one line for the failure, not one per request", async () => {
    const otherConsole = watchTheRestOfTheConsole();
    try {
      const hook = await freshHook();
      const { result, unmount } = renderHook(() => hook.useNormalizationWorker());
      const first = track(result.current.normalize(secretBatch(), SECRET_CONFIG));
      const second = track(result.current.normalize(secretBatch(12), SECRET_CONFIG));
      FakeWorker.instances[0].uncaught(`Cannot read '${SECRET} 3'`);
      await advance();
      expect([failureIn(hook, first), failureIn(hook, second)]).toEqual(["worker-failed", "worker-failed"]);
      expect(consoleError.mock.calls).toEqual([[stopped("the Worker raised an uncaught error", 2)]]);
      expectNoneCalled(otherConsole);
      unmount();
      await advance();
      expect(consoleError).toHaveBeenCalledTimes(1);
      expectNoneCalled(otherConsole);
    } finally {
      for (const { spy } of otherConsole) spy.mockRestore();
    }
  });

  it("batches that succeed add nothing: on the main thread, on a Worker, a large one, and on a Worker that replaced a failed one", async () => {
    const otherConsole = watchTheRestOfTheConsole();
    try {
      const hook = await freshHook();
      const { result, unmount } = renderHook(() => hook.useNormalizationWorker());
      await expect(result.current.normalize(secretBatch(10), SECRET_CONFIG)).resolves.toHaveLength(10);
      // Larger than any import can be from PubMed (9,999 PMIDs), so a line logged
      // only above a batch size up to 10,000 shows. For larger batches, the
      // syntax-tree checks bound what a line can say, not whether one is logged.
      for (const count of [11, 10_000]) {
        const call = track(result.current.normalize(secretBatch(count), SECRET_CONFIG));
        FakeWorker.instances[0].answer();
        await advance();
        expect(call.status).toBe("resolved");
      }
      const failed = track(result.current.normalize(secretBatch(), SECRET_CONFIG));
      FakeWorker.instances[0].uncaught(`Cannot read '${SECRET} 3'`);
      await advance();
      expect(failureIn(hook, failed)).toBe("worker-failed");
      const next = track(result.current.normalize(secretBatch(), SECRET_CONFIG));
      expect(FakeWorker.instances).toHaveLength(2);
      FakeWorker.instances[1].answer();
      await advance();
      expect(next.status).toBe("resolved");
      unmount();
      await advance();
      // The failure's line, and nothing else.
      expect(consoleError.mock.calls).toEqual([[stopped("the Worker raised an uncaught error")]]);
      expectNoneCalled(otherConsole);
    } finally {
      for (const { spy } of otherConsole) spy.mockRestore();
    }
  });

  const closings: [string, (normalize: Normalize, unmount: () => void) => Tracked][] = [
    [
      "the page closes while a request is pending",
      (normalize, unmount) => {
        const call = track(normalize(secretBatch(), SECRET_CONFIG));
        expect(FakeWorker.instances[0].posted).toHaveLength(1);
        unmount();
        return call;
      },
    ],
    [
      "a callback kept after the page closed is called",
      (normalize, unmount) => {
        unmount();
        const call = track(normalize(secretBatch(), SECRET_CONFIG));
        expect(FakeWorker.instances).toHaveLength(0);
        return call;
      },
    ],
  ];

  it.each(closings)("%s: the fixed message, and nothing in the console", async (_label, provoke) => {
    const otherConsole = watchTheRestOfTheConsole();
    try {
      const hook = await freshHook();
      const { result, unmount } = renderHook(() => hook.useNormalizationWorker());
      const call = provoke(result.current.normalize, unmount);
      await advance();
      expect(failureIn(hook, call)).toBe("closed");
      expect((call.error as Error).message).not.toContain(SECRET);
      expect(consoleError).not.toHaveBeenCalled();
      expectNoneCalled(otherConsole);
    } finally {
      for (const { spy } of otherConsole) spy.mockRestore();
    }
  });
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

describe("a late error on a retired Worker", () => {
  // An error the Worker had already thrown can still be dispatched at the Worker
  // object after `terminate()`. Chromium 145 did so in NORMALIZATION-WORKER-LIFECYCLE-001C,
  // for a second batch queued behind a failure (A) and for a batch whose error was
  // already thrown as the page closed (B). The retired Worker keeps a handler that
  // only cancels the event, so the browser does not report it as the page's own.
  const LATE = 'Uncaught Error: normalizePaperData failed on "Paper 3"';

  it("A: after a fatal failure it is cancelled and adds no line; the first rejections stand and the replacement is untouched", async () => {
    const { result } = mount();
    const a = track(result.current.normalize(papers(11), CONFIG));
    const b = track(result.current.normalize(papers(12), CONFIG));
    const [first] = FakeWorker.instances;
    expect(first.uncaught("Uncaught Error: Paper 3 could not be normalized").defaultPrevented).toBe(true);
    await advance();
    expect([failureOf(a), failureOf(b)]).toEqual(["worker-failed", "worker-failed"]);
    const next = track(result.current.normalize(papers(11, "next"), CONFIG));
    const second = FakeWorker.instances[1];

    // The second batch's error, thrown before the Worker was terminated, arrives now,
    // then a plain error Event, which cannot be cancelled and must not throw either.
    expect(first.uncaught(LATE).defaultPrevented).toBe(true);
    expect(() => first.scriptMissing()).not.toThrow();
    await advance();
    expect(consoleError.mock.calls).toEqual([
      ["[NormalizationWorker] the Worker raised an uncaught error; the Worker was stopped and 2 pending request(s) were rejected."],
    ]);
    expect([failureOf(a), failureOf(b)]).toEqual(["worker-failed", "worker-failed"]);
    expect([first.onmessage, first.onmessageerror]).toEqual([null, null]);
    expect(FakeWorker.instances).toHaveLength(2);
    expect(next.status).toBe("pending");
    expect(second.terminated).toBe(false);
    expect(second.onerror).not.toBe(first.onerror);
    expect(vi.getTimerCount()).toBe(1);

    second.answer();
    await advance();
    expect(titles(next)).toEqual(papers(11, "next").map((paper) => paper.title));
  });

  it("B: after unmount it is cancelled and adds no line; the closed request stands and a later mount's Worker is untouched", async () => {
    const closing = mount();
    const call = track(closing.result.current.normalize(papers(11), CONFIG));
    const [worker] = FakeWorker.instances;
    closing.unmount();
    await advance();
    expect(failureOf(call)).toBe("closed");

    const later = mount();
    const laterCall = track(later.result.current.normalize(papers(11, "later"), CONFIG));
    const laterWorker = FakeWorker.instances[1];

    expect(worker.uncaught(LATE).defaultPrevented).toBe(true);
    await advance();
    expect(consoleError).not.toHaveBeenCalled();
    expect(failureOf(call)).toBe("closed");
    expect([worker.onmessage, worker.onmessageerror]).toEqual([null, null]);
    expect(FakeWorker.instances).toHaveLength(2);
    expect(laterCall.status).toBe("pending");
    expect(laterWorker.terminated).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    laterWorker.answer();
    await advance();
    expect(titles(laterCall)).toEqual(papers(11, "later").map((paper) => paper.title));
  });

  it("the handler left behind is the same function on every retired Worker, so it holds no hook or request state", async () => {
    const failed = mount();
    track(failed.result.current.normalize(papers(11), CONFIG));
    FakeWorker.instances[0].scriptMissing();
    await advance();
    const closed = mount();
    track(closed.result.current.normalize(papers(11), CONFIG));
    closed.unmount();
    await advance();
    const [first, second] = FakeWorker.instances;
    expect([first.terminated, second.terminated]).toEqual([true, true]);
    expect(typeof first.onerror).toBe("function");
    expect(second.onerror).toBe(first.onerror);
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
    expect([worker.onmessage, worker.onmessageerror]).toEqual([null, null]);
    expect(worker.uncaught("Uncaught Error: queued as the page closed").defaultPrevented).toBe(true);
    expect(consoleError).not.toHaveBeenCalled();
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
