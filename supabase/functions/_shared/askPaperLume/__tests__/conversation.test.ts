import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import {
  AGE_RULES,
  LOCAL_LIMIT_KINDS,
  OPEN_LIMIT_KINDS,
  type ConceptRole,
  type LocalLimit,
  type LocalLimitKind,
  type OpenLimit,
  type OpenLimitKind,
  type SearchEdit,
  type SearchOperation,
} from "../../librarySearch/contract.ts";
import { readSearchAnswer, type FoundPapers } from "../../librarySearch/answer.ts";
import { createSearch, type SearchState } from "../../librarySearch/state.ts";
import type { AskStep, ChangedPart, SearchChange } from "../contract.ts";
import { applyStep, describeChange, notesFor, replaySteps } from "../conversation.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const words = (...texts: string[]) => texts.map((text) => ({ text, match: "words", relation: "literal" }) as const);
const add = (role: ConceptRole, ...texts: string[]): SearchOperation => ({ op: "add_concept", concept: { role, alternatives: words(...texts) } });

/** A step, or an edit that is given the revision it is written against. */
type Change = AskStep | ((revision: number) => AskStep);
const edit = (operations: readonly SearchOperation[], more: Partial<SearchEdit> = {}, agreed = false) => (revision: number): AskStep => ({
  kind: "edit",
  edit: { version: 1, base_revision: revision, operations, unsupported: [], questions: [], ...more },
  without_unsupported: agreed,
});
const set = (limit: LocalLimit): AskStep => ({ kind: "set_filter", limit });
const clear = (filter: LocalLimitKind): AskStep => ({ kind: "clear_filter", filter });
const restore = (revision: number): AskStep => ({ kind: "restore", revision });
const conversation = (...changes: readonly Change[]): AskStep[] => changes.map((change, revision) => (typeof change === "function" ? change(revision) : change));
/** The search at every revision. */
function statesOf(...changes: readonly Change[]): readonly SearchState[] {
  const replay = replaySteps(conversation(...changes));
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  return replay.states;
}

const TAGS: LocalLimit = { kind: "tags", include: [id(1)], match: "any", exclude: [] };
const SINCE_2020: SearchOperation = { op: "add_limit", limit: { kind: "years", from: 2020, to: null } };
const DIABETES = { kind: "participant_condition", words: "only in people with diabetes" } as const;
/** Two topics and, set aside, what cannot be applied. */
const TOPICS = edit([add("require", "semaglutide", "Ozempic"), add("exclude", "mice")], { unsupported: [DIABETES] }, true);
const contents = ({ plan, local }: SearchState) => [
  plan.concepts.map(({ ref, role, alternatives }) => `${role} ${ref}: ${alternatives.map((term) => `${term.ref} ${term.text}`).join(", ")}`),
  [...plan.limits, ...local].map(({ kind }) => kind),
  plan.not_applied.map(({ ref, words: said }) => `${ref} ${said}`),
];
const isFrozen = (value: unknown): boolean => typeof value !== "object" || value === null || (Object.isFrozen(value) && Object.values(value).every(isFrozen));

describe("a conversation worked out from its steps", () => {
  const steps = conversation(TOPICS, set(TAGS), edit([SINCE_2020]), clear("tags"), restore(2), edit([{ op: "remove_concept", ref: "c1" }]));
  const topics = ["require c1: a2 semaglutide, a3 Ozempic", "exclude c4: a5 mice"];
  const aside = ["n6 only in people with diabetes"];

  it("has at revision n the search after n steps, whatever the kind of the step", () => {
    const replay = replaySteps(steps);
    if (!replay.ok) throw new Error(JSON.stringify(replay));
    expect(replay.states.map(contents)).toEqual([
      [[], [], []],
      [topics, [], aside],
      [topics, ["tags"], aside],
      [topics, ["years", "tags"], aside],
      [topics, ["years"], aside],
      [topics, ["tags"], aside],
      [[topics[1]], ["tags"], aside],
    ]);
    expect(replay.states.map(({ revision }) => revision)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(replay.current).toBe(replay.states[6]);
    replay.states.forEach((state, n) => expect(replaySteps(steps.slice(0, n))).toMatchObject({ ok: true, current: state }));
    expect(replaySteps([])).toEqual({ ok: true, states: [createSearch()], current: createSearch() });
  });

  it("is the same for the same steps, also after they were sent", () => {
    expect(replaySteps(JSON.parse(JSON.stringify(steps)) as AskStep[])).toEqual(replaySteps(steps));
  });

  it("goes back to the empty search and to the last but one, and never uses a reference twice", () => {
    const [empty, first, second] = statesOf(TOPICS, edit([{ op: "remove_concept", ref: "c4" }]));
    expect(applyStep([empty, first, second], restore(1))).toEqual({ ...first, revision: 3, next_ref: second.next_ref });
    expect(applyStep([empty, first, second], restore(0))).toEqual({ ...empty, revision: 3, next_ref: 7 });
    expect(contents(statesOf(TOPICS, restore(0), edit([add("require", "leptin")]))[3])).toEqual([["require c7: a8 leptin"], [], []]);
  });

  const seven = edit(["one1", "two2", "three3", "four4", "five5", "six6", "seven7"].map((text) => add("require", text)));
  it.each<[string, Change, path: string, code: string]>([
    ["an edit whose question was never answered", edit([SINCE_2020], { questions: [{ kind: "projects", words: "my thesis" }] }), "edit.questions", "invalid_value"],
    ["the same, although the rest was agreed to", edit([SINCE_2020], { questions: [{ kind: "projects", words: "my thesis" }], unsupported: [DIABETES] }, true), "edit.questions", "invalid_value"],
    ["a part that cannot be applied and was not set aside", edit([SINCE_2020], { unsupported: [DIABETES] }), "without_unsupported", "invalid_value"],
    ["an edit of an earlier search", edit([SINCE_2020], { base_revision: 0 }), "edit.base_revision", "stale_revision"],
    ["an edit of a later search", edit([SINCE_2020], { base_revision: 2 }), "edit.base_revision", "stale_revision"],
    ["a seventh topic", seven, "plan.concepts", "too_many"],
    ["an edit that says nothing", edit([]), "edit.operations", "too_few"],
    ["an edit of something that is not there", edit([{ op: "remove_concept", ref: "c9" }]), "edit.operations[0].ref", "unknown_reference"],
    ["a filter that is no filter", set({ ...TAGS, include: [] }), "limit.include", "too_few"],
    ["a part of a selection", set({ kind: "selection", paper_ids: [id(1)], complete: false }), "limit.complete", "incomplete_selection"],
    ["taking out a filter that is not on", clear("tags"), "kind", "unknown_reference"],
    ["going back to where the search is", restore(1), "revision", "unknown_reference"],
    ["going back to a later search", restore(2), "revision", "unknown_reference"],
    ["going back to a search before the first", restore(-1), "revision", "unknown_reference"],
    ["going back to half a search", restore(0.5), "revision", "unknown_reference"],
  ])("ends at %s, and names the step", (_, change, path, code) => {
    expect(replaySteps(conversation(TOPICS, change, seven))).toEqual({ ok: false, step: 1, issues: [{ path, code }] });
  });

  it("takes no finished search from a browser: an extra field anywhere in an edit or a filter is refused", () => {
    const forged = { ...createSearch(), revision: 1 };
    const sent = conversation(edit([add("require", "leptin"), SINCE_2020], { unsupported: [DIABETES] }, true), set(TAGS));
    const objects = (value: unknown): Record<string, unknown>[] =>
      typeof value === "object" && value !== null ? [...(Array.isArray(value) ? [] : [value as Record<string, unknown>]), ...Object.values(value).flatMap(objects)] : [];
    const inside = (steps: AskStep[]) => steps.flatMap((step) => objects("edit" in step ? step.edit : "limit" in step ? step.limit : null));
    // The edit, two operations, a concept, a term, a limit, a part that is not applied, and the filter.
    expect(inside(sent)).toHaveLength(8);
    inside(sent).forEach((_, index) => {
      const copy = structuredClone(sent);
      inside(copy)[index].state = forged;
      expect(replaySteps(copy)).toMatchObject({ ok: false, step: index === 7 ? 1 : 0, issues: [{ code: "unknown_field" }] });
    });
  });
});

// ── What a change did ──────────────────────────────────────────────────────

/** Two limits of each kind. */
const OPEN: { readonly [K in OpenLimitKind]: readonly [OpenLimit, OpenLimit] } = {
  years: [{ kind: "years", from: 2015, to: null }, { kind: "years", from: 2015, to: 2020 }],
  study_design: [{ kind: "study_design", designs: ["meta_analysis"], include_unconfirmed: false }, { kind: "study_design", designs: ["meta_analysis"], include_unconfirmed: true }],
  indexed_age: [{ kind: "indexed_age", rule: "require_adult" }, { kind: "indexed_age", rule: "exclude_child_only" }],
  notes: [{ kind: "notes", present: true }, { kind: "notes", present: false }],
  authors: [{ kind: "authors", names: ["Smith J"] }, { kind: "authors", names: ["Smith J", "Jones K"] }],
  journals: [{ kind: "journals", names: ["Appetite"] }, { kind: "journals", names: ["Obesity"] }],
};
const LOCAL: { readonly [K in LocalLimitKind]: readonly [LocalLimit, LocalLimit] } = {
  projects: [{ kind: "projects", include: [id(1), id(2)], match: "any", exclude: [] }, { kind: "projects", include: [id(1), id(2)], match: "all", exclude: [] }],
  tags: [TAGS, { ...TAGS, exclude: [id(2)] }],
  keywords: [{ kind: "keywords", include: ["Ghrelin"], match: "any", exclude: [] }, { kind: "keywords", include: [], match: "any", exclude: ["Ghrelin"] }],
  assigned_study_types: [{ kind: "assigned_study_types", group: "Trials", values: ["RCT"] }, { kind: "assigned_study_types", group: "Trials", values: ["RCT", "Trial"] }],
  selection: [{ kind: "selection", paper_ids: [id(1)], complete: true }, { kind: "selection", paper_ids: [], complete: true }],
};

describe("what a change did to the search", () => {
  const nothing: SearchChange = { added: [], removed: [], altered: [] };
  /** The change between the last search and the one `back` steps before it. */
  const changeOf = (changes: readonly Change[], back = 1) => {
    const states = statesOf(...changes);
    return describeChange(states[states.length - 1 - back], states[states.length - 1]);
  };
  const terms = (...entries: [ref: string, text: string][]) => entries.map(([ref, text]) => ({ ref, ...words(text)[0] }));
  const semaglutide: ChangedPart = { kind: "concept", ref: "c1", role: "require", terms: terms(["a2", "semaglutide"], ["a3", "Ozempic"]) };
  const mice: ChangedPart = { kind: "concept", ref: "c4", role: "exclude", terms: terms(["a5", "mice"]) };
  const diabetes: ChangedPart = { kind: "not_applied", ref: "n6" };

  it.each<[string, Change[], Partial<SearchChange>]>([
    ["new topics, and a wish that was set aside", [], { added: [semaglutide, mice, diabetes] }],
    ["a topic taken out", [edit([{ op: "remove_concept", ref: "c4" }])], { removed: [mice] }],
    ["another word for a topic", [edit([{ op: "add_alternatives", ref: "c1", alternatives: words("Wegovy") }])], { added: [{ ...semaglutide, terms: terms(["a7", "Wegovy"]) }] }],
    ["a word less for a topic", [edit([{ op: "remove_alternatives", ref: "c1", alternatives: ["a3"] }])], { removed: [{ ...semaglutide, terms: terms(["a3", "Ozempic"]) }] }],
    [
      "a topic that is now left out, in other words",
      [edit([{ op: "replace_concept", ref: "c1", concept: { role: "exclude", alternatives: words("leptin") } }])],
      { removed: [semaglutide], added: [{ kind: "concept", ref: "c1", role: "exclude", terms: terms(["a7", "leptin"]) }], altered: [{ kind: "concept", ref: "c1", role: "exclude", terms: terms(["a7", "leptin"]) }] },
    ],
    [
      "a topic that is now left out, in the same words",
      [edit([{ op: "replace_concept", ref: "c1", concept: { role: "exclude", alternatives: words("semaglutide", "Ozempic") } }])],
      { altered: [{ kind: "concept", ref: "c1", role: "exclude", terms: terms(["a7", "semaglutide"], ["a8", "Ozempic"]) }] },
    ],
    [
      "only the new word, when a topic is replaced by itself and that word",
      [edit([{ op: "replace_concept", ref: "c1", concept: { role: "require", alternatives: words("semaglutide", "Ozempic", "Wegovy") } }])],
      { added: [{ ...semaglutide, terms: terms(["a9", "Wegovy"]) }] },
    ],
    ["a word that is now compared with its capital letters", [edit([{ op: "replace_concept", ref: "c4", concept: { role: "exclude", alternatives: [{ text: "MICE", match: "acronym", relation: "literal" }] } }])], {
      removed: [mice],
      added: [{ ...mice, terms: [{ ref: "a7", text: "MICE", match: "acronym", relation: "literal" }] }],
    }],
    ["a wish that is taken back", [edit([{ op: "dismiss_not_applied", ref: "n6" }])], { removed: [diabetes] }],
    ["a new search, which also takes out the filters", [set(TAGS), edit([SINCE_2020]), edit([{ op: "reset" }, add("require", "sleep")])], { removed: [semaglutide, mice, { kind: "years" }, { kind: "tags" }, diabetes], added: [{ kind: "concept", ref: "c7", role: "require", terms: terms(["a8", "sleep"]) }] }],
    ["going back", [restore(0)], { removed: [semaglutide, mice, diabetes] }],
  ])("names %s", (_, changes, change) => {
    expect(changeOf([TOPICS, ...changes])).toEqual({ ...nothing, ...change });
  });

  it.each([...OPEN_LIMIT_KINDS, ...LOCAL_LIMIT_KINDS])("names a limit that comes, changes or goes: %s", (kind) => {
    const [first, second]: readonly Change[][] =
      kind in OPEN ? OPEN[kind as OpenLimitKind].map((limit) => [edit([{ op: "add_limit", limit }]), edit([{ op: "replace_limit", limit }])]) : LOCAL[kind as LocalLimitKind].map((limit) => [set(limit), set(limit)]);
    expect(changeOf([TOPICS, first[0]])).toEqual({ ...nothing, added: [{ kind }] });
    expect(changeOf([TOPICS, first[0], second[1]])).toEqual({ ...nothing, altered: [{ kind }] });
    expect(changeOf([TOPICS, first[0], first[1]])).toEqual(nothing);
    expect(changeOf([TOPICS, first[0], edit([{ op: "remove_limit", kind }])])).toEqual({ ...nothing, removed: [{ kind }] });
  });

  it("cannot be altered afterwards", () => {
    expect(isFrozen(changeOf([TOPICS]))).toBe(true);
  });

  /** Numbers from 0 up to `n`, the same ones in every run (mulberry32). */
  function randomNumbers(seed: number) {
    let state = seed;
    return (n: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) % n;
    };
  }

  it("leaves nothing unnamed, between any two searches of 300 random conversations", () => {
    const below = randomNumbers(20261231);
    const pick = <T>(from: readonly T[]): T => from[below(from.length)];
    const texts = ["semaglutide", "Ozempic", "leptin", "ghrelin", "appetite", "hunger", "sleep", "GLP-1"];
    const some = () => words(...new Set([pick(texts), pick(texts)]));
    const role = () => pick(["require", "require", "exclude"] as const);
    const operation = ({ plan, local }: SearchState): SearchOperation => {
      const ref = pick(plan.concepts)?.ref ?? "c1";
      const kinds = [...plan.limits, ...local].map(({ kind }) => kind);
      const limit = pick(OPEN[pick(OPEN_LIMIT_KINDS)]);
      return pick<() => SearchOperation>([
        () => ({ op: "add_concept", concept: { role: role(), alternatives: some() } }),
        () => ({ op: "replace_concept", ref, concept: { role: role(), alternatives: some() } }),
        () => ({ op: "remove_concept", ref }),
        () => ({ op: "add_alternatives", ref, alternatives: some() }),
        () => ({ op: "remove_alternatives", ref, alternatives: [pick(plan.concepts.find((concept) => concept.ref === ref)?.alternatives ?? [])?.ref ?? "a1"] }),
        () => ({ op: kinds.includes(limit.kind) ? "replace_limit" : "add_limit", limit }),
        () => ({ op: "remove_limit", kind: pick(kinds) ?? "years" }),
        () => ({ op: "dismiss_not_applied", ref: pick(plan.not_applied)?.ref ?? "n1" }),
      ])();
    };
    const step = (state: SearchState): AskStep => {
      const chance = below(12);
      if (chance === 0) return restore(below(state.revision + 1));
      if (chance === 1) return clear(pick(state.local)?.kind ?? "tags");
      if (chance < 4) return set(pick(LOCAL[pick(LOCAL_LIMIT_KINDS)]));
      const operations: SearchOperation[] = [...(below(10) === 0 ? [{ op: "reset" } as const] : []), operation(state), ...(below(2) ? [operation(state)] : [])];
      return edit(operations, { unsupported: below(4) ? [] : [DIABETES] }, true)(state.revision);
    };

    /** Everything a search holds, each part under a name of its own. A term is what it finds. */
    const nameOf = (ref: string | undefined, { text, match }: { text: string; match: string }) => `${ref} ${match} ${text}`;
    const partsOf = ({ plan, local }: SearchState) =>
      new Map<string, unknown>([
        ...plan.concepts.flatMap(({ ref, role: use, alternatives }): [string, unknown][] => [[`concept ${ref}`, use], ...alternatives.map((term): [string, unknown] => [nameOf(ref, term), null])]),
        ...[...plan.limits, ...local].map((limit): [string, unknown] => [limit.kind, limit]),
        ...plan.not_applied.map(({ ref }): [string, unknown] => [`not_applied ${ref}`, null]),
      ]);
    const named = (parts: readonly ChangedPart[]) => parts.flatMap(({ kind, ref, terms: found }) => (kind === "concept" ? (found ?? []).map((term) => nameOf(ref, term)) : ref ? [`${kind} ${ref}`] : [kind])).sort();
    const missing = (from: Map<string, unknown>, other: Map<string, unknown>) => [...from.keys()].filter((name) => !other.has(name) && !name.startsWith("concept ")).sort();

    const seen = { added: 0, removed: 0, altered: 0 };
    for (let conversations = 0; conversations < 300; conversations += 1) {
      const states = [createSearch()];
      for (let tries = 0; tries < 20; tries += 1) {
        const next = applyStep(states, step(states[states.length - 1]));
        if (!Array.isArray(next)) states.push(next as SearchState);
      }
      for (const before of states) {
        for (const after of states.slice(before.revision + 1)) {
          const [old, now] = [partsOf(before), partsOf(after)];
          const change = describeChange(before, after);
          expect(named(change.removed)).toEqual(missing(old, now));
          expect(named(change.added)).toEqual(missing(now, old));
          const other = [...old].filter(([name, value]) => now.has(name) && !isDeepStrictEqual(value, now.get(name))).map(([name]) => name);
          expect(change.altered.map(({ kind, ref }) => (ref ? `${kind} ${ref}` : kind)).sort()).toEqual(other.sort());
          for (const list of ["added", "removed", "altered"] as const) seen[list] += change[list].length;
        }
      }
    }
    expect(Math.min(seen.added, seen.removed, seen.altered)).toBeGreaterThan(500);
  });
});

// ── What stands beside an answer ───────────────────────────────────────────

describe("the notes beside an answer", () => {
  const suite = readFileSync("supabase/tests/database/041_structured_library_search.test.sql", "utf8");
  /** What the database really answered (suite 041), with single numbers changed. A path is written `study_design.unconfirmed`. */
  function answer(name: "found" | "none" | "signs", changes: Readonly<Record<string, number>> = {}): FoundPapers {
    const found = readSearchAnswer(JSON.parse(suite.split(`$answer_${name}$`)[1]));
    if (found?.status !== "ok") throw new Error(`suite 041 has no answer ${name}`);
    const copy = structuredClone(found);
    for (const [path, value] of Object.entries(changes)) {
      const [last, ...outer] = path.split(".").reverse();
      outer.reverse().reduce<Record<string, unknown>>((part, key) => part[key] as Record<string, unknown>, copy as unknown as Record<string, unknown>)[last] = value;
    }
    return copy;
  }
  const searchWith = (...operations: SearchOperation[]) => statesOf(edit([add("require", "ghrelin"), ...operations]))[1];
  const limited = (limit: OpenLimit) => searchWith({ op: "add_limit", limit });

  it("are those of the search that was asked", () => {
    const design = { op: "add_limit", limit: { kind: "study_design", designs: ["randomized_controlled_trial"], include_unconfirmed: true } } as const;
    const age = { op: "add_limit", limit: { kind: "indexed_age", rule: "exclude_child_only" } } as const;
    expect(notesFor(searchWith(add("exclude", "mice"), design, age), answer("found"))).toEqual([
      { code: "design_not_confirmed", papers: 2 },
      { code: "age_not_recorded", papers: 1 },
      { code: "exclusion_reads_words", papers: null },
    ]);
    expect(notesFor(searchWith(add("require", "ER+", "HIV-"), add("exclude", "ER- breast cancer")), answer("signs"))).toEqual([{ code: "exclusion_reads_words", papers: null }]);
    expect(notesFor(searchWith(), answer("none"))).toEqual([]);
    // The numbers are in the answer, but this search has neither limit.
    expect(notesFor(searchWith(), answer("found"))).toEqual([]);
    // The search has the limit, but the numbers are not in the answer.
    for (const { limit } of [design, age, SINCE_2020]) expect([limit.kind, notesFor(limited(limit), answer("none"))]).toEqual([limit.kind, []]);
    expect(isFrozen(notesFor(searchWith(add("exclude", "mice")), answer("none")))).toBe(true);
  });

  it.each(AGE_RULES)("say how many papers have no age heading, and whether they were found: %s", (rule) => {
    const code = rule.startsWith("exclude_") ? "age_not_recorded" : "age_not_recorded_left_out";
    const notes = (no_age_heading: number, no_headings: number) => notesFor(limited({ kind: "indexed_age", rule }), answer("found", { "indexed_age.no_age_heading": no_age_heading, "indexed_age.no_headings": no_headings }));
    expect(notes(3, 4)).toEqual([{ code, papers: 7 }]);
    expect(notes(3, 0)).toEqual([{ code, papers: 3 }]);
    expect(notes(0, 4)).toEqual([{ code, papers: 4 }]);
    expect(notes(0, 0)).toEqual([]);
  });

  it.each([
    [true, "design_not_confirmed"],
    [false, "design_not_confirmed_left_out"],
  ])("say how many papers only mention the design, or nothing about it (found: %s)", (include_unconfirmed, code) => {
    const notes = (unconfirmed: number, not_recorded: number) =>
      notesFor(limited({ kind: "study_design", designs: ["review"], include_unconfirmed }), answer("found", { "study_design.unconfirmed": unconfirmed, "study_design.not_recorded": not_recorded }));
    expect(notes(5, 6)).toEqual([{ code, papers: 5 }, { code: "design_not_recorded_left_out", papers: 6 }]);
    expect(notes(5, 0)).toEqual([{ code, papers: 5 }]);
    expect(notes(0, 6)).toEqual([{ code: "design_not_recorded_left_out", papers: 6 }]);
    expect(notes(0, 0)).toEqual([]);
  });

  it("say how many papers were left out because they have no year", () => {
    const years = (unrecorded: number) => {
      const found = answer("found");
      return { ...found, constraints: [...found.constraints, { kind: "years", alone: 3, without: 9, unrecorded }] } as FoundPapers;
    };
    expect(notesFor(limited({ kind: "years", from: 2020, to: null }), years(8))).toEqual([{ code: "year_not_recorded_left_out", papers: 8 }]);
    expect(notesFor(limited({ kind: "years", from: 2020, to: null }), years(0))).toEqual([]);
    expect(notesFor(limited({ kind: "notes", present: true }), years(8))).toEqual([]);
  });

  it("say that a wish was not applied, as long as it is set aside", () => {
    const [, asked, dismissed] = statesOf(edit([add("require", "ghrelin")], { unsupported: [DIABETES] }, true), edit([{ op: "dismiss_not_applied", ref: "n3" }]));
    expect(notesFor(asked, answer("none"))).toEqual([{ code: "criteria_not_applied", papers: null }]);
    expect(notesFor(dismissed, answer("none"))).toEqual([]);
  });
});
