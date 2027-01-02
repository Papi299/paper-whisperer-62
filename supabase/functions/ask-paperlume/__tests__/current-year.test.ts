// @vitest-environment node
/**
 * Which year it is (PAPERLUME-AI-RESEARCH-ASSISTANT-001C5). The server reads its clock once
 * for a message that needs a model, tells the model the year, and judges the answer by the
 * same one. Seen from outside here: what a provider is sent, what is searched, and what it
 * costs. The wordings have their cases in `years.test.ts`.
 *
 * The clock is set by hand, and so are the proposals. They say nothing about what a real
 * model would answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { begin, createSession, editStep, messageRequest, receive, runRequest, type AskSession } from "../../../../src/lib/askPaperLume/session.ts";
import type { AskRequest, AskStep } from "../../_shared/askPaperLume/contract.ts";
import { account, confirmation, DEFAULT, envelope, found, id, message, nothingFound, paper, Provider, requires, run, send, setup, topic, type Reply, type Row } from "./support.ts";

const years = (from: number | null, to: number | null): Row => ({ set_years: [{ from, to }] });
const yearsStep = (revision: number, from: number | null, to: number | null, op = "add_limit"): AskStep => ({
  kind: "edit",
  edit: { version: 1, base_revision: revision, operations: [{ op, limit: { kind: "years", from, to } }], unsupported: [], questions: [] },
  without_unsupported: false,
} as unknown as AskStep);
const SLEEP = topic(0, "sleep");
/** The confirmation of the default model with version 1 of the disclosure, as the service before this change gave it. */
const CONFIRMED_IN_VERSION_1 = "f75c3457972701bf13ffab00b20599f3b03cd6b6c4828704b34d18e185a57ab0";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

/** A service with these answers of a model. The time is the one the machine shows, and `now` counts how often it is asked. */
async function serviceAt(time: string, ...replies: Reply[]) {
  vi.setSystemTime(time);
  const service = await setup(...replies);
  const now = vi.fn(() => Date.now());
  Object.assign(service.deps, { now });
  service.backend.answer = (request) => found(request, [paper(1), paper(2)]);
  return { ...service, now, spent: () => [service.backend.searches.length, service.provider.sent.length, service.tester.used] };
}
type Service = Awaited<ReturnType<typeof serviceAt>>;

/** What a payload tells the model, and what it has of the user, for each of the three providers. */
function partsOf({ url, body }: Provider["sent"][number]): { readonly instruction: string; readonly content: string } {
  const sent = JSON.parse(body);
  switch (new URL(url).hostname) {
    case "api.anthropic.com":
      return { instruction: sent.system, content: sent.messages[0].content };
    case "api.openai.com":
      return { instruction: sent.instructions, content: sent.input };
    default:
      return { instruction: sent.system_instruction.parts[0].text, content: sent.contents[0].parts[0].text };
  }
}
/** The years that an instruction names beside its fixed examples and the bounds. */
const yearsIn = (instruction: string) => [...new Set(instruction.match(/\b20(?:2[2-9]|3\d)\b/g))].sort().map(Number);

describe("a message has one year", () => {
  const LAST_FIVE = "only the last five years";

  it("keeps it when the answer comes in the next one", async () => {
    for (const [answer, outcome] of [[years(2022, 2026), "answered"], [years(2023, 2027), "not_searched"]] as const) {
      const { backend, deps, provider, tester, confirmed, now } = await serviceAt("2026-12-31T23:59:59.999Z", answer);
      provider.meanwhile = () => vi.setSystemTime("2027-01-01T00:00:02.000Z");
      const { body } = await send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }));
      expect(new Date().getUTCFullYear()).toBe(2027);
      // The model was told of 2026, and its answer is measured by 2026.
      expect(partsOf(provider.sent[0]).instruction).toContain("The current year is 2026 (UTC).");
      expect(yearsIn(partsOf(provider.sent[0]).instruction)).not.toContain(2027);
      expect([answer, body.outcome, now.mock.calls.length]).toEqual([answer, outcome, 1]);
      expect(backend.searches.map(({ limits }) => limits.years)).toEqual(outcome === "answered" ? [{ from: 2022, to: 2026 }] : []);
      expect([provider.sent.length, tester.used]).toEqual([1, outcome === "answered" ? 1 : 0]);
    }
  });

  it("has the new one when it comes in the new one", async () => {
    for (const [answer, outcome] of [[years(2023, 2027), "answered"], [years(2022, 2026), "not_searched"]] as const) {
      const { backend, deps, provider, confirmed, now } = await serviceAt("2027-01-01T00:00:00.000Z", answer);
      const { body } = await send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }));
      expect(partsOf(provider.sent[0]).instruction).toContain("The current year is 2027 (UTC).");
      expect([answer, body.outcome, now.mock.calls.length]).toEqual([answer, outcome, 1]);
      expect(backend.searches.map(({ limits }) => limits.years)).toEqual(outcome === "answered" ? [{ from: 2023, to: 2027 }] : []);
    }
  });

  it("does not share it with another one that is under way", async () => {
    const { backend, deps, confirmed } = await serviceAt("2026-12-31T23:59:59.999Z");
    backend.add("second", account(2));
    const arrivals: (() => void)[] = [];
    const [one, both] = [1, 2].map(() => new Promise<void>((resolve) => arrivals.push(resolve)));
    /** Answers with the last five years of the year it was told, once both messages are here. */
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      vi.setSystemTime("2027-01-01T00:00:00.001Z");
      arrivals.shift()!();
      await both;
      const year = Number(/The current year is (\d{4})/.exec(partsOf({ url, headers: {}, body: String(init.body) }).instruction)?.[1]);
      return envelope(url, JSON.stringify(years(year - 4, year)));
    });
    Object.assign(deps, { fetchImpl });
    const first = send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }));
    await one;
    const second = send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }), "second");
    const answers = await Promise.all([first, second]);
    expect(answers.map(({ body }) => [body.outcome, body.search?.limits])).toEqual([
      ["answered", [{ kind: "years", from: 2022, to: 2026 }]],
      ["answered", [{ kind: "years", from: 2023, to: 2027 }]],
    ]);
  });

  it.each([
    ["Pacific/Kiritimati", "2026-12-31T12:00:00.000Z", 2026, 2027],
    ["America/Los_Angeles", "2027-01-01T03:00:00.000Z", 2027, 2026],
  ])("is the year of UTC, also in %s", async (zone, time, year, local) => {
    const before = process.env.TZ;
    process.env.TZ = zone;
    try {
      const { deps, provider, confirmed } = await serviceAt(time, years(year - 4, year));
      // The same moment is in another year here.
      expect(new Date().getFullYear()).toBe(local);
      const { body } = await send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }));
      expect([body.outcome, partsOf(provider.sent[0]).instruction.includes(`The current year is ${year} (UTC).`)]).toEqual(["answered", true]);
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it("is asked of the clock it was given, and of no other", async () => {
    const { deps, provider, confirmed } = await serviceAt("2041-06-01T00:00:00.000Z", years(2023, 2027));
    Object.assign(deps, { now: () => Date.UTC(2027, 5, 1) });
    const { body } = await send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }));
    expect([body.outcome, yearsIn(partsOf(provider.sent[0]).instruction).at(-1)]).toEqual(["answered", 2027]);
  });

  it.each([
    ["Google", DEFAULT],
    ["Anthropic", { model: "anthropic/claude-opus-5-6", reasoning: "high" }],
    ["OpenAI", { model: "openai/gpt-6.2-sol", reasoning: null }],
  ])("reaches %s in the instruction, and nothing else of the clock does", async (_, selection) => {
    const bodies: string[] = [];
    for (const [year, answer] of [[2026, years(2022, 2026)], [2027, years(2023, 2027)]] as const) {
      const { deps, provider, tester } = await serviceAt(`${year}-08-09T17:43:21.987Z`, answer);
      tester.canChoose = true;
      const { body } = await send(deps, message(LAST_FIVE, { selection, confirmation: await confirmation(deps, selection), steps: [SLEEP] }));
      expect([body.outcome, provider.sent.length]).toEqual(["answered", 1]);
      const { instruction, content } = partsOf(provider.sent[0]);
      expect(instruction).toContain(`The current year is ${year} (UTC).`);
      // The user's part of it is the message and the search, as before.
      expect(Object.keys(JSON.parse(content))).toEqual(["message", "current_search"]);
      expect(content).not.toContain(String(year));
      expect(provider.sent[0].body).not.toMatch(/17:43|\b21\.987|-08-09|August|\b17(?:54|86)\d{9}\b|timezone|locale/i);
      bodies.push(provider.sent[0].body);
    }
    // Between two years, only the years differ.
    const [one, other] = bodies.map((body) => body.replace(/\b20\d\d\b/g, "YEAR"));
    expect(one).toBe(other);
    expect(bodies[0]).not.toBe(bodies[1]);
  });

  it("is read once for a message that needs a model, and never for anything else", async () => {
    const { deps, now, provider, confirmed } = await serviceAt("2027-01-02T00:00:00.000Z", years(2020, null));
    await send(deps, { version: 2, action: "options", selection: DEFAULT });
    await send(deps, run([SLEEP]));
    for (const text of ["Can I save this as a preset?", "ER + breast cancer"]) await send(deps, message(text, { confirmation: confirmed }));
    await send(deps, message("only since 2020", { confirmation: null }));
    expect([now.mock.calls.length, provider.sent.length]).toEqual([0, 0]);
    await send(deps, message("only since 2020", { confirmation: confirmed, steps: [SLEEP] }));
    expect([now.mock.calls.length, provider.sent.length]).toEqual([1, 1]);
  });

  it.each([Number.NaN, Infinity, Date.UTC(2101, 0, 1), -8.64e15])("sends nothing and uses nothing when the clock shows no usable year: %d", async (time) => {
    const { backend, deps, provider, tester, confirmed } = await serviceAt("2027-01-02T00:00:00.000Z");
    Object.assign(deps, { now: () => time });
    const { status, body } = await send(deps, message(LAST_FIVE, { confirmation: confirmed, steps: [SLEEP] }));
    expect([status, body.error, body.charge]).toEqual([503, "temporarily_unavailable", "none"]);
    expect([backend.count("claim"), backend.count("start"), provider.sent.length, tester.used]).toEqual([0, 0, 0, 0]);
    expect(backend.logs).toEqual(["ask-paperlume no_clock=1"]);
  });
});

describe("a new year", () => {
  it("does not make another request of the same one", async () => {
    const { backend, deps, provider, tester, confirmed } = await serviceAt("2026-12-31T23:59:59.999Z", years(2022, 2026));
    const request = message("only the last five years", { confirmation: confirmed, steps: [SLEEP] });
    const copies: Row[] = [];
    provider.meanwhile = async () => {
      vi.setSystemTime("2027-01-01T00:00:00.000Z");
      copies.push((await send(backend.deps(new Provider(), { now: () => Date.now() } as never), request)).body);
    };
    expect((await send(deps, request)).body).toMatchObject({ outcome: "answered", charge: "counted" });
    copies.push((await send(deps, request)).body);
    // One comes while the first is under way, and one when it is over. Neither is taken for something else.
    expect(copies.map(({ error, charge, ended }) => [error, charge, ended])).toEqual([["request_in_progress", "none", undefined], ["request_ended", "none", "answered"]]);
    expect([provider.sent.length, tester.used, backend.requests.size]).toEqual([1, 1, 1]);
  });

  it("does not ask for a new confirmation", async () => {
    const before = await serviceAt("2026-12-31T23:59:59.999Z");
    const after = await serviceAt("2027-01-01T00:00:00.000Z");
    expect(after.confirmed).toBe(before.confirmed);
    expect(after.confirmed).toMatch(/^[0-9a-f]{64}$/);
  });

  it("leaves the years of accepted steps as they are, and no clock is read for them", async () => {
    const service = await serviceAt("2026-12-31T20:00:00.000Z", years(2022, 2026));
    const chat = conversation(service, [SLEEP]);
    await chat.say("only the last five years");
    vi.setSystemTime("2027-03-01T00:00:00.000Z");
    const { backend, now } = service;
    backend.searches.length = 0;
    for (const options of [{}, { offset: 1, limit: 1 }, { withIds: true }]) expect(await chat.run(options)).toMatchObject({ outcome: "ran", search: { limits: [{ kind: "years", from: 2022, to: 2026 }] } });
    expect(backend.searches.map(({ limits }) => limits.years)).toEqual(Array(3).fill({ from: 2022, to: 2026 }));
    expect([now.mock.calls.length, service.provider.sent.length, service.tester.used]).toEqual([1, 1, 1]);
  });
});

describe("the words that the user confirms", () => {
  it("say that the instructions have the year, so an older confirmation sends nothing", async () => {
    const { backend, deps, provider, tester, confirmed, now } = await serviceAt("2027-01-02T00:00:00.000Z");
    expect(confirmed).not.toBe(CONFIRMED_IN_VERSION_1);
    const { status, body } = await send(deps, message("only the last five years", { confirmation: CONFIRMED_IN_VERSION_1, steps: [SLEEP] }));
    expect([status, body.error, body.charge, body.disclosure.version, body.confirmation]).toEqual([409, "confirmation_needed", "none", 2, confirmed]);
    expect([backend.count("claim"), backend.count("search"), provider.sent.length, tester.used, now.mock.calls.length]).toEqual([0, 0, 0, 0, 0]);
  });
});

// ── What is run by itself, in 2027 ─────────────────────────────────────────

/** A browser with these steps behind it. */
function conversation({ deps, backend, confirmed }: Service, steps: readonly AskStep[]) {
  let session: AskSession = { ...createSession(), steps };
  let n = 900;
  const exchange = async (request: AskRequest): Promise<Row> => {
    const key = id((n += 1));
    const { taken, session: next, ...rest } = receive(begin(session, key, request as never), key, structuredClone((await send(deps, request)).body));
    expect(taken).toBe(true);
    session = next;
    return (rest as unknown as { readonly response: Row }).response;
  };
  return {
    session: () => session,
    say: (text: string) => exchange(messageRequest(session, { requestId: id((n += 1)), text, selection: DEFAULT, confirmation: confirmed })),
    run: (options: Parameters<typeof runRequest>[1]) => exchange(runRequest(session, options)),
    /** The years of the last search of the database. */
    searched: () => backend.searches.at(-1)?.limits.years,
  };
}

describe("a wish for recent years", () => {
  /** The words that are named when the years are others, and the years that have an end beside them for which nobody asked. */
  type Case = readonly [message: string, before: readonly AskStep[], right: Row, wish: string, wrong: readonly Row[], ended?: readonly Row[]];
  const Y = 2027;
  const DATED = [SLEEP, yearsStep(1, 2010, 2025)];
  const CASES: readonly Case[] = [
    ["only this year", [SLEEP], years(Y, Y), "this year", [years(Y, null), years(Y - 1, Y), years(Y - 1, Y - 1)]],
    ["only last year", [SLEEP], years(Y - 1, Y - 1), "last year", [years(Y, Y), years(Y - 1, Y), years(Y - 1, null)]],
    ["only the last five years", [SLEEP], years(Y - 4, Y), "last five years", [years(Y - 5, Y), years(Y - 4, null), years(Y - 5, null), years(Y - 5, Y - 1)]],
    ["published in the past 5 years", [SLEEP], years(Y - 4, Y), "past 5 years", [years(Y - 5, Y), years(Y - 4, null), years(Y - 5, Y - 1)]],
    ["only the last 1 year", [SLEEP], years(Y, Y), "last 1 year", [years(Y - 1, Y), years(Y - 1, Y - 1)]],
    ["the previous five complete calendar years", [SLEEP], years(Y - 5, Y - 1), "previous five complete calendar years", [years(Y - 4, Y), years(Y - 5, Y), years(Y - 5, null)]],
    ["the last five completed years", [SLEEP], years(Y - 5, Y - 1), "last five completed years", [years(Y - 4, Y), years(Y - 5, Y)]],
    ["since last year", [SLEEP], years(Y - 1, null), "since last year", [years(Y, null)], [years(Y - 1, Y - 1)]],
    ["since 2020", [SLEEP], years(2020, null), "since 2020", [years(2021, null)], [years(2020, Y)]],
    ["after 2020", [SLEEP], years(2021, null), "after 2020", [years(2020, null)]],
    ["before 2018", [SLEEP], years(null, 2017), "before 2018", [years(null, 2018)]],
    ["only 2015 to 2020", [SLEEP], years(2015, 2020), "2015 to 2020", [years(2015, Y), years(2015, null), years(2014, 2020)]],
    // A closed range takes the place of another one. Its old last year does not stay.
    ["only the last five years", DATED, years(Y - 4, Y), "last five years", [years(Y - 4, 2025), years(Y - 5, 2025), years(2010, Y), years(Y - 4, null)]],
    ["only this year", DATED, years(Y, Y), "this year", [years(Y, null), years(2010, Y)]],
    // To add is not to replace. It is done where no other year comes in between.
    ["also the last five years", [SLEEP, yearsStep(1, 2010, Y - 5)], years(2010, Y), "last five years", [years(Y - 4, Y), years(2010, null), years(2010, Y - 5)]],
    ["also last year and this year", [SLEEP, yearsStep(1, 2010, Y - 2)], years(2010, Y), "last year and this year", [years(Y - 1, Y), years(2010, Y - 1)]],
    ["also the last ten years", [SLEEP, yearsStep(1, 2010, 2020)], years(2010, Y), "last ten years", [years(Y - 9, Y), years(2010, null), years(2010, 2020)]],
  ];

  it.each(CASES.map(([message, before, right]) => [message, before.length - 1, before, right] as const))("is run once when the years are right: %s (after %i limits)", async (message, _, before, right) => {
    const service = await serviceAt("2027-01-02T10:00:00.000Z", right);
    const chat = conversation(service, before);
    expect(await chat.say(message)).toMatchObject({ outcome: "answered", charge: "counted" });
    expect([service.spent(), chat.searched(), chat.session().steps.length]).toEqual([[1, 1, 1], (right.set_years as Row[])[0], before.length + 1]);
  });

  it.each(CASES.flatMap(([message, before, , wish, wrong, ended = []]) => [...wrong, ...ended].map((answer) => [message, before.length - 1, JSON.stringify((answer.set_years as Row[])[0]), before, answer, ended.includes(answer) ? ["scope_unclear", []] : ["direction_unclear", [wish]]] as const)))("is shown first when they are not: %s (after %i limits), %s", async (message, _, __, before, answer, told) => {
    const service = await serviceAt("2027-01-02T10:00:00.000Z", answer);
    const chat = conversation(service, before);
    const session = chat.session();
    const response = await chat.say(message);
    expect(response).toMatchObject({ outcome: "not_searched", charge: "returned" });
    // No search, one call of the model, the unit is back, and the browser has the search it had.
    expect([service.spent(), chat.session().steps, service.backend.count("claim"), service.backend.count("start")]).toEqual([[0, 1, 0], session.steps, 1, 1]);
    // What it would do is there to be looked at, and what it leaves undone is named.
    expect(response.proposal).toMatchObject({ edit: { operations: [{ limit: { kind: "years", ...(answer.set_years as Row[])[0] } }] } });
    expect([response.reason, response.missing]).toEqual(told);
  });

  /** What no single range of years can do, or none for certain, with the years that come closest. Nothing of it may be searched by itself. */
  type Held = readonly [message: string, before: readonly AskStep[], answer: Row, missing: readonly string[]];
  const OLD = [SLEEP, yearsStep(1, 2010, 2020)];
  const fresh = (limit: Row = {}): Row => ({ add_concepts: [requires("sleep")], ...limit });
  const HELD: readonly Held[] = [
    // 2021 and more would come along, and nobody asked for them.
    ["also last year and this year", OLD, years(2010, Y), ["last year and this year"]],
    ["also the last five completed years", OLD, years(2010, Y - 1), ["last five completed years"]],
    ["also the last five years", OLD, years(2010, Y), ["last five years"]],
    // A year that is left out would be in it.
    ["the previous five complete calendar years, except 2024", OLD, years(Y - 5, Y - 1), ["except 2024"]],
    ["sleep from the last 5 years, excluding 2024", [], fresh(years(Y - 4, Y)), ["excluding 2024"]],
    ["sleep from the last five years excluding the current year", [], fresh(years(Y - 4, Y)), ["excluding the current year"]],
    // A day is less than any year.
    ["sleep published in the last day", [], fresh(), ["last day"]],
    ["sleep in the last 1 day", [], fresh(), ["last 1 day"]],
    ["sleep in the last 24 hours", [], fresh(), ["last 24 hours"]],
    // Ten years, or the 2010s.
    ["sleep from the last decade", [], fresh(years(Y - 9, Y)), ["last decade"]],
    ["sleep from the last decade", [], fresh(years(2010, 2019)), ["last decade"]],
    ["sleep until the start of 2020", [], fresh(years(2020, null)), ["until the start of 2020"]],
    ["sleep at the end of 2020", [], fresh(years(null, 2020)), ["the end of 2020"]],
    // Of two periods, neither the one nor the other is all of it, and the range around both has years between.
    ["add another period, 2023 to 2025", OLD, years(2023, 2025), ["2023 to 2025"]],
    ["add another period, 2023 to 2025", OLD, years(2010, 2020), ["2023 to 2025"]],
    ["add another period, 2023 to 2025", OLD, years(2010, 2025), ["2023 to 2025"]],
    ...[OLD, [SLEEP], []].flatMap((before) => {
      const message = before.length > 0 ? "2010-2020 plus 2023-2025" : "sleep 2010-2020 plus 2023-2025";
      const answer = (limit: Row) => (before.length > 0 ? limit : fresh(limit));
      return ([[2023, 2025, ["2010-2020"]], [2010, 2020, ["2023-2025"]], [2010, 2025, ["2010-2020", "2023-2025"]]] as const).map(([from, to, missing]): Held => [message, before, answer(years(from, to)), missing]);
    }),
  ];

  it.each(HELD.map(([message, before, answer, missing]) => [message, before.length, JSON.stringify(((answer.set_years ?? [{}]) as Row[])[0]), before, answer, missing] as const))("waits for the user when no range can be exactly that: %s (after %i steps), %s", async (message, _, __, before, answer, missing) => {
    const service = await serviceAt("2027-01-02T10:00:00.000Z", answer);
    const chat = conversation(service, before);
    const response = await chat.say(message);
    expect(response).toMatchObject({ outcome: "not_searched", reason: "direction_unclear", charge: "returned", missing });
    // No search, one call of the model and no second one, the unit is back, and the browser has the search it had.
    expect([service.spent(), chat.session().steps, service.backend.count("claim"), service.backend.count("start")]).toEqual([[0, 1, 0], before, 1, 1]);
    // The years that were proposed can be seen, and run only when the user takes them.
    const limits = (response.proposal as { edit: { operations: readonly Row[] } }).edit.operations.flatMap(({ limit }) => (limit ? [limit] : []));
    expect(limits).toEqual(((answer.set_years ?? []) as Row[]).map((ends) => ({ kind: "years", ...ends })));
    expect((await chat.run({ add: [response.proposal as AskStep] })).outcome).toBe("ran");
    expect([chat.searched(), service.spent()]).toEqual([(answer.set_years as Row[] | undefined)?.[0], [1, 1, 0]]);
  });

  it("costs a unit when the model asks back or says what it cannot do, as any such answer does", async () => {
    const dates = { questions: [{ kind: "dates", words: "Do you mean 2018 to 2027, or the 2010s?" }] };
    for (const [message, answer, outcome] of [
      ["sleep from the last decade", fresh(dates), "clarification"],
      ["sleep from the last five years, except 2024", fresh(dates), "clarification"],
      ["sleep published in the last day", fresh({ unsupported: [{ kind: "date_precision", words: "published in the last day" }] }), "unsupported"],
    ] as const) {
      const service = await serviceAt("2027-01-02T10:00:00.000Z", answer);
      const response = await conversation(service, []).say(message);
      expect([message, response.outcome, response.charge, service.spent()]).toEqual([message, outcome, "counted", [0, 1, 1]]);
    }
  });

  it("is never dropped without a word", async () => {
    for (const [words, wish] of [
      ["the previous five complete calendar years", "previous five complete calendar years"], ["the last five completed years", "last five completed years"], ["the preceding 60 months ending today", "preceding 60 months ending today"],
      ["the last 12 months", "last 12 months"], ["the previous five years", "previous five years"], ["the last 120 years", "last 120 years"], ["the last few years", "last few years"],
    ]) {
      const service = await serviceAt("2027-01-02T10:00:00.000Z", { add_concepts: [requires("insomnia")] });
      const response = await conversation(service, [SLEEP]).say(`insomnia, papers from ${words}`);
      expect([words, response.outcome, response.missing, service.spent()]).toEqual([words, "not_searched", [wish], [0, 1, 0]]);
    }
  });

  it("is no search by itself when it is measured to the day, whatever the model makes of it", async () => {
    const wish = "the preceding 60 months ending today";
    const told = [{ kind: "date_precision", words: wish }];
    const asked = [{ kind: "dates", words: "Do you mean 2022 to 2027, or 2023 to 2027?" }];
    for (const [answer, outcome, missing, charge] of [
      // Rounded without a word, it says what it leaves undone.
      [years(2022, 2027), "not_searched", [wish.slice(4)], "returned"],
      [years(2023, 2027), "not_searched", [wish.slice(4)], "returned"],
      [{ ...years(2022, 2027), unsupported: told }, "unsupported", [], "counted"],
      [{ unsupported: told }, "unsupported", [], "counted"],
      [{ questions: asked }, "clarification", [], "counted"],
    ] as const) {
      const service = await serviceAt("2027-01-02T10:00:00.000Z", answer);
      const response = await conversation(service, [SLEEP]).say(`only ${wish}`);
      expect([answer, response.outcome, response.missing, response.charge, service.backend.searches.length]).toEqual([answer, outcome, missing, charge, 0]);
    }
  });

  it("is none where the years are those of a study or of a person", async () => {
    for (const [text, term] of [["five-year follow-up", "five-year follow-up"], ["a follow-up of five years", "follow-up of five years"], ["children under five years", "children under five years"], ["sleep in the last two years of life", "last two years of life"]]) {
      const right = await serviceAt("2027-01-02T10:00:00.000Z", { add_concepts: [requires(term)] });
      expect([text, (await conversation(right, [SLEEP]).say(text)).outcome, right.backend.searches[0]?.limits.years]).toEqual([text, "answered", undefined]);
      const wrong = await serviceAt("2027-01-02T10:00:00.000Z", { add_concepts: [requires(term)], ...years(2023, 2027) });
      expect([text, (await conversation(wrong, [SLEEP]).say(text)).outcome, wrong.spent()]).toEqual([text, "not_searched", [0, 1, 0]]);
    }
  });

  it("is no search with years that none can have", async () => {
    for (const answer of [years(2023, 20270), years(2023, 2101), years(999, 2027), years(2027, 2023), years(null, null)]) {
      const service = await serviceAt("2027-01-02T10:00:00.000Z", answer);
      const chat = conversation(service, [SLEEP]);
      expect([answer, await chat.say("only the last five years")]).toEqual([answer, expect.objectContaining({ error: "model_failed", charge: "returned" })]);
      // The model is not asked again, and the browser has the search it had.
      expect([service.spent(), chat.session().steps]).toEqual([[0, 1, 0], [SLEEP]]);
    }
  });

  it("may find nothing, and that is an answer", async () => {
    const service = await serviceAt("2027-01-02T10:00:00.000Z", years(2027, 2027));
    service.backend.answer = nothingFound;
    expect(await conversation(service, [SLEEP]).say("only this year")).toMatchObject({ outcome: "answered", charge: "counted", answer: { total: 0, papers: [] } });
    expect(service.spent()).toEqual([1, 1, 1]);
  });

  /** Sleep without surgery, by Larsen. */
  const FILTERED = [SLEEP, { ...topic(1, "surgery"), edit: { version: 1, base_revision: 1, operations: [{ op: "add_concept", concept: { role: "exclude", alternatives: [{ text: "surgery", match: "words", relation: "literal" }] } }, { op: "add_limit", limit: { kind: "authors", names: ["Larsen"] } }], unsupported: [], questions: [] } } as unknown as AskStep];
  /** The roles of the topics, the other limits and the years of the last search of the database. */
  function lastSearch({ backend }: Service) {
    const { concepts, limits: { years: asked, ...limits } } = backend.searches.at(-1)!;
    return [concepts.map(({ role }) => role), limits, asked];
  }

  it("leaves every other filter as it is, when years are added and when they cannot be", async () => {
    const before = [...FILTERED, yearsStep(2, 2010, 2020)];
    const service = await serviceAt("2027-01-02T10:00:00.000Z", years(2010, 2027), { ...years(2010, 2027), remove_limits: ["authors"] }, years(2010, 2027));
    const chat = conversation(service, before);
    expect(await chat.say("also 2023 to 2027")).toMatchObject({ outcome: "not_searched", charge: "returned", missing: ["2023 to 2027"] });
    // These years follow on the ones it has, but nobody asked for other authors.
    expect(await chat.say("also 2021 to 2027")).toMatchObject({ outcome: "not_searched", charge: "returned" });
    expect([service.spent(), chat.session().steps]).toEqual([[0, 2, 0], before]);
    await chat.run({});
    expect(lastSearch(service)).toEqual([["require", "exclude"], { authors: { names: ["Larsen"] } }, { from: 2010, to: 2020 }]);
    expect(await chat.say("also 2021 to 2027")).toMatchObject({ outcome: "answered", charge: "counted" });
    expect(lastSearch(service)).toEqual([["require", "exclude"], { authors: { names: ["Larsen"] } }, { from: 2010, to: 2027 }]);
    expect(service.spent()).toEqual([2, 3, 1]);
  });

  it("changes the years alone, and can be changed, undone and taken away", async () => {
    const service = await serviceAt("2027-01-02T10:00:00.000Z", years(2023, 2027), years(2022, 2026), { remove_limits: ["years"] });
    const chat = conversation(service, FILTERED);
    const rest = () => lastSearch(service);
    await chat.say("only the last five years");
    expect(rest()).toEqual([["require", "exclude"], { authors: { names: ["Larsen"] } }, { from: 2023, to: 2027 }]);
    const two = chat.session().steps.length;
    await chat.say("the previous five complete calendar years instead");
    expect(rest()).toEqual([["require", "exclude"], { authors: { names: ["Larsen"] } }, { from: 2022, to: 2026 }]);
    await chat.say("remove the years");
    expect(rest()).toEqual([["require", "exclude"], { authors: { names: ["Larsen"] } }, undefined]);
    // Back to the last five years, as they were accepted, and then without them: no model and no unit for either.
    await chat.run({ add: [{ kind: "restore", revision: two }] });
    expect(rest().at(-1)).toEqual({ from: 2023, to: 2027 });
    await chat.run({ add: [editStep(chat.session(), [{ op: "remove_limit", kind: "years" }])] });
    expect(rest().at(-1)).toBeUndefined();
    expect([service.provider.sent.length, service.tester.used, service.now.mock.calls.length]).toEqual([3, 3, 3]);
  });

  it("can be had as it was shown, once the user wants it, without a model", async () => {
    const service = await serviceAt("2027-01-02T10:00:00.000Z", years(2022, 2027));
    const chat = conversation(service, [SLEEP]);
    const { proposal } = await chat.say("only the last five years");
    expect(chat.session().steps).toEqual([SLEEP]);
    // By then it is another year. The step keeps the years that were shown.
    vi.setSystemTime("2028-01-01T00:00:00.000Z");
    expect((await chat.run({ add: [proposal as AskStep] })).outcome).toBe("ran");
    expect([chat.searched(), service.spent(), service.now.mock.calls.length]).toEqual([{ from: 2022, to: 2027 }, [1, 1, 0], 1]);
  });
});
