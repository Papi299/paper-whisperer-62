import { describe, expect, it } from "vitest";
import {
  applySearchEdit,
  clearLocalLimit,
  createSearch,
  LIBRARY_SEARCH_LIMITS as L,
  modelContext,
  restoreSearch,
  setLocalLimit,
  toSearchRequest,
  type EditOutcome,
  type SearchState,
  type TermRelation,
} from "@/lib/librarySearch";

const term = (text: string, relation: TermRelation = "literal", match = "words") => ({ text, match, relation });
const require_ = (...alternatives: unknown[]) => ({ role: "require", alternatives });
const editOf = (state: SearchState, operations: unknown[], more: Record<string, unknown> = {}) => ({
  version: 1,
  base_revision: state.revision,
  operations,
  unsupported: [],
  questions: [],
  ...more,
});
const applied = (outcome: EditOutcome): SearchState => {
  if (outcome.status !== "applied") throw new Error(JSON.stringify(outcome));
  return outcome.state;
};
const apply = (state: SearchState, ...operations: unknown[]) => applied(applySearchEdit(state, editOf(state, operations)));
const issue = (outcome: { status: string; issues?: readonly { path: string; code: string }[] }) =>
  outcome.issues ? outcome.issues.map(({ path, code }) => `${path} ${code}`).join(", ") : outcome.status;
const texts = (state: SearchState) => state.plan.concepts.map((concept) => concept.alternatives.map((alternative) => alternative.text));

const PROJECT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PAPER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const semaglutide = { op: "add_concept", concept: require_(term("semaglutide"), term("Ozempic", "synonym"), term("Wegovy", "synonym")) };
const appetite = { op: "add_concept", concept: require_(term("appetite"), term("hunger", "synonym"), term("food intake", "related")) };

describe("a conversation about semaglutide and appetite", () => {
  const first = apply(createSearch(), semaglutide, appetite);
  const second = apply(
    first,
    { op: "add_limit", limit: { kind: "study_design", designs: ["randomized_controlled_trial"], include_unconfirmed: false } },
    { op: "add_limit", limit: { kind: "years", from: 2020, to: null } },
  );
  const third = apply(second, { op: "add_limit", limit: { kind: "indexed_age", rule: "exclude_child_only" } });

  it("keeps every earlier constraint while it narrows", () => {
    expect(texts(third)).toEqual([["semaglutide", "Ozempic", "Wegovy"], ["appetite", "hunger", "food intake"]]);
    expect(third.plan.limits.map((limit) => limit.kind)).toEqual(["study_design", "years", "indexed_age"]);
    expect([first, second, third].map((state) => state.revision)).toEqual([1, 2, 3]);
  });

  it("becomes one executable request", () => {
    const outcome = toSearchRequest(third, { limit: 10, offset: 20, facets: true, orderedIds: 500 });
    expect(outcome).toEqual({
      status: "ready",
      request: {
        version: 1,
        scope: { kind: "library" },
        concepts: third.plan.concepts,
        limits: {
          study_design: { designs: ["randomized_controlled_trial"], include_unconfirmed: false },
          years: { from: 2020, to: null },
          indexed_age: { rule: "exclude_child_only" },
        },
        page: { limit: 10, offset: 20 },
        include: { facets: true, ordered_ids: 500 },
      },
    });
  });

  it("changes only what a later edit names", () => {
    const [drug, outcome] = third.plan.concepts;
    const edited = apply(
      third,
      { op: "replace_limit", limit: { kind: "years", from: 2018, to: 2024 } },
      { op: "remove_alternatives", ref: outcome.ref, alternatives: [outcome.alternatives[2].ref] },
      { op: "add_alternatives", ref: outcome.ref, alternatives: [term("satiety", "synonym")] },
      { op: "remove_limit", kind: "indexed_age" },
    );
    expect(edited.plan.concepts[0]).toEqual(drug);
    expect(texts(edited)[1]).toEqual(["appetite", "hunger", "satiety"]);
    expect(edited.plan.limits).toEqual([second.plan.limits[0], { kind: "years", from: 2018, to: 2024 }]);
  });

  it("restores an earlier state as a new revision that old edits cannot touch", () => {
    const restored = restoreSearch(third, first);
    expect(restored.plan).toEqual(first.plan);
    expect(restored.revision).toBe(4);
    expect(issue(applySearchEdit(restored, editOf(first, [{ op: "remove_concept", ref: "c1" }])))).toBe("edit.base_revision stale_revision");
    // A new item never takes a reference that was in use after the restored state.
    expect(apply(restoreSearch(apply(first, { op: "add_concept", concept: require_(term("ghrelin")) }), first), { op: "add_concept", concept: require_(term("leptin")) }).plan.concepts[2].ref).toBe("c11");
  });

  it("starts over only on request, library values included", () => {
    const local = setLocalLimit(third, third.revision, { kind: "projects", include: [PROJECT], match: "any", exclude: [] });
    if (local.status !== "applied") throw new Error(issue(local));
    const fresh = apply(local.state, { op: "reset" }, { op: "add_concept", concept: require_(term("sleep")) });
    expect(texts(fresh)).toEqual([["sleep"]]);
    expect([fresh.plan.limits, fresh.local]).toEqual([[], []]);
  });
});

describe("a wish the library cannot answer", () => {
  const search = apply(createSearch(), { op: "add_concept", concept: require_(term("exercise-induced hunger"), term("hunger after exercise", "synonym")) });
  const wish = { kind: "participant_condition", words: "only in people who have type 2 diabetes" };
  const edit = editOf(search, [{ op: "add_limit", limit: { kind: "years", from: 2015, to: null } }], { unsupported: [wish] });

  it("changes nothing until the user agrees, and then keeps the wish visible", () => {
    expect(applySearchEdit(search, edit)).toEqual({ status: "unsupported", unsupported: [wish] });
    const agreed = applied(applySearchEdit(search, edit, { acceptUnsupported: true }));
    expect(agreed.plan.limits).toEqual([{ kind: "years", from: 2015, to: null }]);
    expect(agreed.plan.not_applied).toEqual([{ ref: "n4", ...wish }]);
    expect(modelContext(agreed).not_applied).toHaveLength(1);
    expect(apply(agreed, { op: "dismiss_not_applied", ref: "n4" }).plan.not_applied).toEqual([]);
    // The agreement counts once: the same edit is stale afterwards.
    expect(issue(applySearchEdit(agreed, edit, { acceptUnsupported: true }))).toBe("edit.base_revision stale_revision");
  });

  it("lists six such wishes at most, however many edits brought them", () => {
    const six = applied(applySearchEdit(search, editOf(search, [], { unsupported: Array.from({ length: 6 }, () => wish) }), { acceptUnsupported: true }));
    expect(six.plan.not_applied).toHaveLength(6);
    expect(issue(applySearchEdit(six, editOf(six, [], { unsupported: [wish] }), { acceptUnsupported: true }))).toBe("plan.not_applied too_many");
  });

  it("asks before it guesses, and applies nothing meanwhile", () => {
    const question = { kind: "projects", words: "my thesis project" };
    expect(applySearchEdit(search, { ...edit, questions: [question] }, { acceptUnsupported: true })).toEqual({ status: "clarification", questions: [question], unsupported: [wish] });
  });
});

it("keeps Hebrew and English terms side by side, as they were typed", () => {
  const hebrew = "\u05ea\u05d9\u05d0\u05d1\u05d5\u05df";
  const state = apply(createSearch(), { op: "add_concept", concept: require_(term("appetite"), term(hebrew, "synonym"), term("GLP-1 \u05d5\u05d4\u05e9\u05de\u05e0\u05d4", "related")) });
  expect(texts(state)).toEqual([["appetite", hebrew, "GLP-1 \u05d5\u05d4\u05e9\u05de\u05e0\u05d4"]]);
});

describe("edits that are refused whole", () => {
  const base = apply(createSearch(), semaglutide, appetite, { op: "add_limit", limit: { kind: "years", from: 2020, to: null } });
  const [drug, outcome] = base.plan.concepts;
  const years = { kind: "years", from: 2010, to: null };

  it.each<[string, unknown[], string]>([
    ["an unknown concept", [{ op: "remove_concept", ref: "c999" }], "edit.operations[0].ref unknown_reference"],
    ["a term of another concept", [{ op: "remove_alternatives", ref: drug.ref, alternatives: [outcome.alternatives[0].ref] }], "edit.operations[0].alternatives unknown_reference"],
    ["a limit that is not there", [{ op: "replace_limit", limit: { kind: "notes", present: true } }], "edit.operations[0].limit unknown_reference"],
    ["removing a filter that is not there", [{ op: "remove_limit", kind: "tags" }], "edit.operations[0].kind unknown_reference"],
    ["a second limit of one kind", [{ op: "add_limit", limit: years }], "edit.operations[0].limit already_set"],
    ["a concept changed twice", [{ op: "remove_concept", ref: drug.ref }, { op: "add_alternatives", ref: drug.ref, alternatives: [term("Rybelsus")] }], "edit.operations[1] conflicting_edit"],
    ["a limit decided twice", [{ op: "replace_limit", limit: years }, { op: "remove_limit", kind: "years" }], "edit.operations[1] conflicting_edit"],
    ["a reset in the middle", [{ op: "remove_limit", kind: "years" }, { op: "reset" }], "edit.operations[1] conflicting_edit"],
    ["an old reference after a reset", [{ op: "reset" }, { op: "remove_concept", ref: drug.ref }], "edit.operations[1].ref unknown_reference"],
    ["the last term of a concept", [{ op: "remove_alternatives", ref: drug.ref, alternatives: drug.alternatives.map((alternative) => alternative.ref) }], `plan.concepts.${drug.ref} too_few`],
    ["requiring a concept and excluding all of it", [{ op: "add_concept", concept: { role: "exclude", alternatives: [term("Semaglutide"), term("ozempic"), term("WEGOVY")] } }], `plan.concepts.${drug.ref} conflicting_edit`],
    ["one good and one bad operation", [{ op: "remove_limit", kind: "years" }, { op: "remove_concept", ref: "c999" }], "edit.operations[1].ref unknown_reference"],
  ])("%s", (_, operations, expected) => {
    const before = JSON.stringify(base);
    expect(issue(applySearchEdit(base, editOf(base, operations)))).toBe(expected);
    expect(JSON.stringify(base)).toBe(before);
  });

  it("more concepts, terms or limits than one search may hold", () => {
    const add = (n: number, terms: number) => Array.from({ length: n }, (_, i) => ({ op: "add_concept", concept: require_(...Array.from({ length: terms }, (_, k) => term(`word${i} number${k}`))) }));
    const from = (operations: unknown[]) => applySearchEdit(createSearch(), editOf(createSearch(), operations));
    expect(from(add(L.maxConcepts, 1)).status).toBe("applied");
    expect(issue(from(add(L.maxConcepts + 1, 1)))).toBe("plan.concepts too_many");
    expect(from([...add(3, 12), ...add(1, 4)]).status).toBe("applied");
    expect(issue(from([...add(3, 12), ...add(1, 5)]))).toBe("plan.concepts too_many");
    // Different characters, in the terms and in the names together.
    const characters = (count: number) => { const all = Array.from({ length: count }, (_, i) => String.fromCodePoint(0x4e00 + i)); return [0, 80].map((at) => all.slice(at, at + 80).join("")).map((text) => ({ op: "add_concept", concept: require_(term(text)) })); };
    expect(from(characters(L.maxDifferentCharacters)).status).toBe("applied");
    expect(issue(from(characters(L.maxDifferentCharacters + 1)))).toBe("plan.concepts too_large");
    expect(issue(from([...characters(L.maxDifferentCharacters - 4), { op: "add_limit", limit: { kind: "authors", names: ["Cohen"] } }]))).toBe("plan.concepts too_large");
    expect(from([...characters(L.maxDifferentCharacters - 5), { op: "add_limit", limit: { kind: "authors", names: ["Cohen"] } }]).status).toBe("applied");
    // A letter counts once for both its cases, and once more in an acronym, where a digit does not.
    const cased = { op: "add_concept", concept: require_(term("bBcC"), term("B7", "literal", "acronym"), term("BB", "literal", "acronym")) };
    expect(from([...characters(L.maxDifferentCharacters - 4), cased]).status).toBe("applied");
    expect(issue(from([...characters(L.maxDifferentCharacters - 3), cased]))).toBe("plan.concepts too_large");
    // All characters, as the database counts them: rare ones are not two, and the one sign of this journal is six.
    const long = (count: number) => [Array.from({ length: 12 }, (_, i) => term(String.fromCodePoint(0x20000 + i).repeat(80))), [term("c".repeat(count - 960))]].map((terms) => ({ op: "add_concept", concept: require_(...terms) }));
    const journal = { op: "add_limit", limit: { kind: "journals", names: ["\u3316"] } };
    expect(from(long(L.maxCharactersTotal)).status).toBe("applied");
    expect(issue(from(long(L.maxCharactersTotal + 1)))).toBe("plan.concepts too_large");
    expect(from([...long(L.maxCharactersTotal - 6), journal]).status).toBe("applied");
    expect(issue(from([...long(L.maxCharactersTotal - 5), journal]))).toBe("plan.concepts too_large");
    // Six limits fit, whichever container they are in.
    let full = apply(base, { op: "add_limit", limit: { kind: "notes", present: true } }, { op: "add_limit", limit: { kind: "authors", names: ["Cohen"] } }, { op: "add_limit", limit: { kind: "journals", names: ["Appetite"] } });
    for (const kind of ["projects", "tags"]) {
      const next = setLocalLimit(full, full.revision, { kind, include: [PROJECT], match: "any", exclude: [] });
      if (next.status !== "applied") throw new Error(issue(next));
      full = next.state;
    }
    expect(issue(setLocalLimit(full, full.revision, { kind: "keywords", include: ["Obesity"], match: "any", exclude: [] }))).toBe("plan.limits too_many");
    expect(issue(applySearchEdit(full, editOf(full, [{ op: "add_limit", limit: { kind: "indexed_age", rule: "require_adult" } }])))).toBe("plan.limits too_many");
  });
});

describe("edits in general", () => {
  it("name only what existed at their revision, in whatever order they come", () => {
    const base = apply(createSearch(), { op: "add_concept", concept: require_(term("alpha")) });
    const add = { op: "add_concept", concept: require_(term("beta")) };
    // The new concept will be c3 and the new term a3. Guessing that is no reference.
    for (const operations of [[add, { op: "remove_concept", ref: "c3" }], [{ op: "remove_concept", ref: "c3" }, add]]) {
      expect(issue(applySearchEdit(base, editOf(base, operations)))).toMatch(/^edit\.operations\[[01]\]\.ref unknown_reference$/);
    }
    const more = { op: "add_alternatives", ref: "c1", alternatives: [term("beta")] };
    for (const operations of [[more, { op: "remove_alternatives", ref: "c1", alternatives: ["a3"] }], [{ op: "remove_alternatives", ref: "c1", alternatives: ["a3"] }, more]]) {
      expect(issue(applySearchEdit(base, editOf(base, operations)))).toMatch(/^edit\.operations\[[01]\]\.alternatives unknown_reference$/);
    }
  });

  it("keep both of two terms that find different papers", () => {
    const outcome = applySearchEdit(createSearch(), editOf(createSearch(), [{ op: "add_concept", concept: require_(term("diabetes mellitus type 2"), term("Diabetes Mellitus, Type 2", "synonym")) }]));
    expect(applied(outcome).plan.concepts[0].alternatives).toHaveLength(2);
  });

  it("drop a repeated term, say so, and drop nothing else", () => {
    const outcome = applySearchEdit(createSearch(), editOf(createSearch(), [{ op: "add_concept", concept: require_(term("GLP-1"), term("glp 1", "synonym"), term("GLP-1", "literal", "acronym")) }]));
    if (outcome.status !== "applied") throw new Error(issue(outcome));
    expect(texts(outcome.state)).toEqual([["GLP-1", "GLP-1"]]);
    expect(outcome.warnings).toEqual([{ code: "duplicate_term", path: "edit.operations[0].concept.alternatives[1]" }]);
  });

  it("may exclude some of the terms a concept accepts", () => {
    const state = apply(createSearch(), semaglutide, { op: "add_concept", concept: { role: "exclude", alternatives: [term("Wegovy")] } });
    expect(state.plan.concepts.map((concept) => concept.role)).toEqual(["require", "exclude"]);
  });

  it("do not depend on the order of their operations", () => {
    const base = apply(createSearch(), appetite);
    const [{ ref, alternatives }] = base.plan.concepts;
    const swap = [
      { op: "remove_alternatives", ref, alternatives: [alternatives[1].ref] },
      { op: "add_alternatives", ref, alternatives: [term("hunger", "literal")] },
      { op: "add_limit", limit: { kind: "notes", present: true } },
    ];
    const forward = apply(base, ...swap);
    expect(apply(base, ...[...swap].reverse())).toEqual(forward);
    expect(forward.plan.concepts[0].alternatives.map(({ text, relation }) => [text, relation])).toEqual([["appetite", "literal"], ["food intake", "related"], ["hunger", "literal"]]);
  });

  it("produce frozen states", () => {
    const state = apply(createSearch(), semaglutide);
    expect(() => (state.plan.concepts as unknown[]).push({})).toThrow(TypeError);
    expect(() => Object.assign(state.plan.concepts[0], { role: "exclude" })).toThrow(TypeError);
  });
});

describe("quantities and comparisons in an edit", () => {
  const exclude = (...alternatives: unknown[]) => ({ op: "add_concept", concept: { role: "exclude", alternatives } });
  const add = (...alternatives: unknown[]) => ({ op: "add_concept", concept: require_(...alternatives) });
  const start = (...operations: unknown[]) => applySearchEdit(createSearch(), editOf(createSearch(), operations));

  it.each([
    [["2.5 mg", "2\u20135 mg", "5 mg", "2:5 mg", "2/5 mg"]],
    [["500 kcal", "1,500 kcal", "1.500 kcal", "1 500 kcal", "1500 kcal"]],
    [["HbA1c > 7%", "HbA1c < 7%", "HbA1c \u2265 7%", "HbA1c \u2264 7%", "HbA1c 7%"]],
    [["\u22655 mg", "\u22645 mg", ">5 mg", "<5 mg"]],
    [["1:2 ratio", "1/2 ratio", "1.2 ratio"]],
    [["HER2+", "HER2-", "HER2"]],
  ])("keeps every one of %j as an alternative of its own", (all) => {
    const outcome = start(add(...all.map((text) => term(text))));
    expect(outcome.status === "applied" && outcome.warnings).toEqual([]);
    expect(texts(applied(outcome))).toEqual([all]);
  });

  it.each([
    [["2-5 mg", "2 \u2013 5 mg", "2\u22125 mg", "2\u20115mg"]],
    [["\u22655 mg", ">= 5 mg", "> or = 5 mg", "\u2a7e 5-mg"]],
    [["HbA1c > 7%", "hba1c>7 %"]],
    [["GLP-1", "GLP\u20131", "glp1"]],
    [["HER2-", "HER2\u2212", "HER2(-)"]],
  ])("drops all but the first of %j, and says so", (all) => {
    const outcome = start(add(...all.map((text) => term(text))));
    expect(texts(applied(outcome))).toEqual([[all[0]]]);
    expect(outcome.status === "applied" && outcome.warnings).toEqual(all.slice(1).map((_, i) => ({ code: "duplicate_term", path: `edit.operations[0].concept.alternatives[${i + 1}]` })));
  });

  it.each([
    ["HbA1c > 7%", ["HbA1c < 7%", "HbA1c \u2265 7%", "HbA1c 7%"]],
    ["\u22655 mg", ["\u22645 mg", "5 mg"]],
    ["2.5 mg", ["2\u20135 mg", "5 mg"]],
    ["1,500 kcal", ["500 kcal", "1500 kcal"]],
    ["HER2+ breast cancer", ["HER2- breast cancer", "HER2 breast cancer"]],
    ["CD4+CD25+ T cells", ["CD4+CD25- T cells"]],
  ])("requires %s and excludes %j in one search", (wanted, others) => {
    const state = applied(start(add(term(wanted)), exclude(...others.map((text) => term(text)))));
    expect(state.plan.concepts.map((concept) => concept.role)).toEqual(["require", "exclude"]);
    expect(texts(state)).toEqual([[wanted], others]);
  });

  it.each([
    ["HbA1c > 7%", "HbA1c >7 %"],
    ["2\u20135 mg", "2 - 5 mg"],
    ["\u22655 mg", ">= 5 mg"],
    ["HER2-", "HER2 (\u2212)"],
  ])("still refuses to require %s and exclude %s, which is the same term", (wanted, same) => {
    expect(issue(start(add(term(wanted)), exclude(term(same))))).toBe("plan.concepts.c1 conflicting_edit");
  });

  describe.each(["words", "acronym"])("with a sign behind a name, as %s", (match) => {
    const named = (text: string) => term(text, "literal", match);
    it.each([
      ["ER+", "ER-", "ER"],
      ["ER+", "ER\u2212", "ER"],
      ["HIV+", "HIV-", "HIV"],
      ["HIV+", "HIV\u2212", "HIV"],
      ["5-HT+", "5-HT-", "5-HT"],
      ["5-HT+", "5-HT\u2212", "5-HT"],
      ["ER(+)", "ER(-)", "ER"],
      ["ER+ breast cancer", "ER- breast cancer", "ER breast cancer"],
      ["ER(+) breast cancer", "ER(\u2212) breast cancer", "ER breast cancer"],
    ])("keeps %s, %s and %s apart: as alternatives, required and excluded, and in a follow-up", (plus, minus, bare) => {
      const all = [plus, minus, bare];
      const together = start(add(...all.map(named)));
      expect(together.status === "applied" && together.warnings).toEqual([]);
      expect(texts(applied(together))).toEqual([all]);
      for (const [wanted, other] of [[plus, minus], [minus, plus], [bare, plus], [bare, minus]]) {
        const state = applied(start(add(named(wanted)), exclude(named(other))));
        expect(state.plan.concepts.map(({ role, alternatives }) => [role, alternatives.map(({ text }) => text)])).toEqual([["require", [wanted]], ["exclude", [other]]]);
        // The same in two steps. The first state stays as it was.
        const first = apply(createSearch(), add(named(wanted)));
        const wider = applySearchEdit(first, editOf(first, [{ op: "add_alternatives", ref: first.plan.concepts[0].ref, alternatives: [named(other)] }]));
        expect(wider.status === "applied" && [wider.warnings, texts(wider.state)]).toEqual([[], [[wanted, other]]]);
        expect(texts(apply(first, exclude(named(other))))).toEqual([[wanted], [other]]);
        expect(texts(first)).toEqual([[wanted]]);
      }
    });

    it.each([
      ["ER-", "ER\u2212", "ER (-)"],
      ["ER+", "ER\u207a", "ER(+)"],
      ["HIV- cohort", "HIV\u2212 cohort", "HIV(-) cohort"],
    ])("still takes %s, %s and %s for one term: it drops the repeats, and does not require and exclude it", (first, ...same) => {
      const outcome = start(add(...[first, ...same].map(named)));
      expect(texts(applied(outcome))).toEqual([[first]]);
      expect(outcome.status === "applied" && outcome.warnings).toEqual(same.map((_, i) => ({ code: "duplicate_term", path: `edit.operations[0].concept.alternatives[${i + 1}]` })));
      for (const text of same) expect(issue(start(add(named(first)), exclude(named(text))))).toBe("plan.concepts.c1 conflicting_edit");
    });

    it("refuses the whole edit where a minus could be a dash, names the term by its place and keeps the state", () => {
      const base = apply(createSearch(), add(named("ER+")));
      for (const text of ["ER -", "HIV \u2212", "5-HT -", "ER ( - ) tumours", "ER- 5-year survival"]) {
        const outcome = applySearchEdit(base, editOf(base, [add(named("PR+")), exclude(named("HER2+"), named(text))]));
        expect(issue(outcome)).toBe("edit.operations[1].concept.alternatives[1].text unsearchable_term");
        expect(outcome).not.toHaveProperty("state");
      }
      expect(texts(base)).toEqual([["ER+"]]);
    });
  });

  it("can be refined step by step, and no step changes an earlier state", () => {
    const first = apply(createSearch(), add(term("semaglutide")), add(term("2.5 mg")));
    const before = JSON.stringify(first);
    const [, dose] = first.plan.concepts;
    const wider = apply(first, { op: "add_alternatives", ref: dose.ref, alternatives: [term("2\u20135 mg"), term("5 mg")] });
    expect(texts(wider)[1]).toEqual(["2.5 mg", "2\u20135 mg", "5 mg"]);
    const again = applySearchEdit(wider, editOf(wider, [{ op: "add_alternatives", ref: dose.ref, alternatives: [term("2 - 5 mg")] }]));
    expect(again.status === "applied" && again.warnings).toEqual([{ code: "duplicate_term", path: "edit.operations[0].alternatives[0]" }]);
    const narrower = apply(wider, { op: "remove_alternatives", ref: dose.ref, alternatives: [wider.plan.concepts[1].alternatives[0].ref] });
    expect(texts(narrower)[1]).toEqual(["2\u20135 mg", "5 mg"]);
    expect(texts(restoreSearch(narrower, first))).toEqual([["semaglutide"], ["2.5 mg"]]);
    expect(JSON.stringify(first)).toBe(before);
    expect(() => Object.assign(first.plan.concepts[1].alternatives[0], { text: "5 mg" })).toThrow(TypeError);
    expect(() => (wider.plan.concepts[1].alternatives as unknown[]).pop()).toThrow(TypeError);
  });

  it("are refused by place, never left out, where they could only be misread", () => {
    const base = apply(createSearch(), add(term("semaglutide")));
    for (const text of ["\u00bd dose", "1\u00bd tablets", "p < 5e-8", "- 5 kg", "HER2 -", "5\u202610 mg"]) {
      const outcome = applySearchEdit(base, editOf(base, [add(term("weight loss"), term(text))]));
      expect(issue(outcome)).toBe("edit.operations[0].concept.alternatives[1].text unsearchable_term");
      expect(JSON.stringify(outcome)).not.toContain(text);
    }
    expect(texts(base)).toEqual([["semaglutide"]]);
  });

  it("search for words in a record. A condition on the participants is named as not applied", () => {
    const wish = { kind: "participant_condition", words: "only in people whose HbA1c was above 7%" };
    const edit = editOf(createSearch(), [add(term("HbA1c > 7%"))], { unsupported: [wish] });
    // The literal term does not answer the wish, so nothing runs until the user has seen that.
    expect(applySearchEdit(createSearch(), edit)).toEqual({ status: "unsupported", unsupported: [wish] });
    const agreed = applied(applySearchEdit(createSearch(), edit, { acceptUnsupported: true }));
    expect(agreed.plan.not_applied).toEqual([{ ref: "n3", ...wish }]);
    const next = toSearchRequest(agreed);
    if (next.status !== "ready") throw new Error(next.status);
    expect(next.request.concepts).toEqual([{ ref: "c1", role: "require", alternatives: [{ ref: "a2", text: "HbA1c > 7%", match: "words", relation: "literal" }] }]);
    expect(next.request.limits).toEqual({});
  });
});

describe("values from the user's library", () => {
  const CANARY = "canary-4711";
  const withLocal = () => {
    let state = apply(createSearch(), semaglutide);
    for (const limit of [
      { kind: "projects", include: [PROJECT], match: "all", exclude: [] },
      { kind: "keywords", include: [`${CANARY} keyword`], match: "any", exclude: [`${CANARY} other`] },
      { kind: "assigned_study_types", group: `${CANARY} group`, values: [`${CANARY} type`] },
      { kind: "selection", paper_ids: [PAPER], complete: true },
    ]) {
      const next = setLocalLimit(state, state.revision, limit);
      if (next.status !== "applied") throw new Error(issue(next));
      state = next.state;
    }
    return state;
  };
  const leaks = (state: SearchState) => [CANARY, PROJECT, PAPER].filter((secret) => JSON.stringify(modelContext(state)).includes(secret));

  it("never reach the model's context, through any change of the search", () => {
    const state = withLocal();
    expect(JSON.stringify(state)).toContain(CANARY);
    const later = apply(state, appetite, { op: "remove_limit", kind: "projects" });
    for (const candidate of [state, later, restoreSearch(later, state)]) expect(leaks(candidate)).toEqual([]);
    expect(modelContext(state).local_limits).toEqual(["projects", "keywords", "assigned_study_types", "selection"]);
    expect(modelContext(later).local_limits).toEqual(["keywords", "assigned_study_types", "selection"]);
  });

  it("go only by kind or with a reset, and the outcome says which", () => {
    const state = withLocal();
    const removed = (...operations: unknown[]) => {
      const outcome = applySearchEdit(state, editOf(state, operations));
      return outcome.status === "applied" ? outcome.warnings.map(({ code, path }) => `${code} ${path}`) : issue(outcome);
    };
    expect(removed({ op: "remove_limit", kind: "selection" })).toEqual(["local_limit_removed local.selection"]);
    expect(removed({ op: "reset" })).toEqual(["projects", "keywords", "assigned_study_types", "selection"].map((kind) => `local_limit_removed local.${kind}`));
    expect(removed(appetite)).toEqual([]);
  });

  it("do reach the request the database executes", () => {
    const outcome = toSearchRequest(withLocal());
    if (outcome.status !== "ready") throw new Error(outcome.status);
    expect(outcome.request.scope).toEqual({ kind: "selection", paper_ids: [PAPER] });
    expect(outcome.request.limits).toEqual({
      projects: { include: [PROJECT], match: "all", exclude: [] },
      keywords: { include: [`${CANARY} keyword`], match: "any", exclude: [`${CANARY} other`] },
      assigned_study_types: { values: [`${CANARY} type`] },
    });
  });

  it("are set against the current revision only, and cleared by kind", () => {
    const state = withLocal();
    expect(issue(setLocalLimit(state, 1, { kind: "tags", include: [PROJECT], match: "any", exclude: [] }))).toBe("base_revision stale_revision");
    expect(issue(clearLocalLimit(state, state.revision, "tags"))).toBe("kind unknown_reference");
    const cleared = clearLocalLimit(state, state.revision, "selection");
    expect(cleared.status === "applied" && cleared.state.local.map((limit) => limit.kind)).toEqual(["projects", "keywords", "assigned_study_types"]);
  });
});

describe("the scope", () => {
  it("is never the whole library by accident", () => {
    expect(toSearchRequest(createSearch())).toEqual({ status: "empty" });
    const emptied = apply(apply(createSearch(), appetite), { op: "remove_concept", ref: "c1" });
    expect(toSearchRequest(emptied)).toEqual({ status: "empty" });
  });

  it("stays explicit when a selection is empty, and refuses one that is only a part", () => {
    const start = createSearch();
    const none = setLocalLimit(start, 0, { kind: "selection", paper_ids: [], complete: true });
    if (none.status !== "applied") throw new Error(issue(none));
    const outcome = toSearchRequest(none.state);
    expect(outcome.status === "ready" && outcome.request.scope).toEqual({ kind: "selection", paper_ids: [] });
    expect(issue(setLocalLimit(start, 0, { kind: "selection", paper_ids: [PAPER], complete: false }))).toBe("limit.complete incomplete_selection");
    // A later selection takes the place of the earlier one.
    const later = setLocalLimit(none.state, none.state.revision, { kind: "selection", paper_ids: [PAPER], complete: true });
    expect(later.status === "applied" && later.state.local).toEqual([{ kind: "selection", paper_ids: [PAPER], complete: true }]);
  });

  it("keeps paging and the size of a request within bounds", () => {
    const state = apply(createSearch(), appetite);
    expect(issue(toSearchRequest(state, { limit: 0 }))).toBe("page.limit invalid_value");
    expect(issue(toSearchRequest(state, { limit: L.maxPageSize + 1 }))).toBe("page.limit invalid_value");
    expect(issue(toSearchRequest(state, { offset: L.maxPageOffset + 1 }))).toBe("page.offset invalid_value");
    expect(issue(toSearchRequest(state, { orderedIds: L.maxOrderedIds + 1 }))).toBe("include.ordered_ids invalid_value");
    const long = Array.from({ length: L.maxListValues }, (_, i) => `${i} ${"\u05d0".repeat(L.maxListValueLength - 4)}`);
    const huge = setLocalLimit(state, state.revision, { kind: "keywords", include: long, match: "any", exclude: [] });
    if (huge.status !== "applied") throw new Error(issue(huge));
    expect(toSearchRequest(huge.state).status).toBe("ready");
    const larger = setLocalLimit(huge.state, huge.state.revision, { kind: "assigned_study_types", group: "all types", values: long });
    if (larger.status !== "applied") throw new Error(issue(larger));
    expect(issue(toSearchRequest(larger.state))).toBe("request too_large");
  });
});
