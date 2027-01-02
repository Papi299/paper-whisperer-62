/**
 * What a message costs when an answer of the database gets lost, or when a call arrives
 * after its caller has given up. `scripts/ask-paperlume/check-service.mjs` runs the same
 * cases against a real database.
 */
import { describe, expect, it } from "vitest";
import { begin, createSession, receive } from "../../../../src/lib/askPaperLume/session.ts";
import type { AskMessageRequest } from "../../_shared/askPaperLume/contract.ts";
import { createAttempt } from "../attempt.ts";
import type { CallerClient, SettlementClient } from "../database.ts";
import { message, Provider, requires, send, setup, type Call, type Fault, type Reply, type Row } from "./support.ts";

const FIND = { add_concepts: [requires("semaglutide")] };
/** A definite refusal: nothing was carried out. */
const REFUSED = { code: "55P03" };
/** PostgreSQL went away under the call. Nobody knows whether it was carried out. */
const BROKEN = { code: "PGRST001" };

type Faults = Partial<Record<Call, readonly Fault[]>>;

/** One message while the database fails like this, and then what is true about it. */
async function once(faults: Faults, ...replies: Reply[]) {
  const context = await setup(...replies);
  const { backend, deps, provider, tester, confirmed } = context;
  for (const [call, list] of Object.entries(faults)) backend.fail(call as Call, ...list);
  const request = message("semaglutide", { confirmation: confirmed });
  const { body } = await send(deps, request);
  const again = async (changes: Row = {}) => (await send(deps, { ...request, ...changes })).body as Row;
  return {
    ...context,
    request,
    again,
    told: [body.error ?? body.outcome, body.charge],
    truth: () => ({ calls: provider.sent.length, used: tester.used, status: backend.held(tester, request.request_id)?.status }),
    /** Whether the account can go on with another message. */
    another: async () => {
      const { body: next } = await send(backend.deps(new Provider(FIND)), message("sleep", { confirmation: confirmed }));
      return next.outcome ?? next.error;
    },
  };
}

/** A message that is at the provider, until `finish` lets it have its answer. */
async function working() {
  const context = await setup();
  const provider = new Provider(FIND);
  let release = () => undefined as void;
  provider.meanwhile = () => new Promise<void>((resolve) => (release = resolve));
  const request = message("semaglutide", { confirmation: context.confirmed });
  const first = send(context.backend.deps(provider), request);
  await expect.poll(() => provider.sent.length).toBe(1);
  return { ...context, provider, request, held: () => context.backend.held(context.tester, request.request_id), finish: async () => (release(), (await first).body as Row) };
}

describe("when nobody hears the answer to the claim", () => {
  it.each<[string, Fault, late: Row[]]>([
    ["and it was carried out", "lost", []],
    ["and it never arrived", "unreachable", []],
    ["within its time", "too_late", []],
    ["because PostgreSQL went away", BROKEN, []],
    ["and it arrives later", "late", [expect.objectContaining({ outcome: "cancelled" }) as Row]],
  ])("%s, no model is called, no unit is used and nothing stays behind", async (_, fault, late) => {
    const { backend, told, truth, another, again } = await once({ claim: [fault] });
    expect([told, truth(), backend.count("start")]).toEqual([["temporarily_unavailable", "none"], { calls: 0, used: 0, status: "cancelled" }, 0]);
    expect(backend.deliver()).toEqual(late);
    expect(truth()).toEqual({ calls: 0, used: 0, status: "cancelled" });
    expect(await again()).toMatchObject({ error: "request_ended", ended: "cancelled", ended_charge: "none", charge: "none" });
    expect(await another()).toBe("answered");
  });

  it("has nothing to end when the database refused it", async () => {
    const { backend, told, truth, another } = await once({ claim: [REFUSED] });
    expect([told, truth(), backend.count("settle")]).toEqual([["temporarily_unavailable", "none"], { calls: 0, used: 0, status: undefined }, 0]);
    expect(await another()).toBe("answered");
  });

  it.each<Fault>(["lost", "late"])("is still free if it cannot be ended either (%s), and holds the account up for 30 seconds at most", async (fault) => {
    const { backend, told, truth, another, again } = await once({ claim: [fault], settle: ["unreachable", "unreachable"] });
    expect(told).toEqual(["temporarily_unavailable", "none"]);
    backend.deliver();
    expect(truth()).toEqual({ calls: 0, used: 0, status: "reserved" });
    expect(await another()).toBe("another_request_running");
    backend.now = 30;
    expect(await another()).toBe("answered");
    expect(await again()).toMatchObject({ error: "request_ended", ended: "cancelled", ended_charge: "none" });
  });
});

describe("when a second delivery does not hear the answer to its claim", () => {
  const SECOND: [string, Row, string][] = [["the same request", {}, "request_in_progress"], ["another message under the same id", { message: "liraglutide" }, "request_conflict"]];
  const FAULTS: Fault[] = ["lost", "unreachable", "late"];

  it.each(SECOND.flatMap(([name, change, error]) => FAULTS.map((fault) => [name, fault, change, error] as const)))("%s (%s) does not end the first one", async (_, fault, change, error) => {
    const { backend, tester, deps, provider, request, confirmed, held, finish } = await working();
    backend.fail("claim", fault);
    expect((await send(deps, { ...request, ...change })).body).toMatchObject({ error, charge: "none" });
    // The first one is still at work, has its unit and keeps the account busy.
    expect([held()?.status, tester.used]).toEqual(["started", 1]);
    const other = new Provider(FIND);
    expect((await send(backend.deps(other), message("sleep", { confirmation: confirmed }))).body.error).toBe("another_request_running");

    expect(await finish()).toMatchObject({ outcome: "answered", charge: "counted" });
    backend.deliver();
    expect([provider.sent.length, other.sent.length, held()?.status, tester.used]).toEqual([1, 0, "answered", 1]);
  });

  it("learns how the first one ended", async () => {
    const { backend, tester, again } = await once({}, FIND);
    for (const fault of FAULTS) {
      backend.fail("claim", fault);
      expect(await again()).toMatchObject({ error: "request_ended", ended: "answered", ended_charge: "counted", charge: "none" });
      backend.fail("claim", fault);
      expect(await again({ message: "liraglutide" })).toMatchObject({ error: "request_conflict", charge: "none" });
    }
    expect(tester.used).toBe(1);
  });
});

describe("when nobody hears the answer to the start", () => {
  it.each<[string, Fault, told: [string, string], status: string]>([
    ["it was carried out: the unit goes back", "lost", ["temporarily_unavailable", "returned"], "unanswered"],
    ["it never arrived", "unreachable", ["temporarily_unavailable", "none"], "cancelled"],
    ["its time ran out", "too_late", ["temporarily_unavailable", "none"], "cancelled"],
    ["it arrives later, and is refused then", "late", ["temporarily_unavailable", "none"], "cancelled"],
    ["the database refused it", REFUSED, ["temporarily_unavailable", "none"], "cancelled"],
    ["the account is no longer in the pilot", { code: "42501" }, ["not_enabled", "none"], "cancelled"],
  ])("%s, and no model is called", async (_, fault, expected, status) => {
    const { backend, told, truth, another } = await once({ start: [fault] });
    expect([told, truth()]).toEqual([expected, { calls: 0, used: 0, status }]);
    expect(backend.deliver()).toEqual(fault === "late" ? [expect.objectContaining({ outcome: "not_reserved" })] : []);
    expect(truth()).toEqual({ calls: 0, used: 0, status });
    expect(await another()).toBe("answered");
  });

  it("says that it does not know if it cannot find out, and the same request tells later", async () => {
    const { backend, told, truth, again, another } = await once({ start: ["lost"], settle: ["unreachable", "unreachable"] });
    expect([told, truth()]).toEqual([["temporarily_unavailable", "unknown"], { calls: 0, used: 1, status: "started" }]);
    expect(await again()).toMatchObject({ error: "request_in_progress", retry_after_seconds: 180, charge: "none" });
    backend.now = 180;
    expect(await again()).toMatchObject({ error: "request_ended", ended: "interrupted", ended_charge: "counted", charge: "none" });
    expect(await another()).toBe("answered");
    expect(truth()).toEqual({ calls: 0, used: 2, status: "interrupted" });
  });

  it("does not know either when the start is still on its way, and nothing was used if it never arrives", async () => {
    const { backend, told, truth, again } = await once({ start: ["late"], settle: ["unreachable", "unreachable"] });
    expect([told, truth()]).toEqual([["temporarily_unavailable", "unknown"], { calls: 0, used: 0, status: "reserved" }]);
    backend.now = 30;
    // Now it does arrive, but the reservation has run out.
    expect(backend.deliver()).toEqual([expect.objectContaining({ outcome: "not_reserved" })]);
    expect(await again()).toMatchObject({ error: "request_ended", ended: "cancelled", ended_charge: "none" });
    expect(truth()).toEqual({ calls: 0, used: 0, status: "cancelled" });
  });

  it("is certain that nothing was used when the database refused the start, whatever follows", async () => {
    const { told, truth } = await once({ start: [REFUSED], settle: ["unreachable", "unreachable"] });
    expect([told, truth()]).toEqual([["temporarily_unavailable", "none"], { calls: 0, used: 0, status: "reserved" }]);
  });
});

describe("when nobody hears the answer to the end", () => {
  const MISSED = "no JSON";
  it.each<[string, Reply, Fault[], charge: string, used: number, status: string]>([
    ["the second try gives the unit back", MISSED, ["unreachable"], "returned", 0, "unanswered"],
    ["the second try gives back no second unit", MISSED, ["lost"], "returned", 0, "unanswered"],
    ["it is not known whether the unit went back: it did", MISSED, ["lost", "unreachable"], "unknown", 0, "unanswered"],
    ["it is not known whether the unit went back: it did not", MISSED, ["unreachable", "unreachable"], "unknown", 1, "started"],
    ["one refusal does not say what the other try did", MISSED, ["lost", REFUSED], "unknown", 0, "unanswered"],
    ["two refusals say that the unit was not given back", MISSED, [REFUSED, REFUSED], "return_failed", 1, "started"],
    ["the unit of an answer stays used in any case", FIND, ["unreachable", "unreachable"], "counted", 1, "started"],
  ])("%s", async (_, reply, faults, charge, used, status) => {
    const { backend, told, truth } = await once({ settle: faults }, reply);
    expect([told[1], truth(), backend.count("settle")]).toEqual([charge, { calls: 1, used, status }, 2]);
    expect(backend.logs.filter((line) => line.includes("settle_failed"))).toHaveLength(faults.length === 2 ? 1 : 0);
  });

  it("is not told that it cost nothing when it is sent again in the same outage", async () => {
    const { backend, truth, again, request } = await once({ settle: ["unreachable", "unreachable"] }, MISSED);
    // The browser heard nothing of the first delivery. The second cannot see what became of it, and speaks of itself.
    const ask = request as unknown as AskMessageRequest;
    const lost = receive(begin(createSession(), ask.request_id, ask), ask.request_id, null).session;
    backend.fail("claim", "unreachable");
    backend.fail("settle", "unreachable", "unreachable");
    const body = await again();
    expect([body, truth()]).toMatchObject([{ error: "temporarily_unavailable", charge: "none" }, { calls: 1, used: 1, status: "started" }]);
    const told = receive(begin(lost, ask.request_id, ask), ask.request_id, body);
    expect(told).toMatchObject({ taken: true, response: { error: "temporarily_unavailable", charge: "unknown" } });
    // When the database is back and the time is over, both know.
    backend.now = 180;
    expect(receive(begin(told.session, ask.request_id, ask), ask.request_id, await again())).toMatchObject({ response: { error: "request_ended", ended: "interrupted", ended_charge: "counted" }, session: { unsettled: [] } });
    expect(truth()).toEqual({ calls: 1, used: 1, status: "interrupted" });
  });

  it("says later whether the unit went back", async () => {
    const back = await once({ settle: ["lost", "unreachable"] }, MISSED);
    expect(await back.again()).toMatchObject({ error: "request_ended", ended: "unanswered", ended_charge: "returned" });
    const kept = await once({ settle: ["unreachable", "unreachable"] }, MISSED);
    expect(await kept.again()).toMatchObject({ error: "request_in_progress" });
    kept.backend.now = 180;
    expect(await kept.again()).toMatchObject({ error: "request_ended", ended: "interrupted", ended_charge: "counted" });
    expect([back.truth().calls, kept.truth().calls]).toEqual([1, 1]);
  });
});

describe("who can end a request", () => {
  const settle = async (backend: Awaited<ReturnType<typeof working>>["backend"], args: Row) => {
    const { data } = (await backend.settlement()?.rpc("settle_assistant_request", args as never)) ?? {};
    return (data as Row[])[0];
  };

  it("is the attempt that holds it, and it gives the unit back once", async () => {
    const { backend, tester, request } = await once({}, "no JSON");
    const { attempt, fingerprint } = backend.held(tester, request.request_id) ?? {};
    for (const outcome of ["unanswered", "answered", "unanswered"]) {
      expect(await settle(backend, { p_user_id: tester.userId, p_request_id: request.request_id, p_attempt_id: attempt, p_fingerprint: fingerprint, p_outcome: outcome })).toEqual({ owned: true, outcome: "unanswered", unit_returned: true });
    }
    expect(tester.used).toBe(0);
  });

  it("is a new attempt for every run of the function, and no browser gets to see it", async () => {
    const { backend, tester, deps, confirmed } = await setup(FIND, FIND);
    const requests = [message("semaglutide", { confirmation: confirmed }), message("sleep", { confirmation: confirmed })];
    const answers = [await send(deps, requests[0]), await send(deps, requests[1]), await send(deps, requests[1])];
    const attempts = requests.map(({ request_id }) => backend.held(tester, request_id)?.attempt ?? "");
    expect(new Set([...attempts, ...requests.map(({ request_id }) => request_id)]).size).toBe(4);
    for (const attempt of attempts) expect([attempt, JSON.stringify([answers, backend.logs]).includes(attempt)]).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), false]);
  });
});

describe("an attempt whose request turns out to be another's", () => {
  // The database lets none come to this. If one did, it would claim nothing about a unit that is not its own.
  const answering = (...rows: Row[]) => ({ rpc: () => ({ abortSignal: () => Promise.resolve({ data: [rows.shift()], error: null }) }) });
  const attempt = (...rows: Row[]) =>
    createAttempt({
      client: answering(...rows) as unknown as CallerClient,
      settlement: answering({ owned: false, outcome: "answered", unit_returned: false }) as unknown as SettlementClient,
      userId: "",
      requestId: "",
      fingerprint: "",
      timeout: () => new AbortController().signal,
      log: () => undefined,
    });

  it("had no cost if it used no unit", async () => {
    const reserved = attempt({ outcome: "claimed" });
    expect([await reserved.reserve(), await reserved.end("unanswered")]).toEqual([null, "none"]);
    expect(await attempt({ outcome: "not_reserved" }).start()).toEqual({ error: "temporarily_unavailable", charge: "none" });
  });

  it("does not know what became of the unit if it used one", async () => {
    const started = attempt({ outcome: "claimed" }, { outcome: "started" });
    expect([await started.reserve(), await started.start(), await started.end("unanswered")]).toEqual([null, null, "unknown"]);
  });
});

describe("an instance that dies", () => {
  it("before it used a unit costs nothing, and holds the account up for 30 seconds at most", async () => {
    const { backend, tester, deps, confirmed } = await setup(FIND);
    const dead = backend.deps(new Provider());
    // It is gone as soon as the request is reserved.
    dead.getSystemDefaultModel = (() => {
      let reads = 0;
      return () => ((reads += 1) < 2 ? deps.getSystemDefaultModel() : undefined as never);
    })();
    dead.createSettlementClient = () => ({ rpc: () => ({ abortSignal: () => new Promise(() => undefined) }) }) as never;
    const lost = message("semaglutide", { confirmation: confirmed });
    void send(dead, lost);
    await expect.poll(() => backend.held(tester, lost.request_id)?.status).toBe("reserved");
    expect((await send(deps, message("sleep", { confirmation: confirmed }))).body).toMatchObject({ error: "another_request_running", retry_after_seconds: 30 });
    backend.now = 30;
    expect((await send(deps, message("sleep", { confirmation: confirmed }))).body).toMatchObject({ outcome: "answered", charge: "counted" });
    expect((await send(deps, lost)).body).toMatchObject({ error: "request_ended", ended: "cancelled", ended_charge: "none" });
    expect(tester.used).toBe(1);
  });

  it("after that keeps the unit, and lets the account go on when its time is over", async () => {
    const { backend, tester, confirmed, provider, request, finish } = await working();
    const other = backend.deps(new Provider(FIND, FIND));
    expect((await send(other, message("sleep", { confirmation: confirmed }))).body).toMatchObject({ error: "another_request_running", retry_after_seconds: 180 });
    backend.now = 180;
    expect((await send(other, message("sleep", { confirmation: confirmed }))).body.outcome).toBe("answered");
    expect((await send(other, request)).body).toMatchObject({ error: "request_ended", ended: "interrupted", ended_charge: "counted" });
    expect([provider.sent.length, tester.used]).toEqual([1, 2]);

    // It was only slow: its own ending still counts.
    expect(await finish()).toMatchObject({ outcome: "answered", charge: "counted", base_revision: 0 });
    expect(tester.used).toBe(2);
  });

  it("by an error of its own ends its request first", async () => {
    const { backend, tester, deps, confirmed } = await setup();
    let reads = 0;
    const { getSystemDefaultModel } = deps;
    deps.getSystemDefaultModel = () => {
      if ((reads += 1) === 2) throw new Error("SECRET");
      return getSystemDefaultModel();
    };
    const request = message("semaglutide", { confirmation: confirmed });
    expect((await send(deps, request)).body).toMatchObject({ error: "internal_error", charge: "none" });
    expect([tester.used, backend.held(tester, request.request_id)?.status, backend.logs.join().includes("SECRET")]).toEqual([0, "cancelled", false]);
  });
});
