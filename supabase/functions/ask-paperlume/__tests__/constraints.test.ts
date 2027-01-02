// @vitest-environment node
/**
 * What a message says outright has to be in the search before anything is searched: its
 * years with both ends, its study design, and each thing it leaves out. And nothing beside
 * them (PAPERLUME-AI-RESEARCH-ASSISTANT-001C2). `scope.test.ts` has the many wordings for
 * what is asked for and what is left out, and `years.test.ts` those for years.
 *
 * The proposals are written by hand. They show what the checks let through and what they
 * hold. They say nothing about how often a model would make one.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { begin, createSession, messageRequest, receive, runRequest, type AskSession } from "../../../../src/lib/askPaperLume/session.ts";
import type { AskMessageRequest, AskNotSearched, AskRequest, AskStep } from "../../_shared/askPaperLume/contract.ts";
import { replaySteps } from "../../_shared/askPaperLume/conversation.ts";
import type { LocalLimit, StudyDesign } from "../../_shared/librarySearch/contract.ts";
import type { SearchState } from "../../_shared/librarySearch/state.ts";
import { judgeAnswer } from "../judge.ts";
import { readProposal } from "../proposal.ts";
import { unfulfilled } from "../scope.ts";
import { DEFAULT, found, id, nothingFound, paper, requires as R, send, setup, words, type Reply, type Row } from "./support.ts";

const THIS_YEAR = 2027;
const X = (...texts: string[]) => ({ role: "exclude", terms: words(...texts) });
const add = (...concepts: Row[]): Row => ({ add_concepts: concepts });
const years = (from: number | null, to: number | null): Row => ({ set_years: [{ from, to }] });
const design = (...designs: StudyDesign[]): Row => ({ set_study_design: [{ designs, include_unconfirmed: false }] });
const author = (...names: string[]): Row => ({ set_authors: [{ names }] });
/** Several answers in one. */
const all = (...answers: Row[]): Row => answers.reduce((one, other) => Object.fromEntries([...new Set([...Object.keys(one), ...Object.keys(other)])].map((key) => [key, [...((one[key] as unknown[]) ?? []), ...((other[key] as unknown[]) ?? [])]])), {});
const RCT = "randomized_controlled_trial";

function stateOf(steps: readonly AskStep[]): SearchState {
  const replay = replaySteps(steps);
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  return replay.current;
}
/** One more accepted step for each answer. */
const stepsAfter = (start: readonly AskStep[], ...answers: readonly Row[]) =>
  answers.reduce<readonly AskStep[]>((steps, answer) => {
    const read = readProposal(JSON.stringify(answer), stateOf(steps));
    if (!read.ok) throw new Error(JSON.stringify([answer, read]));
    return [...steps, { kind: "edit", edit: read.edit, without_unsupported: false }];
  }, start);
const stepsFrom = (...answers: readonly Row[]) => stepsAfter([], ...answers);
const searchFrom = (...answers: readonly Row[]) => stateOf(stepsFrom(...answers));
const judge = (message: string, state: SearchState, answer: Row) => judgeAnswer(message, state, JSON.stringify(answer), THIS_YEAR);
/** "change" is run by itself. */
const kindOf = (message: string, state: SearchState, answer: Row) => judge(message, state, answer).kind;
/** These are run by themselves, and the others are not. */
const expectOnly = (message: string, state: SearchState, right: readonly Row[], wrong: readonly Row[]) => {
  for (const answer of right) expect([message, answer, judge(message, state, answer)]).toEqual([message, answer, expect.objectContaining({ kind: "change" })]);
  for (const answer of wrong) expect([message, answer, kindOf(message, state, answer)]).not.toEqual([message, answer, "change"]);
};
/** What a proposal is said to leave undone. */
const missingIn = (message: string, state: SearchState, answer: Row): unknown => (judge(message, state, answer) as { readonly missing?: readonly string[] }).missing;

// ── The browser and the service together ───────────────────────────────────

interface Example {
  readonly name: string;
  readonly request: AskMessageRequest;
  readonly response: Row;
  readonly model_answer: Row;
}
const { examples } = JSON.parse(readFileSync("src/lib/askPaperLume/__fixtures__/examples.json", "utf-8")) as { readonly examples: readonly Example[] };
const named = (name: string) => examples.find((example) => example.name === name) as Example;

function takeIn(session: AskSession, request: AskRequest, response: unknown) {
  const key = request.action === "ask" ? request.request_id : "own";
  const { taken, session: next, ...rest } = receive(begin(session, key, request as AskMessageRequest), key, structuredClone(response));
  expect(taken).toBe(true);
  return { ...rest, session: next };
}
/** The recorded first search: semaglutide (c1), and appetite or hunger (c3). */
const FIRST = takeIn(createSession(), named("first-search").request, named("first-search").response).session;

/** A browser with these steps behind it, and a service whose model gives these answers in turn. */
async function talk(steps: readonly AskStep[], ...replies: Reply[]) {
  const { backend, deps, provider, tester, confirmed } = await setup(...replies);
  backend.answer = (request) => found(request, [paper(1), paper(2)]);
  let session = steps.length === 0 ? createSession() : takeIn(createSession(), runRequest(createSession(), { add: steps }), (await send(deps, runRequest(createSession(), { add: steps }))).body).session;
  backend.searches.length = backend.calls.length = 0;
  let n = 700;
  const exchange = async (request: AskRequest) => {
    const received = takeIn(session, request, (await send(deps, request)).body);
    session = received.session;
    return (received as unknown as { readonly response: Row }).response;
  };
  return {
    backend, provider, tester,
    session: () => session,
    say: (text: string) => exchange(messageRequest(session, { requestId: id((n += 1)), text, selection: DEFAULT, confirmation: confirmed })),
    agree: (proposal: unknown) => exchange(runRequest(session, { add: [proposal as AskStep] })),
    /** Searches, calls of the model, and units used. */
    spent: () => [backend.searches.length, provider.sent.length, tester.used],
  };
}

// ── The examples of the review ─────────────────────────────────────────────

const TWO = stepsFrom(add(R("ER+")), add(R("breast cancer")));
type Reason = AskNotSearched["reason"];
type Held = readonly [what: string, answer: Row, reason: Reason, names: readonly string[], missing: readonly string[], added: readonly string[]];
const EXAMPLES: readonly { readonly message: string; readonly steps: readonly AskStep[]; readonly right: Row; readonly held: readonly Held[] }[] = [
  {
    message: "only since 2020", steps: FIRST.steps, right: years(2020, null),
    held: [
      ["with 2015 to 2018", years(2015, 2018), "direction_unclear", [], ["since 2020"], ["years"]],
      ["with an author", { ...years(2020, null), ...author("Smith") }, "scope_unclear", ["Smith"], [], ["years", "authors"]],
      ["with trials only", { ...years(2020, null), ...design(RCT) }, "scope_unclear", [], [], ["years", "study_design"]],
    ],
  },
  { message: "since 2020", steps: FIRST.steps, right: years(2020, null), held: [["with 2015 and later", years(2015, null), "direction_unclear", [], ["since 2020"], ["years"]]] },
  { message: "nothing before 2018", steps: FIRST.steps, right: years(2018, null), held: [["with 2000 to 2017", years(2000, 2017), "direction_unclear", [], ["nothing before 2018"], ["years"]]] },
  { message: "before 2018", steps: FIRST.steps, right: years(null, 2017), held: [["with 2020 to 2022", years(2020, 2022), "direction_unclear", [], ["before 2018"], ["years"]]] },
  { message: "from 2020 to 2024", steps: FIRST.steps, right: years(2020, 2024), held: [["with 2010 to 2014", years(2010, 2014), "direction_unclear", [], ["from 2020 to 2024"], ["years"]]] },
  {
    message: named("refinement").request.message, steps: FIRST.steps, right: named("refinement").model_answer,
    held: [
      ["with the trials only", design(RCT), "direction_unclear", [], ["since 2020"], ["study_design"]],
      ["with the years only", years(2020, null), "direction_unclear", [], ["randomized trials"], ["years"]],
      ["with the trials of 2015 to 2018", { ...years(2015, 2018), ...design(RCT) }, "direction_unclear", [], ["since 2020"], ["years", "study_design"]],
    ],
  },
  // The same message, where the search is limited to two designs already. One of them would stay.
  {
    message: named("refinement").request.message, steps: stepsAfter(FIRST.steps, design(RCT, "systematic_review")), right: named("refinement").model_answer,
    held: [["with the years only, beside systematic reviews", years(2020, null), "direction_unclear", [], ["Only randomized trials"], ["years"]]],
  },
  { message: "breast cancer minus ER+", steps: [], right: add(R("breast cancer"), X("ER+")), held: [["with both", add(R("breast cancer"), R("ER+")), "direction_unclear", ["ER+"], [], ["+breast cancer", "+ER+"]]] },
  { message: "exclude reviews", steps: TWO, right: add(X("reviews")), held: [["without adults as well", add(X("reviews"), X("adults")), "scope_unclear", ["adults"], [], ["-reviews", "-adults"]]] },
  { message: "exclude reviews and case reports", steps: TWO, right: add(X("reviews"), X("case reports")), held: [["without reviews only", add(X("reviews")), "direction_unclear", [], ["case reports"], ["-reviews"]]] },
  { message: "do not exclude reviews", steps: [...TWO, ...stepsFrom(add(R("ER+")), add(R("breast cancer")), add(X("reviews"))).slice(2)], right: { remove_concepts: ["c5"] }, held: [["with nothing but reviews", { replace_concepts: [{ ref: "c5", ...R("reviews") }] }, "direction_unclear", ["reviews"], [], []]] },
  // From the same search without the exclusion, where there is nothing to do for such a message.
  { message: "do not exclude reviews", steps: TWO, right: add(), held: [["with nothing but reviews, which were not left out", add(R("reviews")), "direction_unclear", ["reviews"], [], ["+reviews"]]] },
];
const partsOf = (change: unknown) => (change as { added: readonly { kind: string; role?: string; terms?: readonly { text: string }[] }[] }).added.map(({ kind, role, terms = [] }) => (kind === "concept" ? (role === "require" ? "+" : "-") + terms.map(({ text }) => text).join("|") : kind));

describe("a proposal that misses what the message says", () => {
  const HELD = EXAMPLES.flatMap(({ message, steps, right, held }) => held.map(([what, answer, reason, names, missing, added]) => ({ message, steps, right, what, answer, reason, names, missing, added })));

  it.each(HELD)("is not searched, and says what it would do and what not: $message, $what", async ({ message, steps, answer, reason, names, missing, added }) => {
    expect(judge(message, stateOf(steps), answer)).toMatchObject({ kind: "refused", reason, names, missing, proposal: { kind: "edit", without_unsupported: false } });

    const chat = await talk(steps, answer, "nobody asks twice");
    const before = chat.session();
    const response = await chat.say(message);
    expect(response).toMatchObject({ outcome: "not_searched", reason, names, missing, charge: "returned", base_revision: steps.length });
    expect([partsOf(response.change), response.answer, response.step]).toEqual([added, undefined, undefined]);
    // No search, one call of the model, and the unit went back. Nothing was tried again.
    expect([chat.spent(), chat.backend.count("claim"), chat.backend.count("settle")]).toEqual([[0, 1, 0], 1, 1]);
    // The browser still has the search it had, and its papers.
    expect(chat.session()).toEqual(before);
  });

  it.each(HELD)("is searched once when the user agrees to it, without a model: $message, $what", async ({ message, steps, answer }) => {
    const chat = await talk(steps, answer);
    const { proposal } = await chat.say(message);
    const response = await chat.agree(proposal);
    expect([response.outcome, chat.spent()]).toEqual(["ran", [1, 1, 0]]);
    const { steps: now, state, last } = chat.session();
    expect([now.length, now.at(-1), state.revision, last?.answer.total]).toEqual([steps.length + 1, proposal, steps.length + 1, 2]);
    // It is a step like any other, and the same one cannot be taken twice.
    expect(replaySteps([...now, proposal as AskStep]).ok).toBe(false);
  });

  it.each(HELD.filter(({ right }) => Object.values(right).some((list) => (list as unknown[]).length > 0)))("makes way for one that does it, which runs by itself: $message, $what", async ({ message, steps, answer, right }) => {
    const chat = await talk(steps, answer, right);
    await chat.say(message);
    expect(await chat.say(message)).toMatchObject({ outcome: "answered", charge: "counted", search: { revision: steps.length + 1 } });
    expect(chat.spent()).toEqual([1, 2, 1]);
  });

  it("is told apart from the look at the picked filters, which reads none of it", async () => {
    const limit: LocalLimit = { kind: "projects", include: [id(71)], match: "any", exclude: [] };
    const chat = await talk([...FIRST.steps, { kind: "set_filter", limit }], years(2015, 2018), years(2020, null));
    expect(await chat.say("only since 2020")).toMatchObject({ outcome: "not_searched", missing: ["since 2020"] });
    // One read for the Project, without the topics of the search and without the years of the proposal.
    expect(chat.backend.searches.map(({ concepts, limits, page }) => [concepts.length, Object.keys(limits), page.limit])).toEqual([[0, ["projects"], 1]]);
    await chat.say("only since 2020");
    expect(chat.backend.searches.slice(1).map(({ concepts, limits }) => [concepts.length, limits.years])).toEqual([[0, undefined], [2, { from: 2020, to: null }]]);
  });
});

describe("the recorded conversation", () => {
  it("still goes from 8 papers to 2 by itself", () => {
    const { request, model_answer, response } = named("refinement");
    expect([FIRST.last?.answer.total, FIRST.state.revision, kindOf(request.message, FIRST.state, model_answer)]).toEqual([8, 1, "change"]);
    const { session } = takeIn(FIRST, request, response);
    expect([session.last?.answer.total, session.state.revision]).toEqual([2, 2]);
  });
});

// ── Years ──────────────────────────────────────────────────────────────────

type Ends = readonly [from: number | null, to: number | null];
/** One wording for each way to say it. Y and Z are years, P the year before Y and N the one behind it. */
const SAID = {
  since: ["only since Y", "papers from Y onwards", "Y or newer", "nothing before Y", "exclude anything published before Y", "after P", "limit it to papers since Y", "make that since Y", "not before Y please"],
  until: ["until Y", "no later than Y", "nothing after Y", "before N", "only papers older than N", "Y or earlier", "drop papers after Y"],
  range: ["from Y to Z", "only between Y and Z", "Y\u2013Z", "papers published from Y until Z", "limit to Y-Z"],
} as const;
const fill = (shape: string, y: number, z: number) => shape.replace(/\b[YZPN]\b/g, (letter) => String({ Y: y, Z: z, P: y - 1, N: y + 1 }[letter]));
/** What has to come of it. An end that was there and is not spoken of stays, unless it no longer fits. */
function endsFor(kind: keyof typeof SAID, y: number, z: number, [from, to]: Ends): Ends {
  if (kind === "since") return [y, to !== null && to >= y ? to : null];
  return kind === "until" ? [from !== null && from <= y ? from : null, y] : [y, z];
}
const MORE: Readonly<Record<string, Row>> = {
  "an author": author("Smith"), "a journal": { set_journals: [{ names: ["Gut"] }] }, "a study design": design(RCT), "an age": { set_indexed_age: [{ rule: "require_adult" }] }, "the notes": { set_notes: [{ present: true }] },
  "a topic": add(R("obesity")), "an exclusion": add(X("stroke")), "another name for a topic": { add_terms: [{ ref: "c1", terms: words("weight loss") }] }, "one topic less": { remove_concepts: ["c1"] }, "one exclusion less": { remove_concepts: ["c5"] },
};

describe("the years of a message", () => {
  const topics = [add(R("semaglutide"), R("appetite")), add(X("rash"))];
  const from = (ends: Ends) => searchFrom(...topics, ...(ends[0] === null && ends[1] === null ? [] : [years(...ends)]));

  describe.each(Object.keys(SAID) as (keyof typeof SAID)[])("%s", (kind) => {
    it.each(SAID[kind])("both ends have to be right, whatever was there before: %s", (shape) => {
      for (const [y, z] of [[2020, 2023], [2009, 2012]]) {
        const message = fill(shape, y, z);
        const before: readonly Ends[] = [[null, null], [y - 5, null], [null, z + 2], [y - 5, z + 2], [y - 9, y - 4], [z + 1, z + 3]];
        for (const old of before) {
          const right = endsFor(kind, y, z, old);
          const state = from(old);
          const wrong: readonly Ends[] = [[y - 1, right[1]], [y + 1, right[1]], [right[0], y - 1], [right[0], (right[1] ?? y) + 1], [null, y], [y, null], [y, y + 2], [y - 2, y], [y - 5, y - 2], [z + 2, z + 4]];
          const isSame = (one: Ends, other: Ends) => one[0] === other[0] && one[1] === other[1];
          const isOther = (ends: Ends) => !isSame(ends, right) && !isSame(ends, old) && (ends[0] === null || ends[1] === null || ends[0] <= ends[1]) && !(shape.startsWith("make") && ends[0] === y && ends[1] === null);
          const told = (ends: Ends) => [message, old, ends, kindOf(message, state, years(...ends))];
          if (!isSame(right, old)) expect(told(right)).toEqual([message, old, right, "change"]);
          for (const ends of wrong.filter(isOther)) expect(told(ends)).toEqual([message, old, ends, "refused"]);
        }
        // And nothing else may come or go with them.
        for (const [what, more] of Object.entries(MORE)) expect([message, what, kindOf(message, from([null, null]), all(years(...endsFor(kind, y, z, [null, null])), more))]).toEqual([message, what, "refused"]);
      }
    });
  });

  it("an upper end that was there stays, unless the message replaces the years", () => {
    const state = from([2015, 2022]);
    const outcomes = (message: string) => [years(2020, 2022), years(2020, null)].map((answer) => kindOf(message, state, answer));
    expect(outcomes("since 2020")).toEqual(["change", "refused"]);
    expect(outcomes("make that since 2020")).toEqual(["change", "change"]);
    expect(outcomes("2020 to present")).toEqual(["refused", "change"]);
    // It does not go with the new one.
    expect(kindOf("since 2020", from([2015, 2018]), years(2020, null))).toBe("change");
    // What is added makes them more.
    expect([years(2012, 2022), years(2012, 2014), years(2010, 2022)].map((answer) => kindOf("also 2012 to 2014", state, answer))).toEqual(["change", "refused", "refused"]);
  });

  it("are added to those that were there, or take the place of one", () => {
    const outcomes = (message: string, old: Ends, ...ends: Ends[]) => [message, ...ends.map(([a, b]) => kindOf(message, from(old), years(a, b)))];
    for (const message of ["2023 as well", "also 2023", "2023 too", "add 2023", "include 2023", "extend it to 2023", "stretch the years to 2023", "please widen the range to 2023"]) expect(outcomes(message, [2020, 2022], [2020, 2023], [2020, null], [2023, 2023], [null, 2023], [2019, 2023])).toEqual([message, "change", "refused", "refused", "refused", "refused"]);
    for (const message of ["expand the search to 2010", "extend it back to 2010", "go back to 2010", "start at 2010"]) expect(outcomes(message, [2018, 2022], [2010, 2022], [2018, 2010 + 12 + 1], [null, 2010], [2010, 2010], [2009, 2022])).toEqual([message, "change", "refused", "refused", "refused", "refused"]);
    // A year alone takes the place of the only one there is. Of two it could be either.
    for (const message of ["make it 2015", "change 2018 to 2015", "2015 instead"]) {
      expect(outcomes(message, [2018, null], [2015, null], [null, 2015], [2015, 2015], [2014, null])).toEqual([message, "change", "refused", "refused", "refused"]);
      expect(outcomes(message, [null, 2018], [null, 2015], [2015, null], [2015, 2015])).toEqual([message, "change", "refused", "refused"]);
      expect(outcomes(message, [2012, 2018], [2015, 2018], [2012, 2015], [2015, 2015])).toEqual([message, "refused", "refused", "refused"]);
    }
    // "Also" speaks of the reviews here, and "extend" of the years.
    const trials = searchFrom(...topics, design(RCT), years(2015, null));
    expect([["meta_analysis", RCT], ["meta_analysis"]].map((designs) => kindOf("make it 2018 to 2022, and also allow meta-analyses", trials, all(years(2018, 2022), design(...(designs as StudyDesign[])))))).toEqual(["change", "refused"]);
    expect([["meta_analysis"], ["meta_analysis", RCT]].map((designs) => kindOf("change to meta-analyses and extend the years to 2010", trials, all(years(2010, null), design(...(designs as StudyDesign[])))))).toEqual(["change", "refused"]);
  });

  it("have a beginning that can be set, and an end that can", () => {
    const outcomes = (message: string, ...ends: Ends[]) => [message, ...ends.map(([a, b]) => kindOf(message, from([2016, 2022]), years(a, b)))];
    for (const message of ["change the start year to 2012", "set the start to 2012", "oops, the start should have been 2012"]) expect(outcomes(message, [2012, 2022], [2016, 2012 + 12], [null, 2022], [2012, null], [2012, 2012])).toEqual([message, "change", "refused", "refused", "refused", "refused"]);
    for (const message of ["change the end year to 2024", "the end should be 2024"]) expect(outcomes(message, [2016, 2024], [2024, null], [2016, null], [2024, 2024])).toEqual([message, "change", "refused", "refused", "refused"]);
  });

  it("have ends that change one by one", () => {
    const outcomes = (message: string, old: Ends, ...ends: Ends[]) => [message, ...ends.map(([a, b]) => kindOf(message, from(old), years(a, b)))];
    // The other end stays, also when this one is replaced, and whatever comes "as well".
    for (const message of ["start in 2010 instead", "let it begin in 2010 instead of 2005", "change the lower limit to 2010", "make 2010 the first year instead"]) expect(outcomes(message, [2005, 2018], [2010, 2018], [2010, null], [null, 2018], [2005, 2010])).toEqual([message, "change", "refused", "refused", "refused"]);
    for (const message of ["end in 2015 instead", "stop at 2015 rather than 2018", "cap it at 2015", "make 2015 the last year"]) expect(outcomes(message, [2005, 2018], [2005, 2015], [null, 2015], [2005, null], [2015, 2018])).toEqual([message, "change", "refused", "refused", "refused"]);
    for (const message of ["an upper limit of 2019 as well", "also stop at 2019", "2019 as the last year too"]) expect(outcomes(message, [2012, null], [2012, 2019], [null, 2019], [2019, null])).toEqual([message, "change", "refused", "refused"]);
    for (const message of ["also nothing before 2015", "nothing before 2015 as well"]) expect(outcomes(message, [2010, 2020], [2015, 2020], [2015, null], [null, 2014])).toEqual([message, "change", "refused", "refused"]);
  });

  it.each([
    ...["remove", "delete", "drop", "skip", "ignore", "disregard", "forget", "forget about", "lift", "take away", "get rid of", "clear", "reset", "don't cap", "don't limit", "don't set"].map((order) => `${order} the END`),
    ...["no END", "without an END", "without any END", "leave the END open", "the END is open", "the END can be open", "the END stays open", "the END doesn't matter", "the END is not important", "the END is irrelevant", "the END is unimportant"],
  ])("have ends that can be taken away one by one: %s", (shape) => {
    const old = from([2005, 2018]);
    const [noEnd, noStart]: readonly Ends[] = [[2005, null], [null, 2018]];
    for (const [end, right, other] of [...["upper limit", "final year", "end date"].map((end) => [end, noEnd, noStart] as const), ...["lower bound", "first year", "start year"].map((end) => [end, noStart, noEnd] as const)]) {
      const message = shape.replace("END", end);
      expectOnly(message, old, [years(...right)], [years(...other), { remove_limits: ["years"] }, years(2005, 2020), add(R("sleep"))]);
      // While the other one changes, and is named when it stays.
      const both = `${right[1] === null ? "start in 2010" : "end in 2015"} and ${message}`;
      const [changed, left]: readonly Ends[] = right[1] === null ? [[2010, null], [2010, 2018]] : [[null, 2015], [2005, 2015]];
      expectOnly(both, old, [years(...changed)], [years(...left), years(...right)]);
      expect([both, (missingIn(both, old, years(...left)) as string[]).some((words) => words.includes(end))]).toEqual([both, true]);
    }
  });
  it.each([
    ...["lower limit", "lower bound", "lower end", "bottom limit", "bottom end", "first year", "earliest year", "start", "start year", "start date", "beginning"].map((end) => ["from", end] as const),
    ...["upper limit", "upper bound", "upper end", "top limit", "top end", "final year", "latest year", "end", "end year", "end date"].map((end) => ["to", end] as const),
  ])("have ends with many names: %s is the %s", (which, end) => {
    const [right, other]: readonly Ends[] = which === "from" ? [[null, 2018], [2005, null]] : [[2005, null], [null, 2018]];
    for (const message of [`drop the ${end}`, `no ${end} please`, `remove my ${end}`, `the ${end} does not matter`]) expectOnly(message, from([2005, 2018]), [years(...right)], [years(...other), { remove_limits: ["years"] }]);
  });
  it("are shown first when \"the last year\" can be the end of a limit or the year that has just gone", () => {
    expectOnly("remove the last year", from([2005, 2018]), [], [years(2005, null), years(2005, 2017), { remove_limits: ["years"] }]);
  });

  it.each(["forget the years", "drop the dates", "clear all years", "ignore the year", "forget the years please"])("can all be taken away, and nothing else says so: %s", (order) => {
    const state = searchFrom(...topics, years(2018, 2024));
    for (const reason of ["because there are too few", "since I need more", "as they are too few"]) expectOnly(`${order} ${reason}`, state, [{ remove_limits: ["years"] }], [years(2018, null), add(R("sleep"))]);
    for (const message of [`${order}, just RCTs now`, `${order} and show only RCTs`]) {
      expectOnly(message, state, [all(design(RCT), { remove_limits: ["years"] })], [design(RCT), { remove_limits: ["years"] }]);
      expect(missingIn(message, state, design(RCT))).toEqual([order.replace(" please", "")]);
    }
    expectOnly(`${order} before 2020`, state, order.startsWith("clear") ? [] : [years(2020, 2024)], [{ remove_limits: ["years"] }]);
  });

  it("are asked for beside what is only permitted", () => {
    const state = searchFrom(add(R("sleep"), X("reviews")));
    const back = { remove_concepts: [state.plan.concepts.find(({ role }) => role === "exclude")!.ref] };
    for (const message of ["do not exclude reviews, and start in 2015", "do not exclude reviews and cap it at 2015", "don't leave out reviews, and nothing before 2015"]) {
      const limit = message.includes("cap") ? years(null, 2015) : years(2015, null);
      expectOnly(message, state, [all(back, limit)], [back, limit, all(back, years(2016, 2020))]);
    }
    // And "too" or "instead" behind the one says nothing of the other.
    expectOnly("since 2010, but pain is fine too", from([2005, 2018]), [years(2010, 2018)], [years(2005, 2018), years(2010, null)]);
    expectOnly("end in 2015 instead, and case reports are fine", searchFrom(...topics, years(2005, 2018), design(RCT)), [all(years(2005, 2015), design(RCT, "case_report"))], [years(2005, 2015), all(years(2005, 2015), design("case_report"))]);
    // A "don't" belongs to what stands behind it.
    expectOnly("papers on pain but don't cap the end", from([2005, 2018]), [all(add(R("pain")), years(2005, null))], [add(R("pain")), all(add(X("pain")), years(2005, null))]);
  });

  it("can be said as a condition, or as an order to cut", () => {
    for (const message of ["I don't mind older papers as long as they're after 2009", "older papers are not a problem provided they are after 2009", "cut everything before 2010", "no further back than 2010"]) expect([message, ...[years(2010, null), years(null, 2009), years(2009, null), { remove_limits: ["years"] }].map((answer) => kindOf(message, from([2015, null]), answer))]).toEqual([message, "change", "refused", "refused", "refused"]);
    // Aspirin cuts a risk, and leaves nothing out.
    expect(kindOf("does aspirin cut the risk of stroke?", searchFrom(), add(R("aspirin"), R("stroke")))).toBe("change");
  });

  it("can be taken back, and then nothing else goes", () => {
    const state = searchFrom(...topics, years(2015, null), design(RCT));
    for (const message of ["any year", "remove the year limit", "older papers too", "the year does not matter"]) {
      expect([message, kindOf(message, state, { remove_limits: ["years"] }), kindOf(message, state, { remove_limits: ["years", "study_design"] })]).toEqual([message, "change", "refused"]);
    }
    expect(kindOf("only in women", state, { ...add(R("women")), remove_limits: ["years"] })).toBe("refused");
    // What is fine stays.
    for (const [message, right] of [["the years are fine, but take the design restriction off", "study_design"], ["the years are fine, drop the RCT filter", "study_design"]] as const) expect([message, ...[[right], ["years"], ["years", "study_design"]].map((limits) => kindOf(message, state, { remove_limits: limits }))]).toEqual([message, "change", "refused", "refused"]);
  });

  it("are not guessed from a number that may be something else", () => {
    // Right without a limit, and held with one.
    for (const [message, topic, year] of [
      ["patients born after 1950", "born after 1950", 1950], ["metformin 2000 mg", "metformin", 2000], ["NHANES 2005-2010", "NHANES", 2005], ["the 2015 Dietary Guidelines", "Dietary Guidelines", 2015], ["obesity in over 2000 participants", "obesity", 2000],
      ["obesity followed for 2 years", "obesity", 2025], ["obesity between 18 and 65 years", "obesity", 2018], ["a 1500 kcal diet", "1500 kcal diet", 1500], ["HIV treated before 2000", "HIV", 2000], ["obesity, data collected from 2010 to 2015", "obesity", 2010], ["NCT02000123", "NCT02000123", 2000],
    ] as const) {
      expect([message, kindOf(message, searchFrom(), add(R(topic))), kindOf(message, searchFrom(), { ...add(R(topic)), ...years(year, null) })]).toEqual([message, "change", "refused"]);
    }
    // The user decides what "recent" is, and what a year alone is for.
    for (const message of ["only recent papers", "2020"]) expect([message, kindOf(message, from([null, null]), years(2020, null))]).toEqual([message, "refused"]);
  });
});

describe("the years of papers that are left out", () => {
  const S = searchFrom(add(R("semaglutide")));
  const YEARS = [2012, 2018, 2021] as const;
  it.each(["exclude reviews and anything before Y", "exclude reviews and papers before Y", "no reviews or papers older than Y", "no reviews and nothing before Y", "leave out reviews and everything older than Y", "exclude reviews, and studies published before Y", "exclude reviews, anything before Y"])("are old ones, beside something else: %s", (shape) => {
    for (const y of YEARS) {
      const message = fill(shape, y, y);
      const right = all(add(X("reviews")), years(y, null));
      expectOnly(message, S, [right], [all(add(X("reviews")), years(null, y - 1)), all(add(X("reviews")), years(y + 1, null)), add(X("reviews")), years(y, null), all(right, design(RCT))]);
    }
  });
  it.each(["exclude older papers (before Y)", "exclude older papers, i.e. before Y", "no old papers (i.e. before Y)", "exclude older papers, before Y", "exclude papers (before Y)", "no older studies (that is, before Y)", "leave out the early papers (older than Y)"])("are said in brackets or behind a comma: %s", (shape) => {
    for (const y of YEARS) expectOnly(fill(shape, y, y), S, [years(y, null)], [years(null, y - 1), years(null, y), years(y + 1, null), add(X("reviews"))]);
  });
  it("are the new ones, or those that stay", () => {
    for (const y of YEARS) {
      for (const shape of ["exclude recent papers (since Y)", "no newer papers (after P)"]) expectOnly(fill(shape, y, y), S, [years(null, y - 1)], [years(y, null), years(y - 1, null)]);
      for (const shape of ["exclude older papers (since Y)", "no older papers, since Y"]) expectOnly(fill(shape, y, y), S, [years(y, null)], [years(null, y - 1), years(y - 1, null)]);
      expectOnly(fill("no newer papers (before Y)", y, y), S, [years(null, y - 1)], [years(y, null)]);
      // "Since" in brackets says which ones stay of the old ones, and which ones go of the new.
      for (const old of ["old", "older", "oldest", "early", "earlier", "outdated"]) expectOnly(fill(`exclude ${old} papers (since Y)`, y, y), S, [years(y, null)], [years(null, y - 1)]);
      for (const recent of ["new", "newer", "newest", "recent", "later", "latest"]) for (const word of ["since", "before"]) expectOnly(fill(`exclude ${recent} papers (${word} Y)`, y, y), S, [years(null, y - 1)], [years(y, null)]);
    }
  });

  const OLD_ONES = ["no A before Y", "exclude A before Y", "no A older than Y", "no A from before Y", "exclude A published before Y", "exclude A (before Y)", "leave out A up to P", "drop the A before Y", "exclude old A, before Y", "no older A, i.e. before Y"] as const;
  it.each(OLD_ONES)("cannot be left out of one kind of paper only: %s", (shape) => {
    for (const [n, a] of ["reviews", "case reports", "insomnia papers"].entries()) {
      const [message, y] = [fill(shape, YEARS[n], YEARS[n]).replace(/\bA\b/, a), YEARS[n]];
      const out = add(X(a.replace(" papers", "")));
      for (const answer of [out, years(y, null), years(null, y - 1), all(out, years(null, y - 1)), all(out, years(y, null))]) {
        expect([message, answer, kindOf(message, S, answer)]).toEqual([message, answer, "refused"]);
        // The user is told of the years, in the words of the message.
        expect([message, answer, JSON.stringify(missingIn(message, S, answer))]).toEqual([message, answer, expect.stringContaining(String(shape.endsWith("P") ? y - 1 : y))]);
      }
    }
  });
  it.each(OLD_ONES)("can be left out of a search that has no other papers: %s", (shape) => {
    for (const y of YEARS) for (const [a, before] of [["trials", design(RCT, "clinical_trial")], ["reviews", design("review")], ["trials", add(R("trials"))], ["guidelines", design("practice_guideline")], ["insomnia papers", add(R("insomnia"))]] as const) {
      const message = fill(shape, y, y).replace(/\bA\b/, a);
      const out = add(X(a.replace(" papers", "")));
      expectOnly(message, searchFrom(add(R("semaglutide")), before), [years(y, null)], [years(null, y - 1), years(y + 1, null), out, all(out, years(null, y - 1)), all(years(y, null), author("Smith"))]);
    }
  });
  it.each(["A before Y should be excluded", "A before Y are not needed", "leave A from before Y out", "A older than Y can be left out"])("are left out by a word behind them: %s", (shape) => {
    for (const y of YEARS) {
      const reviews = fill(shape, y, y).replace(/\bA\b/, "reviews");
      for (const answer of [add(X("reviews")), years(y, null), years(null, y - 1), all(add(X("reviews")), years(null, y - 1))]) expect([reviews, answer, kindOf(reviews, S, answer)]).toEqual([reviews, answer, "refused"]);
      expectOnly(reviews, searchFrom(add(R("semaglutide")), design("review")), [years(y, null)], [years(null, y - 1), years(y + 1, null)]);
      expectOnly(fill(shape, y, y).replace(/\bA\b/, "papers"), S, [years(y, null)], [years(null, y - 1), years(y + 1, null)]);
    }
  });
  it("are left out of a topic and a design only if the search has both", () => {
    for (const y of YEARS) for (const shape of ["no semaglutide trials before Y", "exclude trials of semaglutide before Y"]) {
      const message = fill(shape, y, y);
      expectOnly(message, searchFrom(add(R("semaglutide")), design(RCT, "clinical_trial")), [years(y, null)], [years(null, y - 1)]);
      for (const other of [S, searchFrom(add(R("sleep")), design(RCT, "clinical_trial")), searchFrom(add(R("sleep")))]) expectOnly(message, other, [], [years(y, null), years(null, y - 1)]);
    }
  });
  it("are not those in front of something else that is left out", () => {
    for (const y of YEARS) for (const shape of ["papers before N with reviews excluded", "before N, reviews excluded", "papers before N, reviews should be excluded"]) expectOnly(fill(shape, y, y), S, [all(add(X("reviews")), years(null, y))], [all(add(X("reviews")), years(y + 1, null)), add(X("reviews")), years(null, y)]);
  });
  it.each<[shape: string, from: 0 | null]>([["no A, before N", null], ["no A, and only before N", null], ["before N, no A", null], ["no A since Y", 0], ["no A, since Y", 0], ["no A (since Y)", 0], ["no A, only papers since Y", 0]])("are those of the papers that stay, behind a comma and with a first year: %s", (shape, from) => {
    for (const y of YEARS) for (const a of ["reviews", "case reports", "surgery"]) {
      const right = from === null ? years(null, y) : years(y, null);
      expectOnly(fill(shape, y, y).replace(/\bA\b/, a), S, [all(add(X(a)), right)], [all(add(X(a)), from === null ? years(y + 1, null) : years(null, y - 1)), add(X(a)), right]);
    }
  });
});

// ── Study designs, alone and with years ────────────────────────────────────

const DESIGNS: readonly (readonly [words: string, right: StudyDesign, other: StudyDesign])[] = [
  ["randomized trials", RCT, "systematic_review"], ["RCTs", RCT, "observational_study"], ["systematic reviews", "systematic_review", "review"], ["meta-analyses", "meta_analysis", "systematic_review"], ["case reports", "case_report", "review"],
  ["cohort studies", "observational_study", RCT], ["clinical trials", "clinical_trial", RCT], ["practice guidelines", "practice_guideline", "review"], ["narrative reviews", "review", "systematic_review"],
];

describe("the study design of a message", () => {
  const S = searchFrom(add(R("semaglutide")));

  it.each(DESIGNS)("is this one and no other: %s", (words, right, other) => {
    for (const shape of ["only D", "D only", "limit it to D", "I only want D."]) {
      const message = shape.replace("D", words);
      for (const state of [S, searchFrom(add(R("semaglutide")), design(other))]) {
        // Randomized trials are clinical trials, and a limit to these finds them already.
        const both = words === "clinical trials" ? design(right, "observational_study") : design(right, other);
        const kinds = [design(right), both, { set_study_design: [{ designs: [right], include_unconfirmed: true }] }, all(design(right), years(2020, null)), all(design(right), author("Smith"))].map((answer) => kindOf(message, state, answer));
        expect([message, ...kinds]).toEqual([message, "change", "refused", "refused", "refused", "refused"]);
      }
      expect([message, kindOf(message, S, design(other))]).toEqual([message, "refused"]);
    }
  });

  it.each(DESIGNS)("goes with the years of the message: %s", (words, right, other) => {
    for (const [shape, from] of [["Only D published since Y.", 2018], ["D from Y onwards", 2011], ["nothing before Y, only D", 2003], ["D published in or after Y", 2021]] as const) {
      const message = fill(shape, from, from).replace("D", words);
      for (const state of [S, searchFrom(add(R("semaglutide")), design(other)), searchFrom(add(R("semaglutide")), years(1999, null))]) {
        const both = all(design(right), years(from, null));
        expect([message, kindOf(message, state, both)]).toEqual([message, "change"]);
        for (const answer of [design(right), years(from, null), all(design(right), years(from - 1, null)), all(design(right), years(from - 5, from - 2)), all(design(other), years(from, null)), all(both, add(X("stroke")))]) expect([message, answer, kindOf(message, state, answer)]).toEqual([message, answer, "refused"]);
      }
      // What is there already needs no operation. Other years are not.
      expect([message, kindOf(message, searchFrom(add(R("semaglutide")), design(right)), years(from, null)), kindOf(message, searchFrom(add(R("semaglutide")), years(from, null)), design(right)), kindOf(message, searchFrom(add(R("semaglutide")), years(from - 3, null)), design(right))]).toEqual([message, "change", "change", "refused"]);
    }
  });

  it.each(["cap it at 2010 and reviews only", "upper limit of 2010 and reviews only because there are too many", "stroke up to 2010 and reviews only, thanks"])("is asked for with an \"only\" behind it, whatever stands before: %s", (message) => {
    const [state, limit] = [searchFrom(add(R("sleep"))), message.startsWith("stroke") ? all(years(null, 2010), add(R("stroke"))) : years(null, 2010)];
    expectOnly(message, state, [all(limit, design("review"))], [limit, design("review")]);
    expect(missingIn(message, state, limit)).toEqual(["reviews"]);
  });

  it("is asked for, and not only named", () => {
    // A word on the way needs no limit, and a topic can have it instead.
    for (const [message, ...topics] of [["peer reviews of grant applications", "grant applications"], ["the trials registry and its use", "trials registry"], ["adherence to guidelines", "adherence", "guidelines"], ["randomized trials of semaglutide", "randomized trials", "semaglutide"]]) expect([message, kindOf(message, searchFrom(), add(...topics.map((text) => R(text))))]).toEqual([message, "change"]);
    // "Reviews of trials" are reviews, and systematic reviews are only some of them.
    expect([design("review"), design("review", "systematic_review"), design("systematic_review"), design(RCT)].map((answer) => kindOf("reviews of randomized trials", S, answer))).toEqual(["change", "change", "refused", "refused"]);
    // One that the user works on is not asked for.
    for (const words of ["a guideline update", "the review process"]) expect([words, kindOf(`For ${words} I need the RCTs`, S, design(RCT)), kindOf(`For ${words} I need the RCTs`, S, design(RCT, words.includes("review") ? "review" : "practice_guideline"))]).toEqual([words, "change", "refused"]);
    for (const words of ["I'm updating a systematic review", "for our systematic review", "writing up the systematic review"]) {
      const message = `${words}, so I need the RCTs`;
      expect([message, kindOf(message, S, design(RCT)), kindOf(message, S, design(RCT, "systematic_review"))]).toEqual([message, "change", "refused"]);
    }
    expect([design("systematic_review"), years(2020, null)].map((answer) => kindOf("I'm looking for a systematic review", S, answer))).toEqual(["change", "refused"]);
  });

  it.each(["review articles", "review papers", "clinical guidelines", "treatment guidelines", "clinical practice guidelines"])("has more than one name: %s", (words) => {
    const right: StudyDesign = words.startsWith("review") ? "review" : "practice_guideline";
    expect([design(right), design("systematic_review"), {}].map((answer) => kindOf(`${words} on obesity`, S, { ...add(R("obesity")), ...answer }))).toEqual(["change", "refused", "refused"]);
  });

  it.each<[message: string, before: StudyDesign, right: readonly StudyDesign[], ...wrong: (readonly StudyDesign[])[]]>([
    ["observational studies instead", RCT, ["observational_study"], [RCT, "observational_study"]],
    ["switch from case reports to clinical trials", "case_report", ["clinical_trial"], ["case_report", "clinical_trial"]],
    ["change the case reports to RCTs", "case_report", [RCT], ["case_report", RCT]],
    ["not just RCTs, observational studies are fine too", RCT, [RCT, "observational_study"], ["observational_study"]],
    ["add meta-analyses", RCT, [RCT, "meta_analysis"], ["meta_analysis"]],
    ["meta-analyses too", RCT, [RCT, "meta_analysis"], ["meta_analysis"]],
    ["include meta-analyses as well", RCT, [RCT, "meta_analysis"], ["meta_analysis"]],
    ["plus meta-analyses", RCT, [RCT, "meta_analysis"], ["meta_analysis"]],
    ["include only meta-analyses", RCT, ["meta_analysis"], [RCT, "meta_analysis"]],
    ["RCTs and systematic reviews, nothing else", "case_report", [RCT, "systematic_review"], [RCT], ["case_report", RCT, "systematic_review"]],
    ["RCTs, no other study types", "case_report", [RCT], ["case_report", RCT], ["review"]],
    ["RCTs please, and nothing more", "case_report", [RCT], ["case_report", RCT]],
  ])("takes the place of another one, or stands beside it: %s", (message, before, right, ...wrong) => {
    const state = searchFrom(add(R("semaglutide")), design(before));
    expect([right, ...wrong].map((designs) => [designs, kindOf(message, state, design(...designs))])).toEqual([[right, "change"], ...wrong.map((designs) => [designs, "refused"])]);
  });

  it("stands alone behind an \"only\", whatever was there before", () => {
    const [both, now] = [searchFrom(add(R("sleep")), all(design(RCT, "systematic_review"), years(2005, null))), years(2019, null)];
    const ONLY = ["RCTs only, since 2019", "only RCTs since 2019", "just RCTs, and since 2019", "I only want RCTs since 2019", "only sleep RCTs since 2019", "limit it to RCTs since 2019", "please restrict the search to RCTs, since 2019", "exclusively RCTs, since 2019", "Two changes: RCTs only, and the years should begin with 2019.", "only show me RCTs, nothing before 2019"];
    for (const message of ONLY) expectOnly(message, both, [all(design(RCT), now)], [now, design(RCT), all(design("systematic_review"), now)]);
    expectOnly("RCTs only, no children", both, [all(design(RCT), add(X("children")))], [add(X("children"))]);
    expect(["RCTs only, since 2019", "Please limit it to RCTs, since 2019", "since 2019, just the RCTs"].map((message) => missingIn(message, both, now))).toEqual([["RCTs only"], ["limit it to RCTs"], ["just the RCTs"]]);
    // Nothing else is left beside it, or nobody says that nothing else may be there.
    for (const message of ["only RCTs and systematic reviews, since 2019", "RCTs and systematic reviews only, since 2019", "only since 2019", "RCTs since 2019", "just add RCTs, since 2019", "only since 2019, and the RCTs can stay", "keep the RCTs, only since 2019", "only since 2019 and RCTs are fine", "not only RCTs, but since 2019", "that gave only three RCTs, so since 2019"]) expectOnly(message, both, [now], [all(design("review"), now)]);
    expectOnly("trials only, since 2019", searchFrom(add(R("sleep")), design(RCT, "clinical_trial")), [now], []);
    expectOnly("RCTs only, since 2019", searchFrom(add(R("sleep")), design(RCT)), [now], []);
    expectOnly("RCTs only, since 2019", searchFrom(add(R("sleep")), design(RCT, "clinical_trial")), [all(design(RCT), now)], [now]);
  });

  it("can be a part of another one, and is still found with that", () => {
    // In the database, a clinical trial may be randomized, and a review systematic.
    const S = searchFrom(add(R("sleep")));
    expectOnly("reviews but not systematic reviews", S, [all(design("review"), add(X("systematic reviews")))], [design("review"), design("review", "systematic_review"), design("systematic_review")]);
    expectOnly("clinical trials but no RCTs", S, [all(design("clinical_trial"), add(X("RCTs")))], [design("clinical_trial"), design(RCT, "clinical_trial"), design(RCT)]);
    expectOnly("trials that are not randomized", S, [all(design("clinical_trial"), add(X("randomized")))], [design("clinical_trial"), design(RCT)]);
    expect([missingIn("reviews but not systematic reviews", S, design("review")), missingIn("clinical trials but no RCTs", S, design("clinical_trial"))]).toEqual([["systematic reviews"], ["RCTs"]]);
    for (const message of ["only clinical trials", "clinical trials please"]) expectOnly(message, S, [design("clinical_trial"), design(RCT, "clinical_trial")], [design(RCT), design("clinical_trial", "observational_study")]);
    // What a limit does not have is left out only if none of the others has it.
    const limitedTo = (...designs: StudyDesign[]) => searchFrom(add(R("sleep")), design(...designs));
    expectOnly("no RCTs", limitedTo(RCT, "clinical_trial"), [add(X("RCTs")), all(add(X("RCTs")), design("clinical_trial"))], [design("clinical_trial")]);
    expectOnly("no RCTs", limitedTo(RCT, "observational_study"), [design("observational_study"), add(X("RCTs"))], [design(RCT)]);
    expectOnly("exclude systematic reviews", limitedTo("review"), [add(X("systematic reviews"))], [years(2020, null)]);
  });
  it("is still found when only the limit to it goes, and that is enough for an order to take it away", () => {
    const limited = searchFrom(add(R("sleep")), design(RCT, "clinical_trial"));
    const lifted: Row = { remove_limits: ["study_design"] };
    for (const message of ["no trials please", "exclude trials", "I don't want trials", "papers that are not trials"]) {
      expectOnly(message, limited, [all(lifted, add(X("trials")))], [lifted, years(2020, null)]);
      expect([message, missingIn(message, limited, lifted)]).toEqual([message, ["trials"]]);
    }
    for (const message of ["forget the trials", "drop the trials", "remove the restriction to trials", "no trial filter please", "I don't want only trials", "do not show me just trials", "not only trials", "it doesn't have to be trials", "they don't need to be trials", "these need not be trials"]) expectOnly(message, limited, [lifted], [years(2020, null)]);
    const children = searchFrom(add(R("sleep")), { set_indexed_age: [{ rule: "require_child" }] });
    expectOnly("no children", children, [{ set_indexed_age: [{ rule: "exclude_any_child" }] }], [{ remove_limits: ["indexed_age"] }]);
    expectOnly("drop the children", children, [{ remove_limits: ["indexed_age"] }], [years(2020, null)]);
  });

  it.each(["include A", "A are fine", "add A back", "A too", "also A", "A are ok", "bring back the A", "show A as well", "A may be included", "include A again", "I want A too", "plus A"])("is no longer left out when it may come back: %s", (shape) => {
    for (const [a, kind] of [["reviews", "review"], ["case reports", "case_report"], ["guidelines", "practice_guideline"]] as const) {
      const message = shape.replace(/\bA\b/, a);
      const without = searchFrom(add(R("semaglutide")), add(X(a)));
      const back: Row = { remove_concepts: ["c3"] };
      // It is not asked for, so no paper has to be one.
      expectOnly(message, without, [back], [{ replace_concepts: [{ ref: "c3", ...R(a) }] }, all(back, add(R(a))), all(back, design(kind)), years(2020, null), all(back, years(2020, null)), all(back, author("Smith"))]);
    }
  });
  it("is asked for in the place of what is left out", () => {
    const S = searchFrom(add(R("semaglutide")));
    for (const message of ["nothing after 2011, and RCTs only", "nothing after 2011 and RCTs only", "nothing after 2011 and RCTs only because there are too many"]) expectOnly(message, S, [all(design(RCT), years(null, 2011))], [years(null, 2011), design(RCT), all(add(X("RCTs")), years(null, 2011))]);
  });
  it.each(["A are fine too", "A are ok", "A are okay", "A are allowed", "A are also welcome", "A are alright", "A can stay", "A may remain", "A could be there", "A might appear", "A are fine too, no need to leave them out", "A are welcome, so there is no need to filter them out", "no need to take those out: A are fine"])("is not asked for when it is only welcome: %s", (shape) => {
    for (const [a, kind] of [["reviews", "review"], ["case reports", "case_report"]] as const) {
      const message = `Papers on semaglutide. ${shape.replace(/\bA\b/, a)}`;
      // Nothing keeps it out of a search without a limit, and no paper has to be one.
      expectOnly(message, searchFrom(), [add(R("semaglutide"))], [all(add(R("semaglutide")), design(kind)), add(R("semaglutide"), R(a)), add(R("semaglutide"), X(a))]);
      // A limit to another one is made wider.
      expectOnly(shape.replace(/\bA\b/, a), searchFrom(add(R("semaglutide")), design(RCT)), [design(RCT, kind)], [years(2020, null), add(X(a))]);
    }
    // Who also asks for it wants it.
    expectOnly("Only reviews. Reviews are fine", searchFrom(add(R("semaglutide"))), [design("review")], [years(2020, null)]);
  });
  it("comes back only if no limit keeps it out, and is asked for with an \"only\"", () => {
    const back: Row = { remove_concepts: ["c3"] };
    const limited = searchFrom(add(R("semaglutide")), add(X("reviews")), design(RCT));
    expectOnly("include reviews", limited, [all(back, design(RCT, "review"))], [back, all(back, design("review"))]);
    for (const message of ["only reviews", "reviews instead", "just reviews please"]) expectOnly(message, searchFrom(add(R("semaglutide")), add(X("reviews"))), [all(back, design("review"))], [back, years(2020, null)]);
  });

  it("can be taken off the list", () => {
    const state = searchFrom(add(R("semaglutide")), design("review", "meta_analysis"));
    for (const message of ["take the reviews off the list", "take the reviews off the study type list, keep the meta-analyses", "drop the reviews"]) expect([message, ...[design("meta_analysis"), design("review"), years(2020, null)].map((answer) => kindOf(message, state, answer))]).toEqual([message, "change", "refused", "refused"]);
    // It is no list that patients are taken off.
    expect(kindOf("taking patients off ventilators", searchFrom(), add(R("ventilators")))).toBe("change");
  });
});

// ── What is left out ───────────────────────────────────────────────────────

describe("each thing that a message leaves out", () => {
  const state = searchFrom(add(R("breast cancer"), R("tamoxifen")));
  const SETS = [["reviews", "case reports", "editorials"], ["ER+", "HER2+", "PR+"], ["surgery", "chemotherapy", "radiotherapy"], ["pregnancy", "stroke", "type 1 diabetes"], ["letters", "conference abstracts", "sleep apnea"]] as const;
  const put = (shape: string, set: readonly string[]) => shape.replace(/\b[ABC]\b/g, (letter) => set["ABC".indexOf(letter)]);

  it.each([
    ...["leave", "take", "filter", "throw", "screen"].flatMap((word) => [`${word} out A and ${word} out B`, `please ${word} out A, and ${word} out B`]),
    ...["leave out A, and B should be excluded", "without A, and B should stay out", "no A, and B is not needed", "nothing on A, and B must be left out"],
  ])("is counted also when it is said again: %s", (shape) => {
    for (const set of [SETS[0], SETS[2], SETS[3]]) {
      const [a, b] = set;
      expectOnly(put(shape, set), state, [add(X(a), X(b))], [add(X(a)), add(X(b)), add(X(a), R(b)), add(R(a), X(b))]);
    }
  });
  it.each(["A stays out", "A stay out", "A should stay out", "A must remain out", "A remains out", "A remain out"])("can also stay out: %s", (shape) => {
    for (const a of ["surgery", "children"]) expectOnly(shape.replace("A", a), state, [add(X(a))], [add(R(a)), years(2020, null)]);
  });
  it.each(["should be", "must be", "can be", "is to be", "is", "has to be", "needs to be"])("is only the last part of \"B, and A %s excluded\"", (verb) => {
    for (const before of ["I want stroke", "papers on stroke", "show me stroke", "only stroke"]) expectOnly(`${before}, and surgery ${verb} excluded`, state, [add(R("stroke"), X("surgery"))], [add(X("stroke"), X("surgery")), add(R("stroke")), add(R("stroke"), R("surgery"))]);
    expectOnly(`nothing before 2018, and surgery ${verb} excluded`, state, [all(add(X("surgery")), years(2018, null))], [all(add(R("surgery")), years(2018, null)), add(X("surgery")), years(2018, null)]);
    // A list has more commas, or none.
    expectOnly(`stroke, pain, and surgery ${verb} excluded`, state, [add(X("stroke"), X("pain"), X("surgery"))], [add(R("stroke"), X("pain"), X("surgery")), add(X("surgery"))]);
  });

  describe("when it is left out already", () => {
    const S = searchFrom(add(R("sleep"), X("stroke")));
    const back = { remove_concepts: [S.plan.concepts.find(({ role }) => role === "exclude")!.ref] };
    it.each(["only stroke", "I want stroke", "papers on stroke", "show me stroke"])("goes when it is asked for: %s", (message) => {
      expectOnly(message, S, [{ ...back, ...add(R("stroke")) }], [add(R("pain"))]);
      expectOnly(`${message}, nothing before 2018`, S, [{ ...back, ...add(R("stroke")), ...years(2018, null) }], [years(2018, null)]);
      expect(judge(`${message}, nothing before 2018`, S, years(2018, null))).toMatchObject({ kind: "refused", reason: "direction_unclear", names: ["stroke"] });
    });
    it.each(["do not exclude stroke", "stroke is fine", "stroke is also welcome", "stroke can stay", "stroke may come back", "papers on stroke may come back", "don't leave out stroke"])("goes, and is not asked for, when it may come back: %s", (message) => {
      expectOnly(message, S, [back], [{ ...back, ...add(R("stroke")) }]);
      expectOnly(`${message}, but exclude surgery`, S, [{ ...back, ...add(X("surgery")) }], [add(X("surgery")), back]);
      expect(judge(`${message}, but exclude surgery`, S, add(X("surgery")))).toMatchObject({ kind: "refused", reason: "direction_unclear", names: ["stroke"] });
    });
    it.each(["leave out", "filter out", "throw out", "screen out", "hide", "skip", "ignore", "disregard", "stop showing", "stop showing me", "stop listing", "stop giving us", "stop including"])("stays when it is left out again: %s", (order) => {
      for (const object of ["stroke", "papers on stroke", "all the stroke"]) expect([order, object, kindOf(`${order} ${object}`, S, back)]).toEqual([order, object, "refused"]);
      expectOnly(`${order} stroke and surgery`, S, [add(X("surgery"))], [back, { ...back, ...add(X("surgery")) }]);
    });
    it.each(["I excluded", "we excluded", "we have excluded", "I've already excluded", "we have already excluded", "we already excluded", "the exclusion of", "keep excluding", "still without"])("may be told: %s stroke", (words) => {
      expectOnly(`${words} stroke, now only since 2018`, S, [years(2018, null)], [{ ...back, ...years(2018, null) }, { ...years(2018, null), ...add(R("stroke")) }]);
    });
    it("may be spoken of as what it is", () => {
      for (const words of ["the stroke exclusion can stay", "the stroke exclusion is fine", "stroke stays out"]) expectOnly(`${words}, but only since 2018`, S, [years(2018, null)], [{ ...years(2018, null), ...add(R("stroke")) }]);
    });
  });

  it.each(["exclude A", "no A please", "leave A out", "I don't want A", "A excluded", "exclude A and B", "no A or B", "no A, no B", "neither A nor B", "not A or B", "exclude A as well as B", "leave out A & B", "exclude A, B and C", "without A, B, or C", "A, B and C excluded", "please exclude:\n- A\n- B\n- C"])("is left out, and nothing else: %s", (shape) => {
    for (const [s, set] of SETS.entries()) {
      const message = put(shape, set);
      const out = set.slice(0, /\bC\b/.test(shape) ? 3 : /\bB\b/.test(shape) ? 2 : 1);
      const other = SETS[(s + 2) % SETS.length][0];
      for (const right of [add(...out.map((term) => X(term))), add(X(...out))]) expect([message, kindOf(message, state, right)]).toEqual([message, "change"]);
      const rest = (term: string) => out.filter((one) => one !== term).map((one) => X(one));
      if (out.length > 1) for (const term of out) {
        // What is missing is said in the user's words.
        expect([message, term, judge(message, state, add(...rest(term)))]).toEqual([message, term, expect.objectContaining({ kind: "refused", reason: term.endsWith("+") ? "sign_changed" : "direction_unclear", missing: [term] })]);
      }
      for (const term of out) expect([message, term, kindOf(message, state, add(...rest(term), R(term)))]).toEqual([message, term, "refused"]);
      expect([message, judge(message, state, add(...out.map((term) => X(term)), X(other)))]).toEqual([message, expect.objectContaining({ kind: "refused", reason: "scope_unclear", names: [other], missing: [] })]);
      for (const more of [add(R(other)), years(2020, null), { remove_concepts: ["c1"] }]) expect([message, more, kindOf(message, state, all(add(...out.map((term) => X(term))), more))]).toEqual([message, more, "refused"]);
    }
  });

  it("may have other names, and no other meaning", () => {
    const run = (message: string, ...concepts: Row[]) => kindOf(message, state, add(...concepts));
    expect([run("exclude sleep apnoea", X("sleep apnea", "OSA")), run("no tumour lysis syndrome", X("tumor lysis syndrome")), run("exclude M\u00e9ni\u00e8re disease", X("Meniere disease", "endolymphatic hydrops")), run("exclude case report", X("case reports"))]).toEqual(["change", "change", "change", "change"]);
    // A word may stand elsewhere in the message.
    expect(kindOf("type 2 diabetes, not type 1", searchFrom(), add(R("type 2 diabetes"), X("type 1 diabetes", "T1DM")))).toBe("change");
    expect([run("exclude type 1 diabetes", X("type 2 diabetes")), run("exclude reviews", X("systematic reviews"))]).toEqual(["refused", "refused"]);
    // By taking it out of the search, with the other sign, or with a limit it is left out as well.
    expect([
      kindOf("remove tamoxifen and surgery", state, { remove_concepts: ["c3"], ...add(X("surgery")) }),
      kindOf("breast cancer, not HER2+", searchFrom(), add(R("breast cancer"), R("HER2-"))),
      kindOf("papers without notes, no surgery", state, { set_notes: [{ present: false }], ...add(X("surgery")) }),
      kindOf("no children", state, { set_indexed_age: [{ rule: "exclude_any_child" }] }),
    ]).toEqual(["change", "change", "change", "change"]);
  });

  it("is not a limit to everything else", () => {
    // Most papers have no study design on record, and would go as well.
    expect(kindOf("no reviews", state, design(RCT, "clinical_trial", "observational_study"))).toBe("refused");
    expect(kindOf("exclude reviews", searchFrom(add(R("breast cancer")), design(RCT)), { ...add(X("reviews")), remove_limits: ["study_design"] })).toBe("refused");
  });

  it.each(["do not exclude A", "don't leave out A", "stop excluding A", "I don't want to exclude A", "no need to exclude A", "A should not be excluded", "A don't have to be excluded", "A need not be excluded", "papers on A must not be left out"])("is permitted and not asked for when that is taken back: %s", (shape) => {
    for (const [term] of SETS) {
      const message = put(shape, [term]);
      const without = searchFrom(add(R("breast cancer"), R("tamoxifen")), add(X(term)));
      expect([message, kindOf(message, state, add(R(term))), kindOf(message, state, add(X(term))), kindOf(message, without, { remove_concepts: ["c5"] }), kindOf(message, without, { replace_concepts: [{ ref: "c5", ...R(term) }] })]).toEqual([message, "refused", "refused", "change", "refused"]);
    }
  });

  it("is not asked for when it need not be there", () => {
    for (const message of ["surgery need not be included", "surgery doesn't have to be mentioned"]) expect([message, kindOf(message, state, add(R("surgery")))]).toEqual([message, "refused"]);
  });

  it("can stand behind a plain \"not\"", () => {
    const outcomes = (message: string, topic: string, out: string, named = out) => {
      const answers = [add(R(topic), X(out)), add(R(topic)), add(R(topic), R(out)), add(R(topic), X(out), X("gout"))];
      expect([message, ...answers.map((answer) => kindOf(message, searchFrom(), answer)), (judge(message, searchFrom(), answers[1]) as { missing: unknown }).missing]).toEqual([message, "change", "refused", "refused", "refused", [named]]);
    };
    for (const link of [", not", ", not the", "; not", ": not", ". Not", " (not", ", just not", ", just not the", " NOT", " AND NOT", " and not", " but not any", " - not", " \u2013 not", " \u2014 not the", " [not"]) outcomes(`asthma${link} COPD`, "asthma", "COPD");
    outcomes("type 1 diabetes, not type 2", "type 1 diabetes", "type 2 diabetes", "type 2");
    outcomes("iron overload, just not the liver papers, everybody knows those", "iron overload", "liver");
    for (const [message, topic] of [["I do NOT have much on asthma", "asthma"], ["asthma that is NOT controlled", "asthma"], ["NO in asthma", "asthma"]]) expect([message, (judge(message, searchFrom(), add(R(topic))) as { missing?: unknown }).missing ?? []]).toEqual([message, []]);
  });
  it("is not lost because a topic of the search is a part of its name", () => {
    for (const [topic, out] of [["sleep", "sleep apnea"], ["breast cancer", "male breast cancer"], ["diabetes", "gestational diabetes"], ["semaglutide", "oral semaglutide"], ["asthma", "severe asthma"]]) {
      const S = searchFrom(add(R(topic)));
      for (const shape of ["exclude A and insomnia", "no insomnia, no A", "no A or insomnia", "without A and without insomnia"]) {
        const message = shape.replace(/\bA\b/, out);
        expectOnly(message, S, [add(X(out), X("insomnia")), add(X(out, "another name"), X("insomnia"))], [add(X("insomnia")), add(X(out))]);
        expect([message, missingIn(message, S, add(X("insomnia"))), missingIn(message, S, add(X(out)))]).toEqual([message, [out], ["insomnia"]]);
      }
      expectOnly(`papers on ${topic}, but no ${out}`, searchFrom(), [add(R(topic), X(out))], [add(R(topic)), add(R(topic), R(out))]);
    }
  });
  it("is no more than what is named", () => {
    const S = searchFrom(add(R("melatonin")));
    for (const [out, wider] of [["type 1 diabetes", "diabetes"], ["systematic reviews", "reviews"], ["pediatric asthma", "asthma"], ["sleep apnea", "sleep"], ["cancer survivors", "cancer"], ["pregnancy complications", "pregnancy"]]) {
      // A shorter name beside the whole one is taken for a synonym, as in "Alzheimer's disease" and "Alzheimer".
      expectOnly(`exclude ${out}`, S, [add(X(out)), add(X(out, "another name")), add(X(out, wider))], [add(X(out), X(wider)), add(X(wider), X(out, "another name"))]);
    }
    for (const [out, wider] of [["type 1 diabetes", "diabetes"], ["systematic reviews", "reviews"], ["pediatric asthma", "asthma"]]) expectOnly(`exclude ${out}`, S, [], [add(X(wider))]);
    for (const [message, out] of [["exclude insomnia patients", "insomnia"], ["exclude papers on surgery", "surgery"], ["no stroke studies please", "stroke"]]) expectOnly(message, S, [add(X(out))], []);
  });
  it("can have its words in another order", () => {
    const S = searchFrom(add(R("melatonin")));
    expectOnly("exclude papers on surgery for obesity", S, [add(X("obesity surgery")), add(X("surgery for obesity"))], [add(X("obesity"))]);
    expectOnly("no diabetes type 1", S, [add(X("type 1 diabetes"))], [add(X("type 2 diabetes"))]);
  });
  it("takes an old topic out that is only partly named", () => {
    const S = searchFrom(add(R("type 2 diabetes")));
    for (const message of ["type 1 diabetes, not type 2", "type 1, not type 2"]) expectOnly(message, S, [all({ remove_concepts: ["c1"] }, add(R("type 1 diabetes"))), { replace_concepts: [{ ref: "c1", ...R("type 1 diabetes") }] }], [add(R("type 1 diabetes"))]);
  });
  it.each(["A papers that are not B", "papers on A that aren't B", "A papers which are not B", "A, but they should not be B", "A papers that were not B"])("can be a kind of paper behind a plain \"not\": %s", (shape) => {
    for (const [topic, out] of [["sleep apnea", "reviews"], ["asthma", "case reports"], ["obesity", "systematic reviews"], ["stroke", "editorials"], ["gout", "conference abstracts"]]) {
      const message = shape.replace(/\bA\b/, topic).replace(/\bB\b/, out);
      expectOnly(message, searchFrom(), [add(R(topic), X(out))], [add(R(topic)), add(R(topic), R(out)), add(R(topic), X("letters"))]);
      expect([message, missingIn(message, searchFrom(), add(R(topic)))]).toEqual([message, [out]]);
    }
  });
  it.each(["A papers not on B", "papers on A, studies not about B", "A studies not using B", "A trials not in B", "A articles that are not about B", "A papers that do not involve B", "A studies that don't use B", "A papers that do not discuss B", "A articles which do not deal with B", "A trials that did not examine B"])("is what papers are not about: %s", (shape) => {
    for (const [topic, out] of [["sleep apnea", "CPAP"], ["obesity", "surgery"], ["asthma", "biologics"]]) {
      const message = shape.replace(/\bA\b/, topic).replace(/\bB\b/, out);
      const more = /trials/.test(shape) ? design(RCT, "clinical_trial") : {};
      expectOnly(message, searchFrom(), [all(add(R(topic), X(out)), more)], [all(add(R(topic)), more), all(add(R(topic), R(out)), more)]);
    }
    // A quality is no kind, and people who do not get something are no papers.
    for (const message of ["papers on diseases that are not contagious", "asthma papers that are not behind a paywall", "asthma in patients that are not smokers", "asthma in patients that do not use steroids", "asthma treatments that do not involve steroids"]) expect([message, missingIn(message, searchFrom(), add(R("asthma"))) ?? []]).toEqual([message, []]);
    expect(missingIn("asthma patients not on steroids", searchFrom(), add(R("asthma"))) ?? []).toEqual([]);
  });
  it.each(["involve", "use", "cover", "discuss", "address", "investigate", "examine", "study", "describe", "concern", "deal with", "focus on", "look at", "talk about"])("is what papers do not do: %s", (verb) => {
    for (const message of [`sleep apnea papers that do not ${verb} CPAP`, `any studies which don't ${verb} CPAP`]) expect([message, missingIn(message, searchFrom(add(R("sleep apnea"))), years(2020, null))]).toEqual([message, ["CPAP"]]);
  });
  it.each(["excluded", "omitted", "left out", "taken out", "filtered out", "removed", "dropped", "ignored", "skipped"])("is not asked for because it should not be %s", (out) => {
    const [state, without] = [searchFrom(add(R("sleep apnea"))), searchFrom(add(R("sleep apnea")), add(X("surgery")))];
    for (const message of [`surgery should not be ${out}`, `papers on surgery don't need to be ${out}`]) {
      expect([message, kindOf(message, state, add(R("surgery"))), kindOf(message, state, add(X("surgery"))), kindOf(message, without, { remove_concepts: ["c3"] })]).toEqual([message, "refused", "refused", "change"]);
    }
  });
  it.each(["exclude A plus B", "exclude A / B", "exclude A/B", "exclude A (and B)", "exclude A along with B", "exclude A together with B", "exclude A in addition to B", "exclude A + B", "exclude A (or B)", "exclude A, plus B"])("is one of two, however they are joined: %s", (shape) => {
    for (const [a, b] of [["reviews", "case reports"], ["editorials", "letters"], ["surgery", "chemotherapy"]]) {
      const message = shape.replace(/\bA\b/, a).replace(/\bB\b/, b);
      expectOnly(message, state, [add(X(a), X(b)), add(X(a, b))], [add(X(a)), add(X(b)), add(X(a), R(b))]);
      expect([message, missingIn(message, state, add(X(a))), missingIn(message, state, add(X(b)))]).toEqual([message, [b], [a]]);
    }
  });
  it("is not what the user has, if another word stands between", () => {
    for (const message of ["all sleep papers I have but no reviews", "everything I have on sleep, and no reviews", "the sleep papers we have and no reviews"]) expectOnly(message, searchFrom(), [add(R("sleep"), X("reviews"))], [add(R("sleep")), add(R("sleep"), R("reviews"))]);
    for (const message of ["I have no reviews on sleep", "we have almost no reviews on sleep"]) expect([message, kindOf(message, searchFrom(), add(R("sleep"), X("reviews")))]).toEqual([message, "refused"]);
  });
  it("goes on behind a \"nor\"", () => {
    const message = "we don't need the surgery papers, nor the imaging ones";
    expect([add(X("surgery"), X("imaging")), add(X("surgery")), add(X("imaging"))].map((answer) => kindOf(message, state, answer))).toEqual(["change", "refused", "refused"]);
    expect((judge(message, state, add(X("surgery"))) as { missing: unknown }).missing).toEqual(["imaging"]);
    expect(kindOf("Statins do not help, nor does exercise. Show me papers on gout", searchFrom(), add(R("gout")))).toBe("change");
  });
  it.each(
    ("sure certain yet too very really so that this it what much many all every both enough quite even if when because as like possible clear available necessarily only just merely limited restricted interested looking now here there today again once " +
      "always often usually exactly particularly especially specifically important urgent bad good great right correct").split(" "),
  )("is no \"not %s\"", (word) => {
    expect(judge(`asthma, not ${word}`, searchFrom(), add(R("asthma"))).kind).toBe("change");
  });
  it.each(["I have those", "we know them", "they are old", "it is too much", "it's enough", "everybody knows those", "everyone has them", "nobody reads those", "there are too many", "because they mislead", "so the rest stays", "which bore me"])("ends where something else begins: %s", (reason) => {
    const message = `exclude surgery, ${reason}`;
    expect([message, kindOf(message, state, add(X("surgery")))]).toEqual([message, "change"]);
  });

  it("can stand behind a minus", () => {
    for (const [topic, out] of [["breast cancer", "ER+"], ["lung cancer", "EGFR+"], ["sleep", "insomnia"], ["obesity", "PCOS"]]) {
      const message = `${topic} minus ${out}`;
      expect([message, ...[add(R(topic), X(out)), add(R(topic), R(out)), add(R(topic))].map((answer) => kindOf(message, searchFrom(), answer))]).toEqual([message, "change", "refused", "refused"]);
    }
    // And a minus can be a sign, or a number's.
    expect(judge("papers on ER minus tumours", searchFrom(), add(X("ER"))).kind).toBe("refused");
    expect(kindOf("storage at minus 80 degrees", searchFrom(), add(R("storage")))).toBe("change");
  });
});

// ── Orders that change what is there ───────────────────────────────────────

describe("an order", () => {
  /** Sleep (c1), melatonin (c3), not surgery (c5) and not stroke (c7), trials since 2018. */
  const S = searchFrom(add(R("sleep"), R("melatonin")), add(X("surgery"), X("stroke")), years(2018, null), design(RCT));
  const outcomes = (message: string, ...answers: Row[]) => [message, ...answers.map((answer) => kindOf(message, S, answer))];
  const missing = (message: string, answer: Row) => (judge(message, S, answer) as { missing: readonly string[] }).missing;

  it.each(["New search: obesity", "start over with obesity", "Start again, obesity", "different topic: obesity", "from scratch: obesity", "reset and then obesity", "Clear everything, then obesity"])("to start over is done when nothing stays: %s", (message) => {
    const all = ["c1", "c3", "c5", "c7"];
    expect(outcomes(message, { start_over: true, ...add(R("obesity")) }, { ...add(R("obesity")), remove_concepts: all, remove_limits: ["years", "study_design"] })).toEqual([message, "change", "change"]);
    expect(outcomes(message, add(R("obesity")), { ...add(R("obesity")), remove_concepts: ["c1", "c3"] }, { ...add(R("obesity")), remove_concepts: all }, { ...add(R("obesity")), remove_concepts: all, remove_limits: ["years"] })).toEqual([message, "refused", "refused", "refused", "refused"]);
    expect(missing(message, add(R("obesity"))).length).toBe(1);
  });
  it("to start over can spare what it names, and another question need not be one", () => {
    expect(outcomes("clear everything except melatonin", { remove_concepts: ["c1", "c5", "c7"], remove_limits: ["years", "study_design"] }, { remove_concepts: ["c1"] })).toEqual(["clear everything except melatonin", "change", "refused"]);
    expect(outcomes("new search: obesity, still RCTs since 2018", { ...add(R("obesity")), remove_concepts: ["c1", "c3", "c5", "c7"] })).toEqual(["new search: obesity, still RCTs since 2018", "change"]);
    expect(outcomes("another question: does it help children?", add(R("children")))).toEqual(["another question: does it help children?", "change"]);
  });
  it.each(["remove all exclusions", "clear the exclusions", "no exclusions please", "drop my exclusions"])("to take back every exclusion leaves none: %s", (message) => {
    expect(outcomes(message, { remove_concepts: ["c5", "c7"] }, { remove_concepts: ["c5"] }, { remove_concepts: ["c7"] }, years(2020, null))).toEqual([message, "change", "refused", "refused", "refused"]);
    expect(missing(message, { remove_concepts: ["c5"] })).toEqual([message.replace(" please", "")]);
  });
  it.each<[message: string, words: string, ...limits: string[]]>([
    ["without the year limit", "year limit", "years"], ["forget the date filter", "date filter", "years"], ["remove the limit on years", "limit on years", "years"], ["drop the 2018 restriction", "2018 restriction", "years"], ["clear the year constraints", "year constraints", "years"],
    ["forget the study type filter", "study type filter", "study_design"], ["reset the design filter", "design filter", "study_design"], ["delete the date range", "date range", "years"], ["take the RCT restriction off", "RCT restriction", "study_design"], ["drop both the year and the study type filter", "year and the study type filter", "years", "study_design"],
  ])("to take away a limit is not done while it stays: %s", (message, words, ...limits) => {
    expect(outcomes(message, { remove_limits: limits })).toEqual([message, "change"]);
    const other = add(X("insomnia"));
    expect([kindOf(message, S, other), missing(message, other)[0]]).toEqual(["refused", words]);
    expect(kindOf(`${message}, and no insomnia`, S, other)).toBe("refused");
    expect(kindOf(`${message}, and no insomnia`, S, { ...other, remove_limits: limits })).toBe("change");
  });
  it.each(["swap melatonin for zolpidem", "replace melatonin with zolpidem", "please change melatonin to zolpidem", "switch from melatonin to zolpidem", "I want to exchange melatonin for zolpidem"])("to replace a topic is not done while the old one stays: %s", (message) => {
    expect(outcomes(message, { replace_concepts: [{ ref: "c3", ...R("zolpidem") }] }, { remove_concepts: ["c3"], ...add(R("zolpidem")) }, add(R("zolpidem")))).toEqual([message, "change", "change", "refused"]);
    expect(judge(message, S, add(R("zolpidem")))).toMatchObject({ reason: "direction_unclear", names: ["melatonin"] });
  });
  it.each(["exclude insomnia instead of stroke", "exclude insomnia rather than stroke", "leave out insomnia instead of stroke", "no insomnia papers rather than stroke", "without insomnia instead of the stroke"])("to leave out another thing takes back the first: %s", (message) => {
    expect(outcomes(message, { replace_concepts: [{ ref: "c7", ...X("insomnia") }] }, { remove_concepts: ["c7"], ...add(X("insomnia")) }, add(X("insomnia")), { remove_concepts: ["c5"], ...add(X("insomnia")) })).toEqual([message, "change", "change", "refused", "refused"]);
  });
  it("to replace a topic is none when patients change it", () => {
    expect(outcomes("only patients switching from melatonin to zolpidem", add(R("zolpidem")))).toEqual(["only patients switching from melatonin to zolpidem", "change"]);
  });
  it.each(["stroke papers can stay", "stroke may come back", "papers on stroke are fine", "stroke is ok", "you can include stroke again", "bring back stroke", "allow stroke papers", "stroke could remain", "stroke might appear", "stroke is allowed", "stroke is welcome", "stroke is okay", "stroke is alright"])("to let something in again asks no paper to have it: %s", (message) => {
    expect(outcomes(message, { remove_concepts: ["c7"] }, { replace_concepts: [{ ref: "c7", ...R("stroke") }] })).toEqual([message, "change", "refused"]);
  });
  it("to have only what was left out asks for it", () => {
    for (const message of ["only stroke", "I do want stroke", "stroke has to be there"]) expect(outcomes(message, { replace_concepts: [{ ref: "c7", ...R("stroke") }] })).toEqual([message, "change"]);
  });
});

// ── Ages, notes, names, and years without a clear meaning ──────────────────

describe("a limit that is there", () => {
  const ADULTS: Row = { set_indexed_age: [{ rule: "require_adult" }] };
  const before = searchFrom(add(R("sleep"), R("obesity")), all(design(RCT), years(2000, 2010), author("Smith"), ADULTS));
  const gone = (...kinds: string[]): Row => ({ remove_limits: kinds });
  const stroke = add(R("stroke"));
  const LIMITS = { years: ["years", "dates", "year limit"], study_design: ["trials", "study type", "limit to trials"], authors: ["author", "Smith limit"], indexed_age: ["adults", "age group", "age limit"] } as const;

  it.each(["keep the A", "but keep the A", "don't change the A", "do not touch the A", "don't remove the A", "leave the A as they are", "the A should stay", "the A stay", "same A", "with the same A"])("stays when the message says so, whatever else it asks for: %s", (way) => {
    for (const [kind, names] of Object.entries(LIMITS)) for (const name of names) for (const ask of ["also papers on stroke", "include all papers on stroke", "add stroke"]) {
      const message = `${ask}, ${way.replace("A", name)}`;
      // "The age group should stay" and "don't change the trials" can be read as one thing more that is asked for or left out. Then the right proposal is shown first as well.
      if (judge(message, before, stroke).kind !== "change") expect([message, missingIn(message, before, stroke)]).toEqual([message, [expect.stringMatching(/^(?:trials|(?:age )?group(?: should stay)?)$/)]]);
      expect([message, kindOf(message, before, all(stroke, gone(kind)))]).toEqual([message, "refused"]);
    }
  });

  it("keeps both ends of the years then, unless the message opens one or has a year", () => {
    const reviews = design("systematic_review");
    for (const way of ["same years", "for the same years", "keep the years", "the years stay as they are", "years unchanged", "in the same time frame"]) {
      expectOnly(`systematic reviews instead, ${way}`, before, [reviews], [all(reviews, gone("years")), all(reviews, years(2000, null)), all(reviews, years(2005, 2010))]);
      expectOnly(`new search: stroke, ${way}`, before, [{ start_over: [true], ...all(stroke, years(2000, 2010)) }].map((row) => ({ ...row, start_over: true })), [{ start_over: true, ...stroke }]);
    }
    expectOnly("keep the years, but drop the upper limit", before, [years(2000, null)], [years(null, 2010), gone("years")]);
    expectOnly("keep the years from 2005 on", before, [years(2005, 2010)], [years(2005, null)]);
    // "Instead" belongs to the reviews, so the last year stays.
    expectOnly("reviews instead of trials, since 2005", before, [all(design("review"), years(2005, 2010))], [all(design("review"), years(2005, null))]);
  });

  it.each(["don't", "do not", "never", "no need to"])("is not ordered away by what follows a \"%s\"", (no) => {
    const state = searchFrom(add(R("sleep"), X("insomnia")), years(2000, 2010));
    const back = { remove_concepts: [state.plan.concepts.find(({ role }) => role === "exclude")!.ref] };
    for (const [order, wrong] of [["remove the years", gone("years")], ["drop the upper limit", years(2000, null)], ["drop the start year", years(null, 2010)], ["lift the year limit", gone("years")], ["remove the exclusions", back]] as const) {
      expectOnly(`add stroke, ${no} ${order}`, state, [stroke], [all(stroke, wrong)]);
      expectOnly(`add stroke, ${order}`, state, [all(stroke, wrong)], [stroke]);
    }
  });

  it("keeps each of its names", () => {
    for (const message of ["keep Smith and add Jones", "also papers by Jones", "papers by Jones too", "add Jones"]) expectOnly(message, before, [author("Smith", "Jones")], [author("Jones"), gone("authors")]);
    for (const message of ["papers by Jones instead", "only papers by Jones"]) expectOnly(message, before, [author("Jones")], [gone("authors")]);
    for (const message of ["Jones instead of Smith", "add Jones and remove Smith"]) expectOnly(message, before, [author("Jones")], []);
    expectOnly("also papers in Lancet", searchFrom(add(R("sleep")), { set_journals: [{ names: ["Gut"] }] }), [{ set_journals: [{ names: ["Gut", "Lancet"] }] }], [{ set_journals: [{ names: ["Lancet"] }] }]);
  });

  it("stays as a whole, unless the message names a part of it", () => {
    const journals = (...names: string[]): Row => ({ set_journals: [{ names }] });
    const two = searchFrom(add(R("sleep")), all(design(RCT, "systematic_review"), author("Smith", "Jones"), journals("Gut", "Thorax"), ADULTS));
    const now = years(2018, null);
    for (const way of ["keep the A", "same A", "don't change the A", "the A should stay", "leave the A as they are"]) {
      for (const [name, same, ...others] of [
        ["authors", author("Jones", "Smith"), author("Smith"), author("Jones")],
        ["journals", journals("Thorax", "Gut"), journals("Gut"), journals("Thorax")],
        ["study types", design("systematic_review", RCT), design(RCT), { set_study_design: [{ designs: [RCT, "systematic_review"], include_unconfirmed: true }] }],
        ["age limit", ADULTS, { set_indexed_age: [{ rule: "require_child" }] }, { set_indexed_age: [{ rule: "exclude_any_child" }] }],
      ] as const) expectOnly(`${way.replace("A", name)}, since 2018`, two, [now, all(now, same)], others.map((other) => all(now, other)));
    }
    expectOnly("The authors can stay. What I'd like to get rid of is the journal filter.", two, [gone("journals")], [all(gone("journals"), author("Smith"))]);
    for (const message of ["keep the authors, but not Jones", "keep the authors but drop Jones", "same authors, but only Smith"]) expectOnly(message, two, [author("Smith")], [author("Jones")]);
    expectOnly("keep the authors and add Brown", two, [author("Smith", "Jones", "Brown")], [author("Brown")]);
    expectOnly("same study types, but no systematic reviews", two, [design(RCT)], [design("systematic_review")]);
  });

  it("has no other names beside those behind an \"only\"", () => {
    const journals = (...names: string[]): Row => ({ set_journals: [{ names }] });
    const [two, now] = [searchFrom(add(R("sleep")), all(author("Smith", "Jones"), journals("Gut", "Thorax"))), years(2018, null)];
    for (const [message, told] of [["only Smith, since 2018", "only Smith"], ["Smith only, since 2018", "Smith only"], ["just the papers by Smith since 2018", "just the papers by Smith"], ["limit it to Smith, since 2018", "limit it to Smith"]]) {
      expectOnly(message, two, [all(author("Smith"), now)], [now, author("Smith"), all(author("Jones"), now), all(gone("authors"), now)]);
      expect([message, missingIn(message, two, now)]).toEqual([message, [told]]);
    }
    expectOnly("only Gut, since 2018", two, [all(journals("Gut"), now)], [now, all(journals("Thorax"), now), all(gone("journals"), now)]);
    expectOnly("only papers by Brown", two, [author("Brown")], [author("Smith", "Brown"), author("Smith", "Jones", "Brown")]);
    // Here others may stay, or nothing is said of them.
    for (const message of ["only Smith and Jones, since 2018", "only since 2018", "Smith and Jones, only since 2018", "only papers on the gut microbiome since 2018"]) expect([message, kindOf(message, two, message.includes("gut") ? all(add(R("gut microbiome")), now) : now)]).toEqual([message, "change"]);
    expectOnly("just add Brown", two, [author("Smith", "Jones", "Brown")], [author("Brown")]);
    for (const message of ["not only Smith", "do not limit it to Smith", "I don't want to limit it to Smith", "no need to limit it to Smith"]) expectOnly(message, two, [gone("authors")], []);
  });

  it("does not go because something else is left out, permitted or added", () => {
    for (const message of ["only Smith, no stroke", "the Smith papers without stroke", "Smith's papers on obesity, exclude stroke"]) expectOnly(message, before, [add(X("stroke"))], [all(add(X("stroke")), gone("authors"))]);
    expectOnly("the first year is 2005 but no stroke", before, [all(years(2005, 2010), add(X("stroke")))], [all(years(2005, 2010), add(X("stroke")), gone("study_design"))]);
    // "The upper limit" is an end of the years.
    expectOnly("drop the upper limit", before, [years(2000, null)], [all(years(2000, null), gone("study_design")), all(years(2000, null), gone("authors"))]);
    expectOnly("exclude reviews and upper limit of 2008", before, [all(add(X("reviews")), years(2000, 2008))], [all(add(X("reviews")), years(2000, 2008), gone("study_design"))]);
    // Whoever permits or adds one design does not ask for all of them.
    for (const message of ["case reports are fine", "also case reports", "include case reports too"]) expectOnly(message, before, [design(RCT, "case_report")], [gone("study_design"), design("case_report")]);
    expectOnly("case reports are fine too and only since 2005", before, [all(design(RCT, "case_report"), years(2005, 2010))], [all(gone("study_design"), years(2005, 2010)), all(design("case_report"), years(2005, 2010))]);
    // Nor does whoever leaves out one of two.
    const two = searchFrom(add(R("sleep")), all(design(RCT, "systematic_review"), years(2000, 2010)));
    for (const message of ["no systematic reviews", "leave out the systematic reviews, the limits should stay"]) expectOnly(message, two, [design(RCT)], [gone("study_design"), all(add(X("systematic reviews")), gone("study_design"))]);
    for (const message of ["forget the trials and the systematic reviews", "any study type", "drop the limit to trials", "not only trials"]) expectOnly(message, two, [gone("study_design")], []);
    // A "since" that says why speaks of no year.
    expectOnly("children are also welcome since I have those", searchFrom(add(R("sleep"), X("children")), years(2000, 2010)), [{ remove_concepts: ["c3"] }], [all(gone("years"), { remove_concepts: ["c3"] })]);
    expect(["trials are fine", "do not exclude trials"].map((message) => kindOf(`${message}, add stroke`, before, all(stroke, gone("study_design"))))).toEqual(["refused", "refused"]);
    for (const message of ["exclude reviews, but keep the limits", "exclude reviews but leave the limits as they are", "exclude reviews and leave the limits as they are", "exclude reviews. Don't change the limits"]) expectOnly(message, before, [add(X("reviews"))], [all(add(X("reviews")), gone("study_design")), all(add(X("reviews")), gone("years"))]);
  });

  it.each([
    ["years", ["any year", "all years", "no year limit", "drop the years", "the year doesn't matter", "other years are fine too", "regardless of the year", "no need to keep the years", "keep the years open", "keep the trials, but any year"]],
    ["study_design", ["not only trials", "any design", "all study types", "drop the trials limit", "the design doesn't matter", "other designs are fine too", "forget the trials", "too few trials, include everything", "all study types, same years"]],
    ["authors", ["not only Smith", "no Smith", "Smith doesn't matter", "any author", "remove the author", "other authors too", "anyone is fine", "remove the author, keep the rest"]],
    ["indexed_age", ["not only adults", "any age", "no age limit", "all ages are fine", "regardless of age", "all ages, same years"]],
  ])("goes when the message asks for that: %s", (kind, messages) => {
    for (const message of messages) for (const [text, more] of [[message, {}], [`${message}, and add stroke`, stroke], [`add stroke, ${message}`, stroke]] as const) expect([text, kindOf(text, before, all(more, gone(kind)))]).toEqual([text, "change"]);
  });
});

describe("what else a message names", () => {
  it.each(["children are fine too", "children are also welcome", "teenagers can stay", "adults are ok"])("need not be there when it is only welcome: %s", (words) => {
    const limit = years(null, 2014);
    for (const message of [`until 2014, ${words}`, `${words}, but only until 2014`]) expectOnly(message, searchFrom(add(R("asthma"))), [limit], [add(R("sleep")), { ...limit, ...add(X("children"), X("adults")) }]);
  });
  const S = searchFrom(add(R("semaglutide")));
  const age = (rule: string): Row => ({ set_indexed_age: [{ rule }] });
  const told = (message: string, answer: Row, state = S) => {
    const judged = judge(message, state, answer);
    return judged.kind === "change" ? [] : (judged as { missing: readonly string[] }).missing;
  };
  it.each<[message: string, words: string, left: Row, ...right: Row[]]>([
    ["in adults, since 2020", "adults", years(2020, null), all(years(2020, null), age("require_adult")), all(years(2020, null), age("exclude_child_only")), all(years(2020, null), add(R("adults", "adult patients")))],
    ["only trials in older adults", "older adults", design(RCT, "clinical_trial"), all(design(RCT, "clinical_trial"), add(R("older adults"))), all(design(RCT, "clinical_trial"), age("require_adult"))],
    ["children with asthma", "children", add(R("asthma")), all(add(R("asthma")), age("require_child")), add(R("asthma"), R("children")), add(R("asthma"), R("pediatric"))],
    ["asthma papers that I annotated", "annotated", add(R("asthma")), all(add(R("asthma")), { set_notes: [{ present: true }] })],
    ["obesity, only papers with my notes", "notes", add(R("obesity")), all(add(R("obesity")), { set_notes: [{ present: true }] })],
    ["papers by Larsen since 2020", "Larsen", years(2020, null), all(years(2020, null), author("Larsen")), all(years(2020, null), author("Larsen K"))],
    ["sleep apnea, published in Gut or by Smith", "Gut", all(add(R("sleep apnea")), author("Smith")), all(add(R("sleep apnea")), author("Smith"), { set_journals: [{ names: ["Gut"] }] })],
    ["obesity papers in JAMA", "JAMA", add(R("obesity")), all(add(R("obesity")), { set_journals: [{ names: ["Journal of the American Medical Association"] }] })],
    ["recent trials of tirzepatide", "recent", all(add(R("tirzepatide")), design(RCT, "clinical_trial"))],
    ["sleep, no older papers", "older", add(R("sleep"))], ["sleep, exclude early studies", "early", add(R("sleep"))],
    ["sleep in 2021", "2021", add(R("sleep"))],
    ["sleep apnea, 2021", "2021", add(R("sleep apnea"))],
    ["is there a review on obesity", "review", add(R("obesity")), all(add(R("obesity")), design("review")), add(R("obesity"), R("review"))],
    ["any recent trial of tirzepatide since 2020", "trial", all(add(R("tirzepatide")), years(2020, null)), all(add(R("tirzepatide")), years(2020, null), design(RCT))],
  ])("is told when it is left aside: %s", (message, words, left, ...right) => {
    expect([message, kindOf(message, S, left), told(message, left)]).toEqual([message, "refused", [words]]);
    for (const answer of right) expect([message, answer, kindOf(message, S, answer)]).toEqual([message, answer, "change"]);
  });

  it.each(["from the 90s", "since the '80s", "in the late seventies", "of the early sixties", "during the mid-fifties", "before the eighties", "after the nineties", "until the 70s"])("is a decade of which nobody knows the century: %s", (words) => {
    const asked = (answer: Row) => [kindOf(`sleep papers ${words}`, searchFrom(), answer), told(`sleep papers ${words}`, answer, searchFrom())];
    expect([asked(add(R("sleep"))), kindOf(`sleep papers ${words}`, searchFrom(), all(add(R("sleep")), years(1990, 1999)))]).toEqual([["refused", [words]], "refused"]);
  });
  it("is no decade when it is an age", () => {
    for (const message of ["sleep in people in their nineties", "sleep in women in their 60s"]) expect([message, told(message, add(R("sleep")), searchFrom())]).toEqual([message, []]);
  });

  it("is each name of several", () => {
    const answer = (...names: string[]) => author(...names);
    expect([["Larsen"], ["Smith"], ["Larsen", "Smith"]].map((names) => told("papers by Larsen or Smith", answer(...names)))).toEqual([["Smith"], ["Larsen"], []]);
    // A name can be there in another way, and what is no name is none.
    expect(told("tumours driven by Notch", add(R("tumours"), R("Notch signaling")))).toEqual([]);
    for (const message of ["obesity treated by surgery", "obesity by region", "obesity in Denmark", "obesity assessed by MRI"]) expect([message, told(message, add(R("obesity")))]).toEqual([message, []]);
  });

  it.each<[message: string, names: readonly string[], told: string]>([
    ["papers by John Blundell on sleep", ["Blundell"], "John Blundell"], ["sleep, by Dr Holst", ["Holst"], "Holst"], ["sleep by Prof. Smith", ["Smith J"], "Smith"], ["sleep by J. Holst", ["Holst JJ"], "J. Holst"], ["sleep by Jens Juul Holst", ["Holst"], "Jens Juul Holst"],
    ["sleep papers by van der Berg", ["van der Berg"], "van der Berg"], ["sleep by O'Rahilly", ["O'Rahilly S"], "O'Rahilly"], ["sleep by Blundell JE", ["Blundell JE"], "Blundell JE"], ["sleep by May", ["May"], "May"], ["sleep by Case", ["Case A"], "Case"], ["sleep by Ng", ["Ng"], "Ng"], ["sleep papers by Holst's group", ["Holst JJ"], "Holst"], ["sleep by Blundell\u2019s lab", ["Blundell"], "Blundell"],
  ])("is an author with a first name, a title or a short name: %s", (message, names, words) => {
    expectOnly(message, searchFrom(), [all(add(R("sleep")), author(...names))], [add(R("sleep")), all(add(R("sleep")), author("Larsen"))]);
    expect([message, missingIn(message, searchFrom(), add(R("sleep")))]).toEqual([message, [words]]);
  });
  it("is each of several authors with first names", () => {
    for (const message of ["by John Blundell and Mary Smith", "by J. Blundell or M. Smith", "by Blundell J, Smith M", "by Dr Blundell & Dr Smith"]) expectOnly(message, S, [author("Blundell", "Smith")], [author("Blundell"), author("Smith")]);
    // A month is nobody.
    expect(missingIn("papers published by July 2020", S, years(null, 2020))).toEqual(["by July 2020"]);
  });

  it.each<[message: string, told: string, right: string, ...wrong: string[]]>([
    ["only in patients over 65, since 2020", "patients over 65", "require_adult", "require_child"], ["people aged 18 to 65, since 2020", "people aged 18 to 65", "require_adult", "require_child"], ["women older than 50, since 2020", "women older than 50", "require_adult_only", "require_child"], ["since 2020, aged 40 to 60 years", "aged 40 to 60 years", "require_adult"], ["since 2020, 70 years old", "70 years old", "require_adult", "require_child"],
    ["patients under 12, since 2020", "patients under 12", "require_child", "require_adult", "exclude_any_child"], ["participants younger than 18, since 2020", "participants younger than 18", "require_child", "require_adult"],
  ])("is an age in numbers: %s", (message, told, right, ...wrong) => {
    expectOnly(message, S, [all(years(2020, null), age(right))], [years(2020, null), age(right), ...wrong.map((rule) => all(years(2020, null), age(rule)))]);
    expect([message, missingIn(message, S, years(2020, null))]).toEqual([message, [told]]);
    // It can be in the search as a topic, or be reported as a part that cannot be applied.
    if (right !== "require_child") expect(kindOf(message, S, all(years(2020, null), add(R("older adults", "aged"))))).toBe("change");
    expect(judge(message, S, all(years(2020, null), { unsupported: [{ kind: "participant_condition", words: told }] }))).toMatchObject({ kind: "unsupported", missing: [] });
  });
  it("is no age in a wish for years", () => {
    const limited = searchFrom(add(R("semaglutide")), age("require_adult"));
    for (const message of ["exclude anything older than 2018", "no older papers, since 2018", "nothing older than 2018"]) expectOnly(message, limited, [years(2018, null)], [all(years(2018, null), { remove_limits: ["indexed_age"] })]);
    expectOnly("any age, since 2018", limited, [all(years(2018, null), { remove_limits: ["indexed_age"] })], []);
    expect(missingIn("obesity between 18 and 65 years", searchFrom(), add(R("obesity"))) ?? []).toEqual([]);
  });

  it("is not asked for when it is left out, given up or a part of something else", () => {
    for (const [message, answer] of [
      ["obesity, no children", { ...add(R("obesity")), ...age("exclude_any_child") }], ["obesity, not by Larsen", { ...add(R("obesity"), X("Larsen")) }], ["child abuse", add(R("child abuse"))], ["the quality of nursing notes", add(R("nursing notes"))], ["the Helsinki Declaration of 1975", add(R("Helsinki Declaration"))],
      ["a 1900 calorie diet", add(R("diet"))], ["the recent rise of obesity", add(R("obesity"))], ["a peer review of grants", add(R("grants"))], ["planning a trial of tirzepatide", add(R("tirzepatide"))],
    ] as const) expect([message, kindOf(message, S, answer), told(message, answer)]).toEqual([message, "change", []]);
  });

  it("is no author because a disease has that name", () => {
    expect([{}, author("Lynch")].map((more) => kindOf("Lynch syndrome after 2015", searchFrom(), { ...add(R("Lynch syndrome")), ...years(2016, null), ...more }))).toEqual(["change", "refused"]);
    expect(kindOf("papers by Lynch on Lynch syndrome", searchFrom(), { ...add(R("Lynch syndrome")), ...author("Lynch") })).toBe("change");
  });

  it("is no journal because a topic has that name", () => {
    const journal = (name: string): Row => ({ set_journals: [{ names: [name] }] });
    const outcomes = (message: string, topic: string, name: string) => [message, kindOf(message, searchFrom(), { ...add(R(topic)), ...journal(name) })];
    for (const [message, topic, name] of [["sleep apnea and stroke", "sleep apnea", "Stroke"], ["ChatGPT in medical education", "ChatGPT", "Medical Education"], ["I am a nephrology fellow, show me hyperkalemia", "hyperkalemia", "Nephrology"], ["Stroke and obesity", "obesity", "Stroke"]]) expect(outcomes(message, topic, name)).toEqual([message, "refused"]);
    for (const [message, topic, name] of [["obesity papers in stroke", "obesity", "Stroke"], ["obesity, published in the lancet", "obesity", "Lancet"], ["obesity in the journal stroke", "obesity", "Stroke"], ["obesity, only Lancet papers", "obesity", "The Lancet"], ["obesity (Lancet)", "obesity", "Lancet"], ["obesity in nejm", "obesity", "N Engl J Med"]]) expect(outcomes(message, topic, name)).toEqual([message, "change"]);
  });

  it("can be there already", () => {
    expect(kindOf("trials in adults since 2020", searchFrom(add(R("semaglutide")), age("require_adult")), all(design(RCT, "clinical_trial"), years(2020, null)))).toBe("change");
    expect(kindOf("recent trials", searchFrom(add(R("semaglutide")), years(2020, null)), design(RCT, "clinical_trial"))).toBe("change");
    expect(kindOf("papers by Larsen since 2020", searchFrom(add(R("semaglutide")), author("Larsen")), years(2020, null))).toBe("change");
  });
});

// ── What goes on as before ─────────────────────────────────────────────────

describe("a clear request", () => {
  it.each<[message: string, before: readonly Row[], answer: Row]>([
    ["papers on semaglutide published in 2021", [], { ...add(R("semaglutide")), ...years(2021, 2021) }],
    ["obesity and sleep, 2015 to 2019", [], { ...add(R("obesity"), R("sleep")), ...years(2015, 2019) }],
    ["RCTs of metformin in PCOS since 2012, no reviews", [], all(add(R("metformin"), R("PCOS"), X("reviews")), design(RCT), years(2012, null))],
    ["ER+ breast cancer, HER2- only, after 2016", [], { ...add(R("ER+"), R("breast cancer"), R("HER2-")), ...years(2017, null) }],
    ["forget the trials, any design is fine", [add(R("sleep")), design(RCT)], { remove_limits: ["study_design"] }],
    ["also cohort studies", [add(R("sleep")), design(RCT)], design(RCT, "observational_study")],
    ["reviews instead of trials", [add(R("sleep")), design(RCT)], design("review")],
    ["by Larsen or Smith, in the NEJM", [add(R("sleep"))], { ...author("Larsen", "Smith"), set_journals: [{ names: ["N Engl J Med"] }] }],
    ["in children, since 2018", [add(R("asthma"))], { set_indexed_age: [{ rule: "require_child" }], ...years(2018, null) }],
    ["start over: depression in men since 2005", [add(R("sleep")), design(RCT)], { start_over: true, ...add(R("depression"), R("men")), ...years(2005, null) }],
    ["make it liraglutide", [add(R("semaglutide")), years(2020, null)], { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
  ])("is searched at once, and what it finds is counted: %s", async (message, before, answer) => {
    const chat = await talk(stepsFrom(...before), answer);
    expect(await chat.say(message)).toMatchObject({ outcome: "answered", charge: "counted" });
    expect([chat.spent(), chat.session().steps.length]).toEqual([[1, 1, 1], before.length + 1]);
  });

  describe("with what people say around it", () => {
    const S = searchFrom(add(R("semaglutide")));
    /** Each with its right answer, and with one that does something else or only a part. */
    const REQUESTS: readonly (readonly [request: string, right: Row, wrong: Row])[] = [
      ["exclude reviews", add(X("reviews")), add(R("reviews"))],
      ["leave out surgery and chemotherapy", add(X("surgery"), X("chemotherapy")), add(X("surgery"))],
      ["nothing before 2018", years(2018, null), years(null, 2017)],
      ["2015 to 2020", years(2015, 2020), years(2015, null)],
      ["exclude reviews and anything before 2018", all(add(X("reviews")), years(2018, null)), add(X("reviews"))],
      ["only randomized trials since 2020", all(design(RCT), years(2020, null)), design(RCT)],
    ];
    const expectTheSame = (...phrases: readonly string[]) => {
      for (const phrase of phrases) for (const [request, right, wrong] of REQUESTS) expectOnly(phrase.replace("X", request), S, [right], [wrong]);
    };
    it.each([
      ...["pls", "plz", "though", "tho", "thanks", "many thanks", "thank you", "thx", "cheers", "actually", "right now", "for now", "this time", "at the moment", "if you can", "if possible", "if that's possible", "if it is possible", "if at all possible", "if that's ok", "if it's okay", "ok", "okay", "anyway", "btw", "by the way", "sorry", "obviously", "of course", "for sure"],
      ...["ideally", "preferably", "maybe", "perhaps", "here", "I think", "I guess", "I suppose", "as I said", "like I said", "that's all", "and that's it", "that is all", "thanks a lot", "thank you so much", "thank you very much", "thanks in advance", "thank you very much in advance", "pls, thanks a lot", "please and thank you"],
      ...["list", "search", "result"].flatMap((place) => [`from the ${place}`, `in this ${place}`, `from my ${place}`]), "in these results",
      ...["review", "systematic review", "scoping review", "literature review", "paper", "chapter", "manuscript", "report", "thesis", "PhD thesis", "master's thesis", "doctoral thesis", "dissertation", "assignment", "essay", "talk", "next talk", "lecture", "class", "course", "seminar", "presentation", "poster", "meeting", "journal club", "grant", "project", "own project", "protocol", "study"].map((work) => `for my ${work}`),
      ...["for our review", "for a talk", "for an essay", "for the grant"],
    ])("means the same: ... %s", (words) => expectTheSame(`X ${words}`, `X, ${words}.`));
    it.each(["again", "right?", "yeah?", "yes!", "no?", "will you?", "much appreciated"])("means the same: ..., %s", (words) => expectTheSame(`X, ${words}`));
    it.each(["no", "sorry", "thanks", "thank you", "actually", "ok", "okay", "wait", "hang on", "hold on"])("means the same after an answer: no %s, ...", (words) => expectTheSame(`no ${words}, X`, `No ${words}. X`));
    it.each(["because there are too many", "because I have those", "since I have those", "since they are useless", "as we know them", "as there are too many of them", "since it is too much"])("means the same with a reason: ... %s", (reason) => expectTheSame(`X ${reason}`, `X, ${reason}`));
    it.each([
      ...["ok", "okay", "actually", "sorry", "maybe", "perhaps", "ideally", "obviously", "btw", "by the way", "I think", "I guess", "I suppose", "I think that"].flatMap((words) => [words, `${words},`, `no ${words},`]),
      ...["hi", "hello", "hey", "so", "well", "right", "thanks", "thank you", "wait", "hang on", "hold on"].map((words) => `${words},`),
    ])("means the same behind an opening: %s ...", (words) => {
      expectTheSame(`${words} X`, `Hello! ${words} X`);
      for (const order of ["surgery should be excluded", "surgery excluded"]) expectOnly(`${words} ${order}`, S, [add(X("surgery"))], [add(R("surgery")), years(2020, null)]);
    });
    it.each(["I want you to X", "I'd like you to X", "I need you to X"])("means the same as an order: %s", (phrase) => {
      for (const [request, right, wrong] of REQUESTS.slice(0, 2)) expectOnly(phrase.replace("X", request), S, [right], [wrong]);
    });

    it("is not taken for more than that", () => {
      // Who the papers are about is a condition, and what the user looks for is a request.
      expect(missingIn("semaglutide for our elderly patients", searchFrom(), add(R("semaglutide")))).toEqual(["elderly"]);
      for (const words of ["I'm looking for", "look for", "searching for", "search for", "asking for", "I ask for", "hunting for", "hunt for"]) expect([words, missingIn(`${words} a systematic review`, S, years(2020, null))]).toEqual([words, ["systematic review"]]);
      // "Hi-C" and "OK-432" are names, and so is "well" without a comma.
      for (const name of ["Hi-C", "OK-432", "well differentiated tumours", "right ventricular failure"]) expectOnly(name, searchFrom(), [add(R(name))], [add(X(name))]);
      // "No wait lists" leaves something out, and so does "no thank you letters".
      expectOnly("no wait lists", S, [add(X("wait lists"))], [add(R("wait lists")), years(2020, null)]);
      // A list goes on behind a comma, and behind such a word.
      for (const message of ["no reviews, letters", "no reviews pls, no letters", "no reviews or letters, thanks"]) expectOnly(message, S, [add(X("reviews"), X("letters"))], [add(X("reviews")), add(X("letters"))]);
    });
  });

  it("may find nothing, and that is a result", async () => {
    const chat = await talk(FIRST.steps, years(2026, null));
    chat.backend.answer = nothingFound;
    expect(await chat.say("only since 2026")).toMatchObject({ outcome: "answered", charge: "counted", answer: { total: 0, papers: [] } });
    expect([chat.spent(), chat.session().state.revision]).toEqual([[1, 1, 1], FIRST.steps.length + 1]);
  });
});

// ── A search that is there, and ordinary sentences about it ────────────────

describe("a sentence about the search as it stands", () => {
  type Told = [message: string, before: readonly Row[], right: readonly Row[], wrong: readonly Row[]];
  const expectBoth = (...[message, before, right, wrong]: Told) => expectOnly(message, searchFrom(...before), right, wrong);
  const gone = (...kinds: string[]): Row => ({ remove_limits: kinds });
  const age = (rule: string): Row => ({ set_indexed_age: [{ rule }] });
  const notes = (present: boolean): Row => ({ set_notes: [{ present }] });
  const [sleep, later, back] = [add(R("sleep")), years(2018, null), { remove_concepts: ["c3"] } as Row];
  const [trials, dated, both] = [[sleep, design(RCT)], [sleep, years(2010, 2020)], [sleep, all(years(2010, 2020), design(RCT))]];
  /** What is left out is c3. */
  const without = (out: string) => [sleep, add(X(out))];

  it.each<Told>([
    ["papers on how semaglutide can be used in type 1 diabetes", [], [add(R("semaglutide"), R("type 1 diabetes"))], [add(X("semaglutide"), R("type 1 diabetes"))]],
    ["Which biomarkers can be used for early sepsis?", [], [add(R("biomarkers"), R("sepsis"))], [add(R("sepsis"), X("biomarkers"))]],
    ["Find papers where semaglutide may be linked to pancreatitis", [], [add(R("semaglutide"), R("pancreatitis"))], [add(R("semaglutide"), X("pancreatitis"))]],
    ["papers showing that physical activity can be protective against dementia", [], [add(R("physical activity"), R("dementia"))], []],
    ["papers on how children can be affected by screen time", [], [add(R("children"), R("screen time")), all(add(R("screen time")), age("require_child"))], [add(R("screen time")), all(add(R("screen time")), age("require_adult"))]],
    ["drug interactions that may appear in older adults on warfarin", [], [add(R("drug interactions"), R("older adults"), R("warfarin"))], [add(R("drug interactions"), R("warfarin"))]],
    ["papers on how asthma can come back after puberty", [], [add(R("asthma"), R("puberty"))], []],
    ["complications that can remain after stroke", [], [add(R("complications"), R("stroke"))], []],
    ["is paracetamol fine in late pregnancy", [], [add(R("paracetamol"), R("pregnancy"))], []],
    ["papers on whether coffee is ok in pregnancy", [], [add(R("coffee"), R("pregnancy"))], []],
    ["papers on whether coffee is ok", [], [add(R("coffee"))], []],
  ])("asks for what can be used, and is fine, somewhere: %s", expectBoth);

  it.each<Told>([
    ["surgery is fine, but no reviews", [sleep], [add(X("reviews"))], [add(R("surgery"), X("reviews"))]],
    ["surgery can be included", without("surgery"), [back], [{ ...back, ...add(R("surgery")) }]],
    ["surgery can be included again, since 2018", without("surgery"), [all(back, later)], [later, all(back, later, add(R("surgery")))]],
    ["surgery may be in there, since 2018", without("surgery"), [all(back, later)], [later]],
    ["surgery is ok with me, since 2018", without("surgery"), [all(back, later)], [later]],
    ["surgery is fine too. Since 2018", without("surgery"), [all(back, later)], [later]],
    ["surgery is no problem", without("surgery"), [back], [{ ...back, ...add(R("surgery")) }, { replace_concepts: [{ ref: "c3", ...R("surgery") }] }]],
    ["surgery can stay, since 2018", [add(R("sleep"), R("surgery"))], [later], [all(back, later)]],
    ["reviews can be included too", trials, [design(RCT, "review")], [design("review"), gone("study_design")]],
    ["reviews are fine with me", trials, [design(RCT, "review"), design(RCT, "review", "systematic_review")], [design("review"), gone("study_design")]],
    ["reviews are no problem", trials, [design(RCT, "review")], [design("review"), gone("study_design")]],
    ["reviews are no problem, since 2018", [sleep], [later], [all(design("review"), later), all(add(R("reviews")), later)]],
    ["reviews are fine with me, just nothing before 2015", [sleep], [years(2015, null)], [all(design("review"), years(2015, null)), all(add(X("reviews")), years(2015, null))]],
    ["vaping only and cohort studies are fine", [sleep], [add(R("vaping"))], [all(add(R("vaping")), design("observational_study"))]],
    ["only vaping and cohort studies are fine", [sleep], [add(R("vaping"))], [all(add(R("vaping")), design("observational_study"))]],
    ["only ER+ and surgery is fine", [sleep], [add(R("ER+"))], [add(R("ER+"), R("surgery"))]],
  ])("permits what may be there, if it says no more of it: %s", expectBoth);

  it.each<Told>([
    ["only RCTs can be included", [sleep], [design(RCT)], [add(R("insomnia"))]],
    ["only RCTs are allowed, since 2015", [sleep], [all(design(RCT), years(2015, null))], [years(2015, null), design(RCT)]],
    ["only adults can be included, since 2015", [sleep], [all(age("require_adult"), years(2015, null))], [years(2015, null), age("require_adult")]],
    ["only RCTs and systematic reviews can be included", [sleep], [design(RCT, "systematic_review")], [design(RCT), design("systematic_review")]],
    ["only systematic reviews can be included now", trials, [design("systematic_review")], [design(RCT, "systematic_review")]],
    ["only papers on adults are allowed", [sleep], [age("require_adult")], [age("require_child")]],
  ])("asks for the only thing that may be there: %s", expectBoth);

  it.each<Told>([
    ["For my review, only since 2018", without("reviews"), [later], [all(back, later)]],
    ["For my review, only since 2018", [sleep], [later], [all(design("review"), later)]],
    ["For my systematic review I only need RCTs", without("reviews"), [design(RCT)], [all(back, design(RCT))]],
    ["For my systematic review I only need RCTs", [sleep], [design(RCT)], [design("systematic_review"), design(RCT, "systematic_review")]],
    ["I'm writing a review, so only since 2018", without("reviews"), [later], [all(back, later)]],
    ["also exclude letters, as I am writing a systematic review", without("reviews"), [add(X("letters"))], [{ ...back, ...add(X("letters")) }]],
    ["this is for a scoping review. Since 2018", without("reviews"), [later], [all(back, later)]],
    ["our review covers 2015 to 2022, so use those years", without("reviews"), [years(2015, 2022)], [all(back, years(2015, 2022))]],
    ["There's a good review from 2018, so give me papers since 2018", without("reviews"), [later], []],
  ])("may name a review of the user's own: %s", expectBoth);

  it.each<Told>([
    ["I have enough reviews, show me RCTs", without("reviews"), [design(RCT)], [all(back, design(RCT))]],
    ["I have enough reviews, show me RCTs", [sleep], [design(RCT)], [design(RCT, "review")]],
    ["we have plenty of reviews. Since 2018", without("reviews"), [later], [all(back, later)]],
    ["I've read all the reviews already, only since 2018 please", without("reviews"), [later], [all(back, later)]],
    ["There are too many reviews out there, just RCTs", without("reviews"), [design(RCT)], [all(back, design(RCT))]],
    ["I already have the surgery papers, now only since 2018", without("surgery"), [later], [all(back, later)]],
    ["too few RCTs, since 2005 please", both, [years(2005, 2020)], [all(years(2005, 2020), gone("study_design"))]],
    ["too few RCTs, show me cohort studies instead", trials, [design("observational_study")], [design(RCT, "observational_study")]],
    ["There are hardly any randomized trials on this. Take observational studies instead.", trials, [design("observational_study")], [design(RCT, "observational_study")]],
    ["I've read the trials by now, show me systematic reviews instead", trials, [design("systematic_review")], [design(RCT, "systematic_review")]],
    ["we have enough trials on sleep, show me trials on insomnia", trials, [add(R("insomnia"))], [all(add(R("insomnia")), gone("study_design"))]],
  ])("may tell what the user has: %s", expectBoth);

  it.each<Told>([
    ["I work in surgery but I want papers since 2018", without("surgery"), [later], [years(null, 2018)]],
    ["Now that the surgery papers are out, only since 2018", without("surgery"), [later], [all(back, years(null, 2018))]],
    ["OK, surgery is out. Now only since 2018", without("surgery"), [later], [years(null, 2018)]],
    ["surgery is covered in another paper. Only since 2018", without("surgery"), [later], [years(null, 2018)]],
    ["my colleague does surgery, I need only papers since 2018", without("surgery"), [later], [years(null, 2018)]],
    ["alternatives to surgery, since 2018", without("surgery"), [later], [years(null, 2018)]],
  ])("leaves an exclusion as it is when it only mentions the thing: %s", expectBoth);

  it.each<Told>([
    ["include reviews again, since 2018", without("reviews"), [all(back, later)], [later]],
    ["now show me the reviews", without("reviews"), [all(back, design("review", "systematic_review"))], [design("review", "systematic_review")]],
    ["only systematic reviews, since 2018", without("reviews"), [all(back, design("systematic_review"), later)], [later, all(design("systematic_review"), later)]],
    ["also papers on surgery, since 2018", without("surgery"), [all(back, later)], [later]],
    ["I want the surgery papers back, since 2018", without("surgery"), [all(back, later)], [later]],
    ["I need reviews for my talk", without("reviews"), [all(back, design("review", "systematic_review"))], [design("review", "systematic_review")]],
    ["I'm interested in reviews, since 2018", without("reviews"), [all(back, design("review", "systematic_review"), later)], [later, all(design("review"), later)]],
    ["papers on surgery in children", without("surgery"), [all(back, add(R("surgery"), R("children")))], [add(R("children")), age("require_child")]],
  ])("takes an exclusion back when it asks for the thing: %s", expectBoth);

  it.each<Told>([
    ["it doesn't have to be an RCT", trials, [gone("study_design")], [design("clinical_trial")]],
    ["need not be an RCT", trials, [gone("study_design")], []],
    ["not necessarily an RCT", trials, [gone("study_design")], []],
    ["they don't all have to be RCTs", trials, [gone("study_design")], []],
    ["I don't need it to be an RCT", trials, [gone("study_design")], []],
    ["no need for it to be a trial", trials, [gone("study_design")], []],
    ["it doesn't have to be a systematic review", [sleep, design("systematic_review")], [gone("study_design")], []],
    ["it doesn't have to be a trial, cohort studies are fine too", trials, [design(RCT, "observational_study")], [design("observational_study")]],
    ["it doesn't have to be an RCT, show me cohort studies instead", trials, [design("observational_study")], [design(RCT)]],
    ["it has to be an RCT", trials, [], [gone("study_design")]],
    ["it doesn't have to be by Smith", [sleep, author("Smith")], [gone("authors")], [author("Jones")]],
    ["papers by Smith, it doesn't have to be by Jones", [sleep, author("Jones")], [author("Smith"), author("Smith", "Jones")], [author("Jones", "Miller"), gone("authors")]],
    ["don't limit it to Smith", [sleep, author("Smith")], [gone("authors")], []],
    ["do not limit to Smith", [sleep, author("Smith")], [gone("authors")], []],
    ["don't limit it to RCTs", trials, [gone("study_design")], []],
    ["don't restrict the search to adults", [sleep, age("require_adult")], [gone("indexed_age")], [age("require_child")]],
    ["don't limit it to 2010 to 2020", dated, [gone("years")], []],
    ["limit it to Smith", [sleep, author("Smith", "Jones")], [author("Smith")], [gone("authors")]],
    ["too few trials, show me everything", both, [gone("study_design")], [gone("years"), gone("years", "study_design")]],
    ["too few RCTs, I want to see everything", trials, [gone("study_design")], []],
    ["Only 3 RCTs? Show me everything.", trials, [gone("study_design")], []],
    ["show me everything, but only trials", trials, [], [gone("study_design")]],
    ["include everything, trials only", trials, [], [gone("study_design")]],
    ["show me everything on insomnia, trials only", trials, [add(R("insomnia"))], [{ ...add(R("insomnia")), ...gone("study_design") }]],
    ["the year is irrelevant", dated, [gone("years")], []],
    ["publication date is irrelevant", dated, [gone("years")], []],
    ["the year is not important", dated, [gone("years")], []],
    ["the upper limit is irrelevant", dated, [years(2010, null)], [years(null, 2020), gone("years")]],
    ["the study type is irrelevant", both, [gone("study_design")], [gone("years"), gone("years", "study_design")]],
    ["no preference for the study type", trials, [gone("study_design")], []],
  ])("lifts a limit when the message gives it up: %s", expectBoth);

  it.each<Told>([
    ["reviews can be left out", [sleep], [add(X("reviews"))], [design("review", "systematic_review"), add(R("reviews"))]],
    ["reviews may be left out", [sleep], [add(X("reviews"))], [add(R("reviews"))]],
    ["reviews can be taken out", [sleep], [add(X("reviews"))], [add(R("reviews"))]],
    ["reviews can be thrown out", [sleep], [add(X("reviews"))], [add(R("reviews")), design("review")]],
    ["case reports can be excluded", [sleep], [add(X("case reports"))], [design("case_report")]],
    ["case reports and letters can be left out", [sleep], [add(X("case reports"), X("letters"))], [add(X("case reports")), add(X("letters"))]],
    ["surgery can be left out. Since 2020 please", [add(R("sleep"), R("surgery")), years(2010, null)], [{ ...back, ...years(2020, null) }], [years(2020, null)]],
    ["the years can be left out", dated, [gone("years")], []],
    ["the RCT filter can be left out", both, [gone("study_design")], [gone("years")]],
    ["insomnia too, and surgery can be left out", [sleep], [add(R("insomnia"), X("surgery"))], [add(X("insomnia"), X("surgery")), add(R("insomnia"))]],
  ])("leaves out what can be left out: %s", expectBoth);

  it.each<Told>([
    ["find papers on stroke and leave children out", [], [add(R("stroke"), X("children"))], [add(X("stroke"), X("children")), add(R("children"), X("stroke")), add(R("stroke"))]],
    ["papers on stroke and take children out", [], [add(R("stroke"), X("children"))], [add(X("stroke"), X("children"))]],
    ["stroke since 2015 and leave children out", [], [all(add(R("stroke"), X("children")), years(2015, null))], [all(add(R("stroke")), years(2015, null))]],
    ["find reviews and leave insomnia out", [sleep], [all(design("review"), add(X("insomnia")))], [add(X("insomnia")), design("review"), add(X("reviews"), X("insomnia"))]],
    ["I want reviews and would like to leave insomnia out", [sleep], [all(design("review"), add(X("insomnia")))], [add(X("insomnia"))]],
    ["include statins and take yoga out", [sleep], [add(R("statins"), X("yoga"))], [add(R("statins")), add(X("statins"), X("yoga"))]],
    ["find reviews on stroke, take letters and editorials out", [], [all(add(R("stroke"), X("letters"), X("editorials")), design("review"))], [all(add(R("stroke"), X("letters")), design("review"))]],
    ["exclude yoga and take surgery out", [sleep], [add(X("yoga"), X("surgery"))], [add(X("yoga")), add(X("yoga"), R("surgery"))]],
    ["no reviews and leave children out", [sleep], [add(X("reviews"), X("children"))], [add(X("reviews")), add(X("children"))]],
    ["take surgery and letters out", [sleep], [add(X("surgery"), X("letters"))], [add(X("surgery")), add(X("letters"))]],
    ["take surgery out and show me reviews", [add(R("sleep"), R("surgery"))], [all(back, design("review"))], [back, design("review")]],
    ["keep the trials and leave surgery out", trials, [add(X("surgery"))], [{ ...add(X("surgery")), ...gone("study_design") }]],
    ["I would rather leave surgery out", [sleep], [add(X("surgery"))], [add(R("surgery"))]],
    ["you can take the RCT restriction off", both, [gone("study_design")], [gone("years")]],
    ["keep out statins", [sleep], [add(X("statins"))], [add(R("statins"))]],
    ["only reviews, and keep out statins", [sleep], [all(design("review"), add(X("statins")))], [design("review")]],
    ["maternity leave and surgery should be excluded", [sleep], [add(X("maternity leave"), X("surgery"))], [add(X("surgery")), add(X("maternity leave"))]],
  ])("leaves out what stands between \"leave\" and \"out\", and nothing before it: %s", expectBoth);

  it.each<Told>([
    ["keep the year limit but drop the RCT filter", both, [gone("study_design")], [gone("years"), gone("years", "study_design")]],
    ["keep the year limit, any study type", both, [gone("study_design")], [gone("years"), gone("years", "study_design")]],
    ["drop the years, the other filters stay the same", both, [gone("years")], [gone("study_design"), gone("years", "study_design")]],
    ["same filters, but any year", both, [gone("years")], [gone("study_design"), gone("years", "study_design")]],
    ["same criteria, all years", both, [gone("years")], [gone("study_design"), gone("years", "study_design")]],
    ["same filters, but since 2022", both, [years(2022, null)], [{ ...years(2022, null), ...gone("study_design") }, years(2022, 2026)]],
    ["keep all filters, add insomnia", both, [add(R("insomnia"))], [{ ...add(R("insomnia")), ...gone("years") }, { ...add(R("insomnia")), ...gone("study_design") }]],
    ["the other filters can stay, just lift the limit to trials", both, [gone("study_design")], [gone("years"), gone("years", "study_design")]],
    ["same filters, no author though", [...both, author("Smith")], [gone("authors")], [gone("authors", "years"), gone("authors", "study_design"), gone("years")]],
    ["keep the date limit and the RCT filter, drop Smith", [...both, author("Smith")], [gone("authors")], [gone("authors", "years"), gone("authors", "study_design"), gone("years")]],
    ["drop the Smith filter", [...dated, author("Smith")], [gone("authors")], [gone("years"), gone("authors", "years")]],
  ])("keeps the limits that are to stay, and only those: %s", expectBoth);

  it.each<Told>([
    ["papers on fetal growth restriction", trials, [add(R("fetal growth restriction"))], [{ ...add(R("fetal growth restriction")), ...gone("study_design") }]],
    ["patients without dietary restriction", trials, [], [{ ...add(R("dietary restriction")), ...gone("study_design") }, { ...add(X("dietary restriction")), ...gone("study_design") }]],
    ["what are the criteria for sepsis", trials, [], [{ ...add(R("sepsis")), ...gone("study_design") }]],
    ["papers on any skin condition", trials, [], [{ ...add(R("skin disease")), ...gone("study_design") }]],
    ["something more recent", dated, [], [gone("years")]],
    ["without any restriction", trials, [gone("study_design")], []],
    ["remove all filters", trials, [gone("study_design")], []],
    ["no more limits please", trials, [gone("study_design")], []],
    ["forget the old filters", trials, [gone("study_design")], []],
    ["drop the criteria", trials, [gone("study_design")], []],
  ])("lifts no limit for a word that belongs to a topic: %s", expectBoth);

  it.each<Told>([
    ["exclude mortality and length of stay", [sleep], [add(X("mortality"), X("length of stay"))], [add(X("mortality")), add(X("length of stay"))]],
    ["exclude mortality and hospital stays", [sleep], [add(X("mortality"), X("hospital stays"))], [add(X("mortality"))]],
    ["exclude mortality, surgery can stay", [add(R("sepsis"), R("surgery"))], [add(X("mortality"))], [{ ...back, ...add(X("mortality")) }]],
    ["papers on ALS and PLS", [], [add(R("ALS"), R("PLS"))], [add(R("ALS"), X("PLS"))]],
    ["ALS without PLS, since 2010", [add(R("ALS")), years(2005, null)], [{ ...add(X("PLS")), ...years(2010, null) }], [years(2010, null)]],
    ["no reviews pls", [sleep], [add(X("reviews"))], [add(R("reviews"))]],
    ["NO REVIEWS PLS", [sleep], [add(X("reviews"))], [add(R("reviews"))]],
    ["exclude NO donors", [sleep], [add(X("NO donors"))], [add(R("NO donors"))]],
  ])("does not mistake a part of a name for a small word: %s", expectBoth);

  it.each<Told>([
    ["Exclude case reports, though I may need them later", [sleep], [add(X("case reports"))], [design("case_report")]],
    ["Exclude surgery, otherwise the same", trials, [add(X("surgery"))], [{ ...add(X("surgery")), ...gone("study_design") }]],
    ["No surgery, that's for another paper", [sleep], [add(X("surgery"))], [add(R("surgery"))]],
    ["please no children, as the dose is different", [sleep], [add(X("children")), age("exclude_child_only")], [age("require_child"), add(R("children"))]],
    ["no reviews, my supervisor wants trials", [sleep], [all(design(RCT), add(X("reviews")))], [all(design("review"), add(X("trials")))]],
    ["exclude smokers, past-month cannabis users and children", [sleep], [add(X("smokers"), X("past-month cannabis users"), X("children"))], [add(X("smokers"), R("children")), add(X("smokers"), R("past-month cannabis users"), R("children"))]],
    ["exclude papers on stroke, last-week drinking and dementia", [sleep], [add(X("stroke"), X("last-week drinking"), X("dementia"))], [add(X("stroke"), R("dementia"))]],
    ["exclude surgery, last five years", [sleep], [{ ...add(X("surgery")), ...years(2023, 2027) }], [add(X("surgery")), { ...add(X("surgery")), ...years(null, 2022) }]],
    ["exclude surgery, last 12 months", [sleep], [], [add(X("surgery")), { ...add(X("surgery")), ...years(2026, 2027) }]],
    ["exclude letters, our librarian has those", [sleep], [add(X("letters"))], [add(R("letters"))]],
    ["no yoga, our patients are children", [sleep], [all(add(X("yoga")), age("require_child"))], [add(X("yoga"))]],
    ["no problem, only since 2018", [sleep], [later], [{ ...add(X("problem")), ...later }, years(null, 2017)]],
    ["no worries, exclude reviews then", [sleep], [add(X("reviews"))], [design("review")]],
    ["no rush, but no reviews", [sleep], [add(X("reviews"))], [design("review")]],
  ])("is over where something else begins: %s", expectBoth);

  it.each<Told>([
    ["also include last year", [sleep, years(2010, 2025)], [years(2010, 2026)], [years(2026, 2026), years(2026, null)]],
    ["last year's papers too please", [sleep, years(2010, 2025)], [years(2010, 2026)], [years(2026, 2026)]],
    ["only last year", dated, [years(2026, 2026)], [years(2010, 2026), years(2026, null)]],
    ["the last year should be 2018", dated, [years(2010, 2018)], [years(2018, 2018), years(2018, null)]],
    ["until last year", dated, [years(2010, 2026)], [years(2026, 2026), years(2010, null), years(2010, 2025)]],
    ["from 2015 to last year", dated, [years(2015, 2026)], [years(2015, null), years(2015, 2020), years(2015, 2025)]],
    ["until today", dated, [years(2010, null), years(2010, 2027)], [years(null, 2020), years(2027, null), years(2010, 2025)]],
    ["from 2015 to now", dated, [years(2015, null), years(2015, 2027)], [years(2015, 2020), years(2015, 2026)]],
    ["the last ten years only", dated, [years(2018, 2027)], [years(2017, 2027), years(2018, null), years(2018, 2020), years(2007, null), years(null, 2017), years(2010, 2017)]],
    ["the range should run to 2023 and not stop at 2019", [sleep, years(2008, 2019)], [years(2008, 2023)], [years(2008, null), years(2023, null)]],
    ["Please extend the end of the publication period to 2025.", dated, [years(2010, 2025)], [years(2025, null), years(2025, 2025)]],
    ["That's a bit thin. Go back as far as 1995.", dated, [years(1995, 2020)], [years(1995, 1995), years(null, 1995)]],
    ["Widen the years on both sides, 2000 to 2026 rather than 2010 to 2020", dated, [years(2000, 2026)], [years(2000, 2020)]],
    ["2015 to 2020 instead of 2010 to 2020", dated, [years(2015, 2020)], [years(2015, null)]],
    // To leave them out is not to give up the limit to them.
    ["now exclude papers from the last five years", [sleep, years(2023, 2027)], [years(null, 2022)], [gone("years"), years(2018, 2022)]],
    ["papers since 2015, but nothing from the last five years", [sleep, years(2023, 2027)], [years(2015, 2022)], [years(2015, 2027), years(2015, null), gone("years")]],
    ["remove the last ten years", [sleep, years(2018, 2027)], [years(null, 2017)], [gone("years")]],
    ["exclude papers from this year", [sleep, years(2027, 2027)], [years(null, 2026)], [gone("years")]],
    ["no papers from this year and last", [sleep, years(2026, 2027)], [years(null, 2025)], [gone("years")]],
    ["the last ten years instead of the last five years", [sleep, years(2023, 2027)], [years(2018, 2027)], [years(2018, 2022), gone("years")]],
    ["the last ten years rather than this year", [sleep, years(2027, 2027)], [years(2018, 2027)], [years(2018, 2026), gone("years")]],
    // What is added has to be there.
    ["also papers since last year", [sleep, years(2010, 2025)], [years(2010, null)], [years(2010, 2025), years(2026, null)]],
    ["adults, also papers since last year", [sleep, years(2010, 2025)], [{ ...add(R("adults")), ...years(2010, null) }], [add(R("adults"))]],
    ["also papers before 2005", [sleep, years(2005, 2020)], [years(null, 2020)], [years(2005, 2020), years(null, 2004)]],
    ["last year and earlier too", [sleep, years(2027, 2027)], [years(null, 2027)], [years(2027, 2027), years(null, 2026)]],
    ["start in 2012, not in 2010", dated, [years(2012, 2020)], [years(2012, null), years(2010, 2012)]],
    ["exclude 2012 to 2014", dated, [], [years(2012, 2014), years(2010, 2012), gone("years")]],
    ["2015 to 2018 would be fine", [sleep], [years(2015, 2018)], [years(2015, null), years(2018, 2018)]],
    ["tirzepatide 2022-2024 RCTs", [], [all(add(R("tirzepatide")), design(RCT), years(2022, 2024))], [all(add(R("tirzepatide")), design(RCT)), all(add(R("tirzepatide")), years(2022, 2024))]],
    ["2017 to 2025 instead", dated, [years(2017, 2025)], [years(2010, 2014), years(2017, null), years(2017, 2020)]],
    ["ok can we do 2017-2025 instead, those protocols are a bit dated", [sleep, design(RCT), years(2010, 2020)], [years(2017, 2025)], [{ ...years(2017, 2025), ...gone("study_design") }, years(2010, 2025)]],
    ["between 2017 and 2025 instead, no reviews", dated, [all(add(X("reviews")), years(2017, 2025))], [years(2017, 2025), add(X("reviews"))]],
    ["2017 to 2025 again", dated, [years(2017, 2025)], [years(2017, 2020)]],
    ["2017 to 2025 inclusive", dated, [years(2017, 2025)], [years(2018, 2024), years(2018, 2025)]],
    ["papers on the 2015-2020 guidelines", [], [], [all(add(R("guidelines")), years(2015, 2020))]],
    ["up to date evidence on sleep apnea", [], [add(R("sleep apnea"))], [all(add(R("sleep apnea")), years(null, 2027))]],
    ["how asthma can be treated but begin in 2015", [], [all(add(R("asthma")), years(2015, null))], [add(R("asthma"))]],
    ["no end-stage renal disease", dated, [add(X("end-stage renal disease"))], [all(add(X("end-stage renal disease")), years(2010, null))]],
    ["no first-year students", dated, [add(X("first-year students"))], [all(add(X("first-year students")), years(null, 2020))]],
    ["no end date", dated, [years(2010, null)], [years(2010, 2026), gone("years")]],
    ["no start year, please", dated, [years(null, 2020)], [gone("years")]],
  ])("says which years in many ways: %s", expectBoth);

  it.each<Told>([
    ["drop the author and let it run up to 2026", [...dated, author("Smith")], [{ ...years(2010, 2026), ...gone("authors") }], [gone("authors"), years(2010, 2026)]],
    ["drop the author and go back to 1995", [...dated, author("Smith")], [{ ...years(1995, 2020), ...gone("authors") }], [gone("authors"), years(1995, 2020)]],
    ["drop the author and extend the years to 2026", [...dated, author("Smith")], [{ ...years(2010, 2026), ...gone("authors") }], [gone("authors")]],
    ["drop the author and make it since 2016", [...trials, author("Smith")], [{ ...years(2016, null), ...gone("authors") }], [years(2016, null), gone("authors")]],
    ["exclude reviews and make it since 2015", dated, [all(add(X("reviews")), years(2015, null)), all(add(X("reviews")), years(2015, 2020))], [add(X("reviews"))]],
    ["no yoga and go back to 2005", dated, [all(add(X("yoga")), years(2005, 2020))], [add(X("yoga")), all(add(X("yoga")), years(2004, 2020))]],
    ["remove the notes filter", [sleep, notes(true)], [gone("notes")], [notes(false)]],
    ["the notes can go", [sleep, notes(true)], [gone("notes")], []],
    ["only papers without notes", [sleep, notes(true)], [notes(false)], []],
  ])("does both of two orders: %s", expectBoth);
});

// ── Beside a question, and what is not said twice ──────────────────────────

describe("what a proposal leaves undone", () => {
  it("goes with a question and with a part that cannot be applied, unless that is the part", () => {
    const S = searchFrom(add(R("semaglutide")));
    const questions = [{ kind: "projects", words: "Which Project do you mean?" }];
    expect(judge("since 2020 in my Project, no case reports", S, { ...years(2020, null), questions })).toMatchObject({ kind: "questions", missing: ["case reports"] });
    expect(judge("since 2020 in my Project, no case reports", S, { ...years(2020, null), ...add(X("case reports")), questions })).toMatchObject({ kind: "questions", missing: [] });
    expect(judge("since March 2020", S, { ...years(2020, null), unsupported: [{ kind: "date_precision", words: "since March 2020" }] })).toMatchObject({ kind: "unsupported", missing: [] });
    expect(judge("since March 2020", S, years(2020, null))).toMatchObject({ kind: "refused", reason: "direction_unclear", missing: ["since March 2020"] });
    expect(judge("RCTs with at least 50 patients", S, { ...add(R("trial")), unsupported: [{ kind: "sample_size", words: "at least 50 patients" }] })).toMatchObject({ kind: "unsupported", missing: ["RCTs"] });
    // Nobody can agree to what is not offered.
    expect(judge("no case reports, in my Project", S, { questions })).toMatchObject({ kind: "questions", proposal: null, missing: [] });
  });

  it("is told in the words of the message, each part once", () => {
    const S = searchFrom(add(R("sleep")));
    const missing = (message: string) => unfulfilled(message, S, S, THIS_YEAR);
    expect(missing("Only RCTs, published SINCE 2019; No Case Reports or Letters.")).toEqual(["SINCE 2019", "RCTs", "Case Reports", "Letters"]);
    expect(missing("RCTs, only RCTs")).toEqual(["RCTs"]);
    expect(missing("nothing older than 2015, exclude NO synthase")).toEqual(["nothing older than 2015", "NO synthase"]);
    expect(missing("the last five years")).toEqual(["last five years"]);
    expect(missing("I don't want anything before 2018, just 2020.")).toEqual(["don't want anything before 2018", "just 2020"]);
    expect(missing("exclude older adults, and nothing older than 2018")).toEqual(["nothing older than 2018", "older adults"]);
    expect(missing("no case reports before 2018")).toEqual(["no case reports before 2018"]);
    expect(missing("no case reports, before 2018")).toEqual(["before 2018", "case reports"]);
    expect(missing("sleep")).toEqual([]);
    // A topic does for a design if it says as much.
    expect([["RCT"], ["randomised trials"], ["trials"], ["clinical trials"]].map((topic) => unfulfilled("RCTs on sleep", S, searchFrom(add(R("sleep")), add(R(...topic))), THIS_YEAR))).toEqual([[], [], ["RCTs"], ["RCTs"]]);
  });
});
