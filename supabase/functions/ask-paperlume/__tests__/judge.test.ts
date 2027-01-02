// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ASK_LIMITS, type AskStep } from "../../_shared/askPaperLume/contract.ts";
import { applyStep, replaySteps } from "../../_shared/askPaperLume/conversation.ts";
import type { SearchEdit } from "../../_shared/librarySearch/contract.ts";
import type { SearchState } from "../../_shared/librarySearch/state.ts";
import { judgeAnswer } from "../judge.ts";
import { id, requires, topic, words, type Row } from "./support.ts";

const after = (...steps: AskStep[]): SearchState => {
  const replay = replaySteps(steps);
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  return replay.current;
};
/** A step with the search's own operations. */
const change = (revision: number, operations: readonly Row[], unsupported: readonly Row[] = []): AskStep => ({
  kind: "edit",
  edit: { version: 1, base_revision: revision, operations, unsupported, questions: [] } as unknown as SearchEdit,
  without_unsupported: unsupported.length > 0,
});
const excluding = (...texts: string[]) => ({ role: "exclude", terms: words(...texts) });
const year = { from: 2020, to: null };
const other = (text: string) => ({ kind: "other", words: text });

const empty = after();
/** c1: semaglutide (a2). */
const search = after(topic(0, "semaglutide"));
/** c1: ER+ (a2), c3: breast cancer (a4). */
const marked = after(topic(0, "ER+"), topic(1, "breast cancer"));

/** Every judgement passes through here: what leaves with one can be applied to the search it was made for. */
function judge(message: string, state: SearchState, answer: unknown) {
  const judgement = judgeAnswer(message, state, typeof answer === "string" ? answer : JSON.stringify(answer), 2027);
  const step = judgement.kind === "change" ? judgement.step : "proposal" in judgement ? judgement.proposal : null;
  if (step) {
    const next = applyStep([state], step);
    expect(next).toMatchObject({ revision: state.revision + 1 });
    if (judgement.kind === "change") expect(next).toEqual(judgement.state);
  }
  // Nothing is missing from a change that is not there.
  else if ("missing" in judgement) expect(judgement.missing).toEqual([]);
  return judgement;
}
/** The operations of a proposal, as the kinds of change they make. */
const opsOf = (step: AskStep | null | undefined) => (step?.kind === "edit" ? step.edit.operations.map(({ op }) => op) : null);

describe("no usable answer", () => {
  it.each<[detail: string, answer: unknown]>([
    ["not_json", "I cannot do that: SECRET"],
    ["unknown_field", { SECRET: true }],
    ["edit_invalid_value", { remove_concepts: ["SECRET"] }],
    ["edit_invalid_value", { set_indexed_age: [{ rule: "SECRET" }] }],
    ["edit_invalid_year", { set_years: [{ from: "SECRET", to: null }] }],
    ["edit_unknown_reference", { remove_concepts: ["c9"] }],
    ["edit_conflicting_edit", { remove_limits: ["years"], set_years: [year] }],
    ["edit_conflicting_edit", { add_concepts: [excluding("semaglutide")] }],
    // This says nothing about the size of the search.
    ["edit_too_long", { questions: [{ kind: "meaning", words: "x".repeat(201) }] }],
    ["edit_too_many", { questions: Array.from({ length: 9 }, () => ({ kind: "meaning", words: "Which one?" })) }],
    ["edit_too_long", { set_years: [year], unsupported: [other("x".repeat(201))] }],
  ])("%s: %j", (detail, answer) => {
    // `toEqual`, so that nothing the model wrote goes with it.
    expect(judge("since 2020", search, answer)).toEqual({ kind: "unusable", detail });
  });

  it("an answer that changes nothing", () => {
    expect(judge("since 2020", search, {})).toEqual({ kind: "unusable", detail: "edit_too_few" });
  });
});

describe("a proposal that is refused", () => {
  it("cannot_be_searched, with every term and name concerned", () => {
    const answer = { add_concepts: [requires("appetite", "HER2 -"), requires("1\u00bd tablets")], set_authors: [{ names: ["Larsen I", "Smith A -"] }] };
    expect(judge("HER2", search, answer)).toEqual({ kind: "refused", reason: "cannot_be_searched", names: ["HER2 -", "1\u00bd tablets", "Smith A -"], proposal: null, missing: [] });
    expect(judge("HER2", search, { add_terms: [{ ref: "c1", terms: words("HER2 -") }] })).toMatchObject({ reason: "cannot_be_searched", names: ["HER2 -"] });
  });

  const many = (count: number, length = 5) => Array.from({ length: count }, (_, i) => `${String.fromCharCode(97 + (i % 26))}${i} `.padEnd(length, "x"));
  it.each<[bound: string, answer: unknown]>([
    ["terms in a concept", { add_concepts: [requires(...many(13))] }],
    ["characters in a term", { add_concepts: [requires("x".repeat(81))] }],
    ["bytes in a change", { add_concepts: Array.from({ length: 12 }, () => requires(...many(12, 80))) }],
    ["concepts in the search", { add_concepts: many(6).map((text) => requires(text)) }],
    ["characters in the search", { add_concepts: [requires(...many(12, 80)), requires("appetite", "food intake")], add_terms: [{ ref: "c1", terms: words(...many(3, 40)) }] }],
  ])("too_large: %s", (_, answer) => {
    expect(judge("more", search, answer)).toEqual({ kind: "refused", reason: "too_large", names: [], proposal: null, missing: [] });
  });

  it("too_large: the request, when the picked filters fill it", () => {
    const texts = (name: string) => Array.from({ length: 100 }, (_, i) => `${name} ${i} `.padEnd(299, "x") + "y");
    const picked = after(
      { kind: "set_filter", limit: { kind: "keywords", include: texts("in"), match: "any", exclude: texts("out") } },
      { kind: "set_filter", limit: { kind: "assigned_study_types", group: "Trials", values: texts("type") } },
    );
    expect(judge("since 2020", picked, { set_years: [year] })).toEqual({ kind: "refused", reason: "too_large", names: [], proposal: null, missing: [] });
    // Whatever else the answer says, the user learns that the search cannot be made.
    const questions = [{ kind: "meaning", words: "Which year?" }];
    for (const more of [{ unsupported: [other("in Dutch")] }, { questions }]) expect(judge("since 2020", picked, { set_years: [year], ...more })).toMatchObject({ kind: "refused", reason: "too_large" });
    // A lost sign comes first, and then there is nothing to run.
    expect(judge("ER+ since 2020", picked, { set_years: [year] })).toEqual({ kind: "refused", reason: "sign_changed", names: ["ER+"], proposal: null, missing: [] });
  });

  it("sign_changed, with the names as they were typed", () => {
    expect(judge("ER+ and HER2\u2212 tumours", search, { add_concepts: [requires("ER"), requires("HER2+")] })).toMatchObject({ kind: "refused", reason: "sign_changed", names: ["ER+", "HER2-"] });
  });
  it("sign_changed, with the change, which the user may run all the same", () => {
    const judgement = judge("ER+ tumours since 2020", search, { add_concepts: [requires("estrogen-dependent")], set_years: [year] });
    expect(judgement).toMatchObject({ kind: "refused", reason: "sign_changed", names: ["ER+"], proposal: { kind: "edit", without_unsupported: false, edit: { base_revision: 1, questions: [], unsupported: [] } } });
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["add_concept", "add_limit"]);
  });
  it("sign_changed, with a change that has as many names with a minus as a search may have", () => {
    const eight = Array.from({ length: ASK_LIMITS.maxMinusNames }, (_, i) => `CD${i + 1}-`);
    expect(judge(`ER+ tumours, ${eight.join(" ")}`, search, { add_concepts: [requires(...eight)] })).toMatchObject({ kind: "refused", reason: "sign_changed", names: ["ER+"], proposal: { kind: "edit" } });
  });
  it("sign_changed, without a change that could not be run", () => {
    const nine = Array.from({ length: 9 }, (_, i) => `CD${i + 1}-`);
    const refused = { kind: "refused", reason: "sign_changed", names: ["ER+"], proposal: null, missing: [] };
    expect(judge("ER+ tumours", search, { start_over: true })).toEqual(refused);
    expect(judge(`ER+ tumours, ${nine.join(" ")}`, search, { add_concepts: [requires(...nine)] })).toEqual(refused);
    expect(judge("ER+ tumours that worked", search, { add_concepts: [requires("ER")], unsupported: [other("that worked")] })).toEqual(refused);
    expect(judge("ER+ tumours in my Project", search, { add_concepts: [requires("ER")], questions: [{ kind: "projects", words: "Which Project?" }] })).toEqual(refused);
  });

  it("nothing_left", () => {
    expect(judge("drop semaglutide", search, { remove_concepts: ["c1"] })).toEqual({ kind: "refused", reason: "nothing_left", names: [], proposal: null, missing: [] });
    expect(judge("start again", search, { start_over: true })).toMatchObject({ reason: "nothing_left" });
    // Also when the message does not speak of it.
    expect(judge("only since 2020", search, { remove_concepts: ["c1"] })).toMatchObject({ reason: "nothing_left", proposal: null });
  });
});

/** More pairs of a message and an answer are in `scope.test.ts`. */
describe("a proposal that may not be what the message asks for", () => {
  it.each<[message: string, state: SearchState, careless: Row, reason: string, names: string[], ops: string[] | null, careful: Row]>([
    ["Find ER+ breast cancer papers", empty, { add_concepts: [excluding("ER+"), requires("breast cancer")] }, "direction_unclear", ["ER+"], ["add_concept", "add_concept"], { add_concepts: [requires("ER+"), requires("breast cancer")] }],
    ["Exclude ER+ breast cancer", empty, { add_concepts: [requires("ER+"), requires("breast cancer")] }, "direction_unclear", ["ER+"], ["add_concept", "add_concept"], { add_concepts: [excluding("ER+"), requires("breast cancer")] }],
    ["only since 2020", marked, { remove_concepts: ["c1"], set_years: [year] }, "scope_unclear", ["ER+"], ["remove_concept", "add_limit"], { set_years: [year] }],
    // Nobody can look at this one and decide: it would find other papers than it says.
    ["Find studies about breast cancer", empty, { add_concepts: [requires("ER + breast cancer")] }, "term_unclear", ["ER + breast cancer"], null, { add_concepts: [requires("breast cancer")] }],
  ])("is not run by itself: %s", (message, state, careless, reason, names, ops, careful) => {
    const judgement = judge(message, state, careless);
    expect(judgement).toMatchObject({ kind: "refused", reason, names });
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(ops);
    expect(judge(message, state, careful).kind).toBe("change");
  });

  it("is refused for an unclear sign first, and then never offered", () => {
    const refused = { kind: "refused", reason: "term_unclear", names: ["ER + breast cancer"], proposal: null, missing: [] };
    // The sign is lost as well. The reading that would find the wrong papers must not be one click away.
    expect(judge("ER+ breast cancer", empty, { add_concepts: [requires("ER + breast cancer")] })).toEqual(refused);
    expect(judge("only since 2020", marked, { set_years: [year], add_terms: [{ ref: "c3", terms: words("ER + breast cancer") }] })).toEqual(refused);
    expect(judge("exclude chemotherapy", marked, { add_concepts: [excluding("ER + breast cancer")] })).toEqual(refused);
  });

  it("is refused for a lost sign before anything else is said about it", () => {
    expect(judge("only since 2020", marked, { replace_concepts: [{ ref: "c1", ...requires("ER-") }], set_years: [year] })).toMatchObject({ reason: "sign_changed", names: ["ER+"], proposal: { kind: "edit" } });
  });

  it("is refused also beside a question or a part that cannot be applied, and then it is not offered", () => {
    for (const more of [{ questions: [{ kind: "projects", words: "Which Project?" }] }, { unsupported: [other("in Dutch")] }]) {
      expect(judge("Exclude ER+ tumours, in my Project, in Dutch", search, { add_concepts: [requires("ER+")], ...more })).toEqual({ kind: "refused", reason: "direction_unclear", names: ["ER+"], proposal: null, missing: [] });
      expect(judge("since 2020, in my Project, in Dutch", marked, { remove_concepts: ["c1"], set_years: [year], ...more })).toEqual({ kind: "refused", reason: "scope_unclear", names: ["ER+"], proposal: null, missing: [] });
    }
    // Here nothing would be left to search for, and the question would hide it.
    expect(judge("the ones in my Project", search, { remove_concepts: ["c1"], questions: [{ kind: "projects", words: "Which Project?" }] })).toEqual({ kind: "refused", reason: "scope_unclear", names: ["semaglutide"], proposal: null, missing: [] });
  });

  it("is not offered when it could not be run", () => {
    const nine = Array.from({ length: 9 }, (_, i) => `CD${i + 1}-`);
    expect(judge(`Exclude ${nine.join(", ")}`, search, { add_concepts: [requires(...nine)] })).toEqual({ kind: "refused", reason: "direction_unclear", names: nine, proposal: null, missing: [] });
  });
});

describe("names with a number and a minus", () => {
  const names = (count: number, from = 1) => Array.from({ length: count }, (_, i) => `CD${from + i}-`);
  const ask = (state: SearchState, list: string[], more: Row = {}) => judge(list.join(", "), state, { add_concepts: [requires(...list)], ...more });

  it("may be eight in a search, not nine, and all nine are named", () => {
    expect(ASK_LIMITS.maxMinusNames).toBe(8);
    expect(ask(empty, names(8)).kind).toBe("change");
    expect(ask(empty, names(9))).toEqual({ kind: "refused", reason: "too_many_minus_names", names: names(9), proposal: null, missing: [] });
  });

  it("count together with those the search has, and without those it loses", () => {
    const eight = after(topic(0, ...names(8)));
    expect(ask(eight, names(1, 9))).toMatchObject({ kind: "refused", reason: "too_many_minus_names", names: names(9) });
    expect(judge("CD9- instead of CD1-", eight, { remove_terms: [{ ref: "c1", terms: ["a2"] }], add_terms: [{ ref: "c1", terms: words("CD9-") }] }).kind).toBe("change");
  });
});

describe("a question", () => {
  const questions = [{ kind: "projects", words: "Which Project do you mean?" }];
  const unsupported = [{ kind: "sample_size", words: "more than 100 participants" }];

  it("goes with the change it belongs to, which no longer asks", () => {
    const judgement = judge("since 2020, in my Project", search, { set_years: [year], questions });
    expect(judgement).toMatchObject({ kind: "questions", questions, unsupported: [], proposal: { without_unsupported: false, edit: { questions: [], unsupported: [] } } });
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["add_limit"]);
  });

  it("goes with what cannot be applied, too", () => {
    expect(judge("since 2020", search, { set_years: [year], questions, unsupported })).toMatchObject({ kind: "questions", questions, unsupported, proposal: { without_unsupported: true, edit: { questions: [], unsupported } } });
  });

  it("stands alone when the model only asks", () => {
    expect(judge("in my Project", search, { questions })).toEqual({ kind: "questions", questions, unsupported: [], proposal: null, missing: [] });
    // A proposal with nothing but the wish would hide that the topic of the message is not in it.
    for (const message of ["sleep papers in my Project, more than 100 participants", "ER+ tumours in my Project, more than 100 participants"]) {
      expect(judge(message, search, { questions, unsupported })).toEqual({ kind: "questions", questions, unsupported, proposal: null, missing: [] });
    }
  });

  const nine = Array.from({ length: 9 }, (_, i) => `CD${i + 1}-`);
  it.each<[reason: string, message: string, answer: Row, names: string[]]>([
    ["sign_changed", "ER+ tumours in my Project", { add_concepts: [requires("ER")] }, ["ER+"]],
    ["too_many_minus_names", nine.join(" "), { add_concepts: [requires(...nine)] }, nine],
    ["cannot_be_searched", "HER2 in my Project", { add_concepts: [requires("HER2 -")] }, ["HER2 -"]],
  ])("does not hide a change that is refused: %s", (reason, message, answer, names) => {
    expect(judge(message, search, { ...answer, questions })).toEqual({ kind: "refused", reason, names, proposal: null, missing: [] });
    expect(judge(message, search, { ...answer, questions, unsupported })).toEqual({ kind: "refused", reason, names, proposal: null, missing: [] });
  });

  it("may leave the search empty until it is answered: a new search in a Project", () => {
    expect(judge("start over, in my Project", search, { start_over: true, questions })).toMatchObject({ kind: "questions", proposal: { edit: { operations: [{ op: "reset" }] } } });
  });

  it("hides nothing behind a new search where there was none", () => {
    for (const more of [{}, { unsupported }]) expect(judge("start over, in my Project", empty, { start_over: true, questions, ...more })).toEqual({ kind: "questions", questions, unsupported: [], ...more, proposal: null, missing: [] });
    // It is a change where the search has anything, a picked filter or a wish too, and with a topic.
    const picked = after({ kind: "set_filter", limit: { kind: "projects", include: [id(7)], match: "any", exclude: [] } });
    for (const state of [search, picked, after(change(0, [], [other("that worked")])), after(change(0, [{ op: "add_limit", limit: { kind: "years", ...year } }]))]) {
      const judgement = judge("start over, in my Project", state, { start_over: true, questions });
      expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["reset"]);
    }
    const judgement = judge("start over with sleep, in my Project", empty, { start_over: true, add_concepts: [requires("sleep")], questions });
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["reset", "add_concept"]);
    expect(judge("start over", empty, { start_over: true })).toMatchObject({ kind: "refused", reason: "nothing_left" });
  });

  it("may be about a sign that the change leaves out", () => {
    const about = [{ kind: "meaning", words: "Do you mean ER+ tumours only?" }];
    expect(judge("ER+ since 2020", search, { set_years: [year], questions: about })).toMatchObject({ kind: "questions", proposal: { kind: "edit" } });
  });
});

describe("a wish that cannot be applied", () => {
  const unsupported = [{ kind: "finding_or_effect", words: "that worked" }];

  it("goes with the rest of the change", () => {
    const judgement = judge("since 2020, that worked", search, { set_years: [year], unsupported });
    expect(judgement).toMatchObject({ kind: "unsupported", unsupported, proposal: { without_unsupported: true, edit: { unsupported } } });
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["add_limit"]);
  });

  it("can be noted beside a search that stays as it is", () => {
    expect(judge("only those that worked", search, { unsupported })).toMatchObject({ kind: "unsupported", unsupported, proposal: { edit: { operations: [], unsupported } } });
  });

  it("stands alone when nothing would be left to search for", () => {
    expect(judge("only those that worked", empty, { unsupported })).toEqual({ kind: "unsupported", unsupported, proposal: null, missing: [] });
    expect(judge("drop semaglutide, only those that worked", search, { remove_concepts: ["c1"], unsupported })).toMatchObject({ kind: "unsupported", proposal: null });
  });

  it("does not excuse a sign that was lost, unless it is about that sign", () => {
    expect(judge("ER+ tumours that worked", search, { add_concepts: [requires("ER")], unsupported })).toMatchObject({ kind: "refused", reason: "sign_changed" });
    expect(judge("since 2020, are PR+ ones rarer?", search, { set_years: [year], unsupported: [other("are PR+ ones rarer?")] })).toMatchObject({ kind: "unsupported", proposal: { kind: "edit" } });
  });
});

describe("a change", () => {
  it("leaves with the search it leads to", () => {
    const judgement = judge("since 2020", search, { set_years: [year] });
    expect(judgement).toMatchObject({ kind: "change", warnings: [], step: { kind: "edit", without_unsupported: false }, state: { revision: 2, plan: { limits: [{ kind: "years", ...year }] } } });
    expect(judge("semaglutide", empty, "```json\n" + JSON.stringify({ add_concepts: [requires("semaglutide")] }) + "\n```").kind).toBe("change");
  });

  it("says when it left out a repeated term or took out a picked filter", () => {
    const picked = after(topic(0, "semaglutide"), { kind: "set_filter", limit: { kind: "projects", include: [id(7)], match: "any", exclude: [] } });
    expect(judge("add Semaglutide and drop the Project", picked, { add_terms: [{ ref: "c1", terms: words("Semaglutide", "Ozempic") }], remove_limits: ["projects"] })).toMatchObject({
      kind: "change",
      warnings: [{ code: "duplicate_term" }, { code: "local_limit_removed", path: "local.projects" }],
    });
  });
});

describe("a wish to leave out animals", () => {
  const reported = (judgement: ReturnType<typeof judge>) => ("unsupported" in judgement ? judgement.unsupported : null);
  /** c1: semaglutide (a2), and without c3: children (a4). */
  const adults = after(topic(0, "semaglutide"), change(1, [{ op: "add_concept", concept: { role: "exclude", alternatives: words("children") } }]));

  it.each<[what: string, message: string, answer: Row, unsupported: Row[], ops: string[]]>([
    ["reported by the model", "exclude animal studies", { unsupported: [other("exclude animal studies")] }, [other("exclude animal studies")], []],
    ["reported in other words", "no mice, only in humans", { unsupported: [other("humans only")] }, [other("humans only")], []],
    ["reported as people", "only people", { unsupported: [other("only people")] }, [other("only people")], []],
    ["forgotten beside another change", "since 2020, and exclude animal studies", { set_years: [year] }, [other("animal studies")], ["add_limit"]],
    ["forgotten beside another report", "no mice, at least 50 patients", { unsupported: [{ kind: "sample_size", words: "at least 50" }] }, [{ kind: "sample_size", words: "at least 50" }, other("mice")], []],
    ["made an exclusion", "no animal studies", { add_concepts: [excluding("animals", "mice")] }, [other("animal studies")], []],
    ["made an exclusion in words that code does not know", "I am not interested in anything with mice", { add_concepts: [excluding("mice")] }, [other("mice")], []],
    ["made an exclusion in another language", "keine Tierversuche", { add_concepts: [excluding("animal experiments", "rats")] }, [other("animal experiments")], []],
    ["made an exclusion together with something else", "exclude animal and in vitro studies", { add_concepts: [excluding("animal studies", "in vitro")] }, [other("animal")], ["add_concept"]],
    ["added to an exclusion together with something else", "no rats and no infants", { add_terms: [{ ref: "c3", terms: words("rats", "infants") }] }, [other("rats")], ["add_alternatives"]],
    ["left out beside a report about people", "Only people with diabetes, no mice", { add_concepts: [excluding("mice")], unsupported: [{ kind: "participant_condition", words: "only people with diabetes" }] }, [{ kind: "participant_condition", words: "only people with diabetes" }, other("mice")], []],
    ["made an exclusion beside another change", "since 2020, no mice", { set_years: [year], add_concepts: [requires("appetite"), excluding("mouse")] }, [other("mice")], ["add_concept", "add_limit"]],
    ["made an exclusion and reported", "no mice", { add_concepts: [excluding("mice")], unsupported: [other("no mice")] }, [other("no mice")], []],
    ["added to an exclusion", "since 2020, no rats either", { set_years: [year], add_terms: [{ ref: "c3", terms: words("rats") }] }, [other("rats")], ["add_limit"]],
    ["put into an exclusion that is replaced", "no rats either", { replace_concepts: [{ ref: "c3", ...excluding("rats") }] }, [other("rats")], []],
    ["beside a topic that names an animal", "add mouse models, but no rats", { add_terms: [{ ref: "c1", terms: words("mouse model") }] }, [other("rats")], ["add_alternatives"]],
    ["beside a new topic that names an animal", "studies in mice but not in rats", { add_concepts: [requires("mice")] }, [other("rats")], ["add_concept"]],
    ["made an exclusion beside other words in quotes", "\"food noise\" in the title, no mice", { add_concepts: [requires("food noise"), excluding("mice")] }, [other("mice")], ["add_concept"]],
    ["made an exclusion beside other words that are mentioned", "papers that mention hunger, I don't like mice", { add_concepts: [requires("hunger"), excluding("mice")] }, [other("mice")], ["add_concept"]],
    ["beside another exclusion", "no rats, no adolescents or infants", { add_concepts: [excluding("adolescents")], add_terms: [{ ref: "c3", terms: words("infants") }] }, [other("rats")], ["add_concept", "add_alternatives"]],
  ])("is reported when it was %s", (_, message, answer, unsupported, ops) => {
    const judgement = judge(message, adults, answer);
    expect(judgement.kind).toBe("unsupported");
    expect(reported(judgement)).toEqual(unsupported);
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(ops);
  });

  it("is reported when it is said of people, beside another report", () => {
    const small = { kind: "sample_size", words: "at least 50 patients" };
    expect(judge("humans only, at least 50 patients", search, { unsupported: [small] })).toMatchObject({ kind: "unsupported", unsupported: [small, other("humans only")] });
    expect(judge("humans only, at least 50 patients", search, { unsupported: [small, other("Humans only")] })).toMatchObject({ unsupported: [small, other("Humans only")] });
  });

  it("is settled when it is taken back, and not when another one is", () => {
    const small = { kind: "sample_size", words: "at least 50 patients" };
    // n3: humans only. n4: at least 50 patients.
    const noted = after(topic(0, "semaglutide"), change(1, [], [other("humans only"), small]));
    expect(judge("forget humans only", noted, { dismiss_not_applied: ["n3"] })).toMatchObject({ kind: "change", state: { plan: { not_applied: [small] } } });
    expect(judge("forget the 50 patients, humans only", noted, { dismiss_not_applied: ["n4"] })).toMatchObject({ kind: "unsupported", unsupported: [other("humans only")] });
  });

  it("is reported beside a wish about words", () => {
    for (const more of [{}, { add_concepts: [excluding("mice")] }]) {
      const judgement = judge("since 2020, exclude mice in the title, and no animal studies", search, { set_years: [year], ...more });
      expect(judgement).toMatchObject({ kind: "unsupported", unsupported: [other("animal studies")] });
      expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["add_limit"]);
    }
  });

  it("is reported although a topic with animals, or an exclusion of their names, changes as well", () => {
    const mice = after(topic(0, "mouse models"));
    expect(judge("keine Tierversuche", mice, { add_concepts: [excluding("rats")] })).toMatchObject({ kind: "unsupported", unsupported: [other("rats")] });
    expect(judge("add rat models, but no other animal studies", mice, { add_terms: [{ ref: "c1", terms: words("rat models") }] })).toMatchObject({ kind: "unsupported", unsupported: [other("animal studies")] });
    // Here the words were left out: "exclude papers that mention mice or rats".
    const named = after(topic(0, "semaglutide"), change(1, [{ op: "add_concept", concept: { role: "exclude", alternatives: words("mice", "rats") } }]));
    const judgement = judge("leave out animal studies, the word mice is fine", named, { remove_terms: [{ ref: "c3", terms: ["a4"] }] });
    expect(judgement).toMatchObject({ kind: "unsupported", unsupported: [other("animal studies")] });
    expect("proposal" in judgement && opsOf(judgement.proposal)).toEqual(["remove_alternatives"]);
  });

  it("is reported beside a question, and an animal that is only named is not", () => {
    const questions = [{ kind: "projects", words: "Which Project do you mean?" }];
    expect(judge("no mice, in my Project", search, { questions })).toEqual({ kind: "questions", questions, unsupported: [other("mice")], proposal: null, missing: [] });
    expect(judge("sleep in mice, in my Project", search, { questions })).toEqual({ kind: "questions", questions, unsupported: [], proposal: null, missing: [] });
    // Once it proposes something, it should have come to the mice as well.
    expect(judge("sleep in mice, in my Project", search, { questions, add_concepts: [requires("sleep")] })).toMatchObject({ kind: "questions", unsupported: [other("mice")] });
  });

  it("is reported for an animal that is only named, beside another report", () => {
    const small = { kind: "sample_size", words: "at least 50" };
    expect(judge("sleep in mice, at least 50", search, { unsupported: [small] })).toMatchObject({ kind: "unsupported", unsupported: [small, other("mice")] });
  });

  it("is not reported twice when the model asks about it", () => {
    const questions = [{ kind: "meaning", words: "Do you also mean animal cells?" }];
    expect(judge("no animal studies", search, { add_concepts: [excluding("animals")], questions })).toEqual({ kind: "questions", questions, unsupported: [], proposal: null, missing: [] });
  });

  it("can be taken back", () => {
    const set = after(topic(0, "semaglutide"), change(1, [], [other("no animal studies")]));
    const judgement = judge("forget what I said about excluding animal studies", set, { dismiss_not_applied: ["n3"] });
    expect(judgement).toMatchObject({ kind: "change", state: { plan: { not_applied: [] } } });
  });

  it("is still there when another wish is taken back", () => {
    const set = after(topic(0, "semaglutide"), change(1, [], [{ kind: "sample_size", words: "at least 50 people" }]));
    for (const more of [{}, { add_concepts: [excluding("mice")] }]) {
      expect(judge("Forget the sample size, but no mice", set, { dismiss_not_applied: ["n3"], ...more })).toMatchObject({ kind: "unsupported", unsupported: [other("mice")], proposal: { edit: { operations: [{ op: "dismiss_not_applied" }] } } });
    }
  });

  it.each([
    ["nothing in rodents please, since 2020", "rodents"],
    ["since 2020, animal studies should be excluded", "animal studies"],
    ["since 2020, limit to humans", "limit to humans"],
    // A topic is not lost in silence either, and neither are words to leave out.
    ["since 2020, in mice", "mice"],
    ["since 2020, exclude papers that mention mice", "mice"],
  ])("is reported in other words when a model forgets it: %s", (message, words) => {
    expect(judge(message, search, { set_years: [year] })).toMatchObject({ kind: "unsupported", unsupported: [other(words)], proposal: { edit: { operations: [{ op: "add_limit" }] } } });
  });

  it("is met by a search that has the animals", () => {
    const mice = after(topic(0, "obese mice"));
    expect(judge("the mice ones since 2020", mice, { set_years: [year] }).kind).toBe("change");
    expect(judge("semaglutide in mice", empty, { add_concepts: [requires("semaglutide"), requires("murine")] }).kind).toBe("change");
    expect(judge("or mouse studies", search, { add_terms: [{ ref: "c1", terms: words("mouse") }] }).kind).toBe("change");
    expect(judge("leave out papers that mention mice", search, { add_concepts: [excluding("mice")] }).kind).toBe("change");
    // An exclusion of mice has nothing of a search for dogs, but names an animal. That is as far as this looks. Another check misses the dogs.
    expect(judge("no papers with the word mice, in dogs", search, { add_concepts: [excluding("mice")] })).toMatchObject({ kind: "refused", reason: "direction_unclear", missing: ["dogs"] });
  });

  it("takes no word for people as a topic", () => {
    const people = (...texts: string[]) => judge("only in humans", search, { add_concepts: [requires(...texts)] });
    expect(people("humans", "human")).toMatchObject({ kind: "unsupported", unsupported: [other("only in humans")], proposal: { edit: { operations: [] } } });
    const opsFor = (...texts: string[]) => {
      const judgement = people(...texts);
      return "proposal" in judgement ? opsOf(judgement.proposal) : null;
    };
    expect([opsFor("humans", "adults"), opsFor("human", "patients", "volunteers"), opsFor("adults"), opsFor("humans", "older adults")]).toEqual([[], [], ["add_concept"], ["add_concept"]]);
    // To leave them out, or to search for them, is something else.
    expect(judge("trust between humans and robots", search, { add_concepts: [requires("humans"), requires("robots")] }).kind).toBe("change");
    const both = judge("compare mice and humans", search, { add_concepts: [requires("humans")] });
    expect(both).toMatchObject({ kind: "unsupported", unsupported: [other("mice")] });
    expect("proposal" in both && opsOf(both.proposal)).toEqual(["add_concept"]);
    const without = judge("only in humans, no patients", search, { add_concepts: [excluding("patients")] });
    expect("proposal" in without && opsOf(without.proposal)).toEqual(["add_concept"]);
  });

  it("stays when people take the place of the animals", () => {
    /** c1: semaglutide (a2), c3: mice (a4). */
    const mice = after(topic(0, "semaglutide"), topic(1, "mice"));
    const judgement = judge("now the same in humans", mice, { replace_concepts: [{ ref: "c3", ...requires("humans", "human") }] });
    expect(judgement).toMatchObject({ kind: "unsupported", unsupported: [other("in humans")], proposal: { edit: { operations: [{ op: "remove_concept", ref: "c3" }] } } });
    expect(judge("now the same in humans", mice, { remove_concepts: ["c3"] })).toMatchObject({ kind: "unsupported", unsupported: [other("in humans")] });
    expect(judge("now the same in humans", mice, { replace_concepts: [{ ref: "c3", ...requires("people with obesity") }] })).toMatchObject({ kind: "unsupported", proposal: { edit: { operations: [{ op: "replace_concept" }] } } });
  });

  it("is no wish about food or about an operation with a robot", () => {
    expect(judge("iron status on diets without animal products", empty, { add_concepts: [requires("iron status"), requires("diet without animal products", "vegan diet")] }).kind).toBe("change");
    const robot = judge("VATS lobectomy and chronic pain, exclude RATS", empty, { add_concepts: [requires("VATS lobectomy"), excluding("RATS", "robotic lobectomy")] });
    expect(robot).toMatchObject({ kind: "change", state: { plan: { concepts: [{}, { role: "exclude", alternatives: [{ text: "RATS" }, { text: "robotic lobectomy" }] }] } } });
  });

  it("takes headings for animals out of an exclusion, too", () => {
    const judgement = judge("no animal models, nothing in vitro", search, { add_concepts: [excluding("Disease Models, Animal", "in vitro", "Animal Experimentation")] });
    expect(judgement).toMatchObject({ kind: "unsupported", unsupported: [other("animal models")], proposal: { edit: { operations: [{ op: "add_concept", concept: { alternatives: [{ text: "in vitro" }] } }] } } });
  });

  it("is no wish about words when the papers contain experiments", () => {
    const judgement = judge("exclude papers containing animal experiments", search, { add_concepts: [excluding("animal experiments", "mice")] });
    expect(judgement).toMatchObject({ kind: "unsupported", unsupported: [other("animal experiments")], proposal: { edit: { operations: [] } } });
  });

  it("is not made by a message that says the opposite", () => {
    for (const wish of ["animal studies are fine", "also in mice", "include animal studies"]) expect([wish, judge(`since 2020, ${wish}`, search, { set_years: [year] }).kind]).toEqual([wish, "change"]);
    expect(judge("since 2020, and do not exclude animal studies", search, { set_years: [year] }).kind).toBe("change");
    expect(judge("No, only in rats", search, { add_concepts: [requires("rats")] }).kind).toBe("change");
  });

  it("is met when animals were a topic and go", () => {
    /** c1: semaglutide (a2), c3: mice (a4), rats (a5). */
    const set = after(topic(0, "semaglutide"), topic(1, "mice", "rats"));
    expect(judge("Remove mice", set, { remove_concepts: ["c3"] })).toMatchObject({ kind: "change", state: { plan: { concepts: [{ ref: "c1" }] } } });
    expect(judge("Remove rats", set, { remove_terms: [{ ref: "c3", terms: ["a5"] }] }).kind).toBe("change");
    expect(judge("no mice, dogs instead", set, { replace_concepts: [{ ref: "c3", ...requires("dogs") }] }).kind).toBe("change");
    // To leave them out as well is another wish, and so is what happens to another topic.
    expect(judge("Remove mice", set, { remove_concepts: ["c3"], add_concepts: [excluding("mice")] })).toMatchObject({ kind: "unsupported", unsupported: [other("mice")] });
    expect(judge("drop semaglutide, no rabbits", set, { remove_concepts: ["c1"] })).toMatchObject({ kind: "unsupported", unsupported: [other("rabbits")] });
  });

  it("is something else than a wish about words, or about a topic that begins with an animal", () => {
    for (const wish of ["exclude papers that mention mice", "without the word \"mice\"", "no papers with mice in the title"]) expect([wish, judge(wish, search, { add_concepts: [excluding("mice")] }).kind]).toEqual([wish, "change"]);
    expect(judge("exclude animal protein diets", search, { add_concepts: [excluding("animal protein")] }).kind).toBe("change");
    expect(judge("exclude heart rate variability", search, { add_concepts: [excluding("heart rate variability")] }).kind).toBe("change");
  });
});
