import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGE_INDEXING,
  createSearch,
  DESIGN_EVIDENCE,
  readSearchAnswer,
  selectionFrom,
  setLocalLimit,
  toSearchRequest,
  type FoundPapers,
  type LibrarySearchAnswer,
} from "@/lib/librarySearch";

/**
 * What the database function really answers. Suite 041 compares its answers with
 * these five texts, field by field, so the reader is tested with the same shape.
 */
const suite = readFileSync("supabase/tests/database/041_structured_library_search.test.sql", "utf8");
const real = Object.fromEntries(Array.from(suite.matchAll(/\$(answer_\w+)\$([\s\S]*?)\$\1\$/g), ([, name, json]) => [name.replace("answer_", ""), json]));

type Json = Record<string, unknown>;
const answer = (name: string): Json => JSON.parse(real[name]) as Json;
/** The answer with one place changed. A path is written `papers.0.year`; `undefined` removes the field. */
const changed = (name: string, ...changes: [path: string, value: unknown][]): Json => {
  const whole = answer(name);
  for (const [path, value] of changes) {
    const keys = path.split(".");
    const last = keys.pop() as string;
    const parent = keys.reduce<Json>((at, key) => at[key] as Json, whole);
    if (value === undefined) delete parent[last];
    else parent[last] = value;
  }
  return whole;
};
/** Every place in an answer, the outer one first. */
const places = (value: unknown, path: string[] = []): { path: string; value: unknown }[] => [
  ...(path.length ? [{ path: path.join("."), value }] : []),
  ...(typeof value === "object" && value !== null ? Object.entries(value).flatMap(([key, child]) => places(child, [...path, key])) : []),
];

/** The same search without its last part, the age limit, in a library without the paper that this limit leaves out. */
const withoutAge: [path: string, value: unknown][] = [
  ["scope.papers", 4],
  ["constraints", (answer("found").constraints as { alone: number }[]).slice(0, 3).map((part) => ({ ...part, alone: part.alone - 1 }))],
];
const id = (n: number) => `41000000-0000-0000-0001-${String(n).padStart(12, "0")}`;
const FIRST = "41000000-0000-0000-0002-000000000001";
const SECOND = "41000000-0000-0000-0002-000000000002";
const THIRD = "41000000-0000-0000-0002-000000000003";

describe("the answers of the database function", () => {
  it("are read, whole and frozen", () => {
    expect(Object.keys(real).sort()).toEqual(["found", "ids", "none", "signs", "terms"]);
    for (const name of Object.keys(real)) {
      const read = readSearchAnswer(answer(name));
      expect([name, read]).toEqual([name, answer(name)]);
      expect(places(read).every((place) => Object.isFrozen(place.value))).toBe(true);
    }
  });

  it("name the papers that a sign behind a name finds", () => {
    const read = readSearchAnswer(answer("signs"));
    // ER+ or HIV- required, and "ER- breast cancer" excluded.
    expect(read?.status === "ok" && read.papers.map((paper) => [paper.title, paper.matches.c2])).toEqual([["HIV- women", { title: ["a202"] }], ["ER+ breast cancer", { title: ["a201"] }]]);
  });

  it("may leave out what was not asked for, and what a record lacks", () => {
    expect(readSearchAnswer(changed("found", ["ordered_ids", null], ["facets", null]))?.status).toBe("ok");
    expect(readSearchAnswer(changed("found", ["papers.0.year", null], ["papers.0.journal", null], ["papers.0.assigned_study_type", null], ["papers.0.recorded_types", []], ["papers.0.matches", {}]))?.status).toBe("ok");
    expect(readSearchAnswer(changed("found", ...withoutAge, ["indexed_age", null], ["papers.0.indexed_age", null], ["papers.1.indexed_age", null]))?.status).toBe("ok");
    expect(readSearchAnswer(changed("ids", ["unavailable.projects", undefined], ["unavailable.papers", undefined]))?.status).toBe("unavailable_reference");
  });

  it("may say more than this code knows", () => {
    for (const more of [["extra", 1], ["papers.0.doi", "10.1/x"], ["study_design.other", 7], ["missing.language", "none"], ["facets.journals", 3], ["constraints.0.note", null]] as [string, unknown][]) {
      expect([more[0], readSearchAnswer(changed("found", more))?.status]).toEqual([more[0], "ok"]);
    }
  });
});

describe("anything else is no answer", () => {
  it("refuses an answer with an unknown field that is nested too deeply to walk through, and does not throw", () => {
    let deep: unknown = 1;
    for (let level = 0; level < 200_000; level++) deep = [deep];
    expect(readSearchAnswer(changed("found", ["extra", deep]))).toBeNull();
    expect(readSearchAnswer(changed("found", ["extra", [[[1]]]]))?.status).toBe("ok");
  });

  it("refuses another version, an unknown status and what is no object", () => {
    for (const other of [null, undefined, "ok", 1, [], [answer("none")], {}, { version: 2, status: "ok" }, { version: 1, status: "partial" }, { version: 1, status: "toString" }, { ...answer("none"), version: "1" }]) expect(readSearchAnswer(other)).toBeNull();
  });

  it("refuses a status without its content, so that nothing can be selected from it", () => {
    for (const status of ["ok", "unsearchable_terms", "unavailable_reference"]) expect(readSearchAnswer({ version: 1, status })).toBeNull();
    expect(selectionFrom(readSearchAnswer({ version: 1, status: "ok" }))).toBeNull();
    // The content of one status under the name of another.
    expect(readSearchAnswer({ ...answer("terms"), status: "ok" })).toBeNull();
    expect(readSearchAnswer({ ...answer("none"), status: "unsearchable_terms" })).toBeNull();
  });

  it("refuses an answer that lacks any one field", () => {
    // What a paper matched may be empty, and which unknown ids there are differs.
    const free = /^papers\.\d+\.matches\.|^unavailable\.\w+$/;
    for (const name of Object.keys(real)) {
      const fields = places(answer(name)).filter(({ path }) => !/\.\d+$/.test(path) && !free.test(path));
      expect(fields.length).toBeGreaterThanOrEqual(3);
      const accepted = fields.filter(({ path }) => readSearchAnswer(changed(name, [path, undefined])) !== null);
      expect(accepted.map(({ path }) => path)).toEqual([]);
    }
  });

  it("refuses every number that is negative, broken, too large to be exact or no number", () => {
    const numbers = places(answer("found")).filter(({ value }) => typeof value === "number");
    expect(numbers.length).toBe(45);
    for (const value of [-1, 1.5, "3", 2 ** 53, NaN, null, true]) {
      const accepted = numbers.filter(({ path }) => readSearchAnswer(changed("found", [path, value])) !== null).map(({ path }) => path);
      // A paper may lack its year, and nothing says that the year of a record is a sensible one.
      expect([value, accepted]).toEqual([value, value === null || value === -1 ? ["papers.0.year"] : []]);
    }
  });

  it("refuses every text that is no text, every list that is no list and every object that is none", () => {
    for (const name of Object.keys(real)) {
      for (const { path, value } of places(answer(name))) {
        if (value === null || typeof value === "number") continue;
        for (const other of typeof value === "string" ? [7, {}, []] : ["x", 7, Array.isArray(value) ? {} : []]) expect([path, other, readSearchAnswer(changed(name, [path, other]))]).toEqual([path, other, null]);
      }
    }
  });

  it("refuses ids and references that are malformed, repeated or not as the database writes them", () => {
    const ids = places(answer("found")).filter(({ path }) => /(^|\.)(id|ids\.\d+)$/.test(path));
    expect(ids.length).toBe(6);
    for (const { path, value } of [...ids, ...places(answer("ids")).filter((place) => /\.\d+$/.test(place.path))]) {
      const name = path.startsWith("unavailable") ? "ids" : "found";
      for (const other of ["", "4711", `${value as string} `, `{${value as string}}`, "ABCDEF00-0000-0000-0000-000000000000"]) expect([path, other, readSearchAnswer(changed(name, [path, other]))]).toEqual([path, other, null]);
    }
    expect(readSearchAnswer(changed("found", ["papers.1.id", SECOND]))).toBeNull();
    expect(readSearchAnswer(changed("found", ["ordered_ids.ids.0", SECOND]))).toBeNull();
    expect(readSearchAnswer(changed("found", ["facets.keywords.values.1.value", "Ghrelin"]))).toBeNull();
    for (const ref of ["c0", "a1", "C1", "c1 ", "c123456", "years"]) expect(readSearchAnswer(changed("found", ["constraints.0.ref", ref]))).toBeNull();
    for (const terms of [[], ["c1"], ["a1", "a1"], ["a0"], Array.from({ length: 41 }, (_, i) => `a${i + 1}`)]) expect(readSearchAnswer(changed("terms", ["terms", terms]))).toBeNull();
    for (const unavailable of [{}, { projects: [] }, { keywords: [FIRST] }, { projects: [FIRST, FIRST] }, { projects: null }]) expect(readSearchAnswer(changed("ids", ["unavailable", unavailable]))).toBeNull();
    // Up to 100 included and 100 excluded values of one kind, and 500 papers.
    for (const [kind, most] of Object.entries({ projects: 200, tags: 200, papers: 500 })) {
      expect([kind, ...[most, most + 1].map((n) => readSearchAnswer(changed("ids", ["unavailable", { [kind]: Array.from({ length: n }, (_, i) => id(i)) }]))?.status)]).toEqual([kind, "unavailable_reference", undefined]);
    }
  });

  it.each<[string, ...[string, unknown][]]>([
    ["more papers found than searched", ["scope.papers", 2]],
    ["a paper left out although the search has no part", ["constraints", []], ["study_design", null], ["indexed_age", null], ["papers", []], ["page.offset", 10], ["page.returned", 0]],
    ["a selection of more papers than one can hold", ["scope", { kind: "selection", papers: 501 }]],
    ["more unrecorded papers than papers", ["constraints.0.unrecorded", 4]],
    ["a broken number of papers that satisfy a part", ["constraints.0.alone", 4.5]],
    ["a broken number of papers without a part", ["scope.papers", 9], ["constraints.0.without", 3.5]],
    ["one constraint twice", ["constraints.1", { kind: "concept", ref: "c1", role: "exclude", alone: 4, without: 4, unrecorded: 3 }]],
    ["a limit with a role", ["constraints.2.role", "require"]],
    ["a limit with a reference", ["constraints.2.ref", "c3"]],
    ["a concept with an unknown role", ["constraints.0.role", "prefer"]],
    ["designs that do not add up", ["study_design.recorded_other", 1]],
    ["a split that is not what the search finds without the limit", ["study_design.of", 4], ["study_design.recorded_other", 1]],
    ["another number of papers with an open design than the limit has", ["constraints.2.unrecorded", 0]],
    ["another number of papers with an open age than the limit has", ["constraints.3.unrecorded", 4]],
    ["ages without an age limit", ...withoutAge],
    ["a paper with an age that the search did not look at", ...withoutAge, ["indexed_age", null], ["papers.0.indexed_age", null]],
    ["an age limit without ages", ["indexed_age", null], ["papers.0.indexed_age", null], ["papers.1.indexed_age", null]],
    ["a paper without the design that the search looked at", ["papers.0.study_design", null]],
    ["a paper without the age that the search looked at", ["papers.0.indexed_age", null]],
    ["a found paper whose record rules the design out", ["papers.0.study_design", "recorded_other"]],
    ["a found paper that nothing connects with the design", ["papers.0.study_design", "not_recorded"]],
    ["found papers in a class that no design limit finds", ["study_design.recorded_match", 0], ["study_design.recorded_other", 1]],
    ["fewer papers of a design than the page shows", ["study_design.recorded_match", 2], ["study_design.unconfirmed", 1], ["constraints.2.unrecorded", 1]],
    ["ages that no rule finds together", ["indexed_age.child_only", 0], ["indexed_age.child_and_adult", 2], ["indexed_age.adult_only", 0], ["indexed_age.no_age_heading", 1], ["constraints.3.unrecorded", 2]],
    ["fewer papers of an age than the page shows", ["papers.1.indexed_age", "child_and_adult"]],
    ["an unknown design", ["papers.0.study_design", "cohort"]],
    ["an unknown age", ["papers.0.indexed_age", "elderly"]],
    ["missing fields of another number of papers", ["missing.of", 2]],
    ["more papers without a year than papers", ["missing.year", 4]],
    ["more papers without an abstract than papers", ["missing.abstract", 4]],
    ["more papers without headings than papers", ["missing.headings", 4]],
    ["more papers without a design than papers", ["missing.study_design", 4]],
    ["a page that says it holds another number of papers", ["page.returned", 1]],
    ["a page that lacks a paper", ["papers", (answer("found").papers as unknown[]).slice(0, 1)], ["page.returned", 1]],
    ["a page that lacks a paper and does not say so", ["papers", (answer("found").papers as unknown[]).slice(0, 1)]],
    ["a page with one paper twice", ["ordered_ids", null], ["indexed_age.child_and_adult", 2], ["indexed_age.adult_only", 0], ["papers.1", (answer("found").papers as unknown[])[0]]],
    ["a page with more papers than asked for", ["page.limit", 1]],
    ["a page of 101 papers", ["page.limit", 101]],
    ["a page too far on", ["page.offset", 10_001], ["page.returned", 0], ["papers", []]],
    ["four authors", ["papers.0.authors.names", ["One A", "Two B", "Three C", "Four D"]]],
    ["fewer names than authors", ["papers.0.authors.names", ["One A"]]],
    ["a title of 501 characters", ["papers.0.title", "x".repeat(501)]],
    ["twenty-one recorded types", ["papers.0.recorded_types", Array(21).fill("Review")]],
    ["a match of an excluded concept", ["papers.0.matches", { c2: { title: ["a103"] } }]],
    ["a match of an unknown concept", ["papers.0.matches", { c9: { title: ["a103"] } }]],
    ["a match in a note", ["papers.0.matches", { c1: { notes: ["a101"] } }]],
    ["a match nowhere", ["papers.0.matches", { c1: {} }]],
    ["a match by no term", ["papers.0.matches", { c1: { title: [] } }]],
    ["a match by four terms", ["papers.0.matches", { c1: { title: ["a1", "a2", "a3", "a4"] } }]],
    ["a list in another order than the page", ["ordered_ids.ids", [SECOND, FIRST]]],
    ["a list that lacks a paper of the page", ["ordered_ids.ids", [FIRST, id(1)]]],
    ["a list that has a paper of the page where it leaves papers out", ["ordered_ids.ids", [THIRD, SECOND]]],
    ["a list that leaves out more than there is", ["ordered_ids.omitted", 2]],
    ["a short list that leaves nothing out", ["ordered_ids.omitted", 0]],
    ["a facet value of no papers", ["facets.projects.values.0.papers", 0]],
    ["a Project of more papers than found", ["facets.projects.values.0.papers", 4]],
    ["a Tag of more papers than found", ["facets.tags.values.0.papers", 4]],
    ["a keyword of more papers than found", ["facets.keywords.values.0.papers", 4]],
    ["facet values left out while there is room", ["facets.keywords.omitted", 1]],
    ["eleven facet values", ["facets.keywords.values", Array.from({ length: 11 }, (_, i) => ({ value: `k${i}`, papers: 1 }))]],
    ["a broken number of further facet values", ["facets.keywords", { values: Array.from({ length: 10 }, (_, i) => ({ value: `k${i}`, papers: 1 })), omitted: 0.5 }]],
    ["one Project twice", ["facets.projects.values", Array(2).fill({ id: FIRST, name: "Project", papers: 1 })]],
  ])("refuses %s", (_, ...changes) => {
    expect(readSearchAnswer(changed("found", ...changes))).toBeNull();
  });

  // An answer without papers and classes, so that no other rule refuses these. The first of each group is accepted.
  const part = (kind: string, more: Json = {}) => ({ kind, alone: 0, without: 5, unrecorded: 0, ...more });
  const concepts = (n: number) => Array.from({ length: n }, (_, i) => part("concept", { ref: `c${i + 1}`, role: "require", without: 0 }));
  it.each<[string, boolean, ...[string, unknown][]]>([
    ["a limit as the only part", true, ["constraints", [part("years")]]],
    ["a limit of an unknown kind", false, ["constraints", [part("language")]]],
    ["a selection as a part", false, ["constraints", [part("selection")]]],
    ["a limit with a reference", false, ["constraints", [part("years", { ref: "c1" })]]],
    ["a concept by the reference of a term", false, ["constraints.0.ref", "a1"]],
    ["twelve parts", true, ["constraints", concepts(12)]],
    ["thirteen parts", false, ["constraints", concepts(13)]],
    ["fewer papers left out than searched", false, ["scope.papers", 9]],
    ["a search without a part that leaves papers out", false, ["constraints", []]],
    ["a search without a part in an empty library", true, ["constraints", []], ["scope.papers", 0]],
    ["a page of one paper", true, ["page.limit", 1]],
    ["a page of no papers", false, ["page.limit", 0]],
  ])("judges %s", (_, accepted, ...changes) => {
    expect(readSearchAnswer(changed("none", ...changes)) !== null).toBe(accepted);
  });

  /** Whether an answer is read that finds `total` of `papers` papers and has these counts for its parts. */
  const fits = (papers: number, total: number, counts: [alone: number, without: number][]) => {
    const constraints = counts.map(([alone, without], i) => part("concept", { ref: `c${i + 1}`, role: "require", alone, without }));
    return readSearchAnswer(changed("none", ["scope.papers", papers], ["total", total], ["missing.of", total], ["page", { limit: 1, offset: total, returned: 0 }], ["ordered_ids", null], ["constraints", constraints])) !== null;
  };
  // A library of 5 papers: how many are found, and for each part how many satisfy it and how many would be found without it.
  it.each<[string, boolean, number, ...[alone: number, without: number][]]>([
    ["one part", true, 3, [3, 5]],
    ["one part that does not account for every paper left out", false, 3, [3, 4]],
    ["one part that fewer papers satisfy than are found", false, 3, [2, 5]],
    ["one part that more papers satisfy than are found", false, 3, [4, 5]],
    ["two parts", true, 2, [3, 4], [4, 3]],
    ["two parts that must have more papers in common", false, 1, [3, 4], [4, 3]],
    ["fewer papers without the first of two parts than satisfy the second", false, 2, [3, 3], [4, 3]],
    ["more papers without the first of two parts than satisfy the second", false, 3, [3, 5], [4, 3]],
    ["two parts that every paper satisfies, of which only three are found", false, 3, [5, 3], [5, 3]],
    ["three parts", true, 1, [3, 1], [3, 2], [3, 2]],
    ["more papers than would be found without the first of three parts", false, 2, [3, 1], [3, 2], [3, 2]],
    ["fewer papers without the first of three parts than the others must share", false, 1, [3, 1], [4, 2], [3, 2]],
    ["three parts that share papers, of which none is found", false, 0, [2, 2], [2, 2], [2, 2]],
    ["four parts", true, 4, [4, 4], [4, 4], [4, 4], [5, 4]],
    ["four parts, one of them satisfied by more papers than there are", false, 4, [4, 4], [4, 4], [4, 4], [6, 4]],
    ["no part, with more papers found than there are", false, 6],
  ])("judges the counts of %s", (_, accepted, total, ...counts) => {
    expect(fits(5, total, counts)).toBe(accepted);
  });

  it("accepts for three parts the counts of every possible library of two papers, and no others", () => {
    // Which of the three parts a paper satisfies.
    const kinds = Array.from({ length: 8 }, (_, bits) => [1, 2, 4].map((bit) => (bits & bit) !== 0));
    const possible = kinds.flatMap((one) => kinds.map((two) => {
      const satisfy = (...parts: number[]) => [one, two].filter((paper) => parts.every((index) => paper[index])).length;
      return [satisfy(0, 1, 2), satisfy(0), satisfy(1, 2), satisfy(1), satisfy(0, 2), satisfy(2), satisfy(0, 1)].join(" ");
    }));
    const all = Array.from({ length: 3 ** 7 }, (_, n) => Array.from({ length: 7 }, (_, digit) => Math.floor(n / 3 ** digit) % 3));
    const accepted = all.filter(([total, a, b, c, d, e, f]) => fits(2, total, [[a, b], [c, d], [e, f]]));
    expect(accepted.map((counts) => counts.join(" ")).sort()).toEqual(Array.from(new Set(possible)).sort());
  });

  // Of the papers that everything else lets through, 1, 2, 4, 8 and 16 are in the classes. So each sum has one meaning.
  const split = (kind: "study_design" | "indexed_age", total: number, shown?: string) => {
    const classes = kind === "study_design" ? DESIGN_EVIDENCE : AGE_INDEXING;
    const of = 2 ** classes.length - 1;
    const page = shown === undefined ? [] : [{ ...(answer("found").papers as Json[])[1], study_design: null, indexed_age: null, matches: {}, [kind]: shown }];
    return changed("none", ["scope.papers", of], ["total", total], ["constraints", [part(kind, { alone: total, without: of, unrecorded: kind === "study_design" ? 4 + 8 : 8 + 16 })]], [kind, { of, ...Object.fromEntries(classes.map((name, i) => [name, 2 ** i])) }],
      ["missing.of", total], ["page", { limit: 1, offset: page.length ? 0 : total, returned: page.length }], ["papers", page], ["ordered_ids", null]);
  };
  it.each<["study_design" | "indexed_age", Record<number, string[]>]>([
    ["study_design", { 1: ["recorded_match"], 5: ["recorded_match", "unconfirmed"] }],
    ["indexed_age", {
      3: ["child_only", "child_and_adult"],
      4: ["adult_only"],
      6: ["child_and_adult", "adult_only"],
      28: ["adult_only", "no_age_heading", "no_headings"],
      30: ["child_and_adult", "adult_only", "no_age_heading", "no_headings"],
    }],
  ])("accepts for the limit %s only totals that one of its forms can find, with papers of those classes", (kind, forms) => {
    const totals = Array.from({ length: 32 }, (_, total) => total).filter((total) => readSearchAnswer(split(kind, total)) !== null);
    expect(totals).toEqual(Object.keys(forms).map(Number));
    for (const [total, classes] of Object.entries(forms)) {
      const shown = [...DESIGN_EVIDENCE, ...AGE_INDEXING].filter((name) => readSearchAnswer(split(kind, Number(total), name)) !== null);
      expect([total, shown]).toEqual([total, classes]);
    }
  });

  it("takes a text up to its bound, counted in characters, and none that is longer", () => {
    const bounds = { "papers.0.title": 500, "papers.0.journal": 200, "papers.0.authors.names.0": 120, "papers.0.assigned_study_type": 120, "papers.0.recorded_types.0": 300, "facets.projects.values.0.name": 200, "facets.tags.values.0.name": 200, "facets.keywords.values.0.value": 300 };
    for (const [path, most] of Object.entries(bounds)) {
      for (const wide of ["x", "\u{1F600}"]) expect([path, ...[most, most + 1].map((n) => readSearchAnswer(changed("found", [path, wide.repeat(n)]))?.status)]).toEqual([path, "ok", undefined]);
    }
  });

  it("takes the largest numbers and lists that are allowed", () => {
    expect(readSearchAnswer(changed("terms", ["terms", Array.from({ length: 40 }, (_, i) => `a${i + 1}`)]))?.status).toBe("unsearchable_terms");
    expect(readSearchAnswer(changed("found", ["papers.0.recorded_types", Array(20).fill("Review")]))?.status).toBe("ok");
    expect(readSearchAnswer(changed("found", ["facets.keywords", { values: Array.from({ length: 10 }, (_, i) => ({ value: `k${i}`, papers: 3 })), omitted: 7 }]))?.status).toBe("ok");
    expect(readSearchAnswer(changed("found", ["scope", { kind: "selection", papers: 500 }]))?.status).toBe("ok");
    const many = Number.MAX_SAFE_INTEGER;
    expect(readSearchAnswer(changed("none", ["scope.papers", many], ["constraints.0.without", many], ["page.offset", 10_000], ["page.limit", 100]))?.status).toBe("ok");
  });

  it("names every class of a split once", () => {
    expect(Object.keys(answer("found").study_design as Json)).toEqual(["of", ...DESIGN_EVIDENCE]);
    expect(Object.keys(answer("found").indexed_age as Json)).toEqual(["of", ...AGE_INDEXING]);
  });
});

describe("the papers found, as a selection", () => {
  const select = (value: unknown) => selectionFrom(readSearchAnswer(value));
  /** What the next search would cover, or why it may not be limited to these papers. */
  const scopeWithin = (value: unknown) => {
    const limited = setLocalLimit(createSearch(), 0, select(value));
    if (limited.status === "rejected") return limited.issues.map(({ path, code }) => `${path} ${code}`);
    const next = toSearchRequest(limited.state);
    return next.status === "ready" ? next.request.scope : next.status;
  };
  /** An answer with this many papers found, an empty page and a list of the first `listed`. */
  const found = (total: number, listed: number) =>
    changed("none", ["scope.papers", total], ["total", total], ["constraints", []], ["missing.of", total], ["page.offset", 10_000], ["ordered_ids", { ids: Array.from({ length: listed }, (_, i) => id(i)), omitted: total - listed }]);

  it("is complete only with every paper found, up to 500", () => {
    expect(select(found(3, 3))).toEqual({ kind: "selection", paper_ids: [id(0), id(1), id(2)], complete: true });
    expect([select(found(3, 3)), select(found(3, 3))?.paper_ids].every(Object.isFrozen)).toBe(true);
    expect(select(found(500, 500))?.complete).toBe(true);
    expect(select(found(501, 500))?.complete).toBe(false);
    expect(readSearchAnswer(found(501, 501))).toBeNull();
    expect(scopeWithin(found(3, 3))).toEqual({ kind: "selection", paper_ids: [id(0), id(1), id(2)] });
  });

  it("stays incomplete when the list leaves papers out, and cannot be searched within", () => {
    expect(select(answer("found"))).toEqual({ kind: "selection", paper_ids: [FIRST, SECOND], complete: false });
    for (const partial of [answer("found"), found(501, 500), found(3, 0)]) expect(scopeWithin(partial)).toEqual(["limit.complete incomplete_selection"]);
  });

  it("is a complete list of none when nothing was found, which is not the whole library", () => {
    expect(select(answer("none"))).toEqual({ kind: "selection", paper_ids: [], complete: true });
    expect(scopeWithin(answer("none"))).toEqual({ kind: "selection", paper_ids: [] });
  });

  it("is none when nothing was searched or no list was asked for", () => {
    expect(select(answer("terms"))).toBeNull();
    expect(select(answer("ids"))).toBeNull();
    expect(select(changed("found", ["ordered_ids", null]))).toBeNull();
    expect(selectionFrom(null)).toBeNull();
  });

  it("is complete only if the list and the total agree, even for an answer that was not read", () => {
    const unread = (total: number, ordered_ids: unknown) => selectionFrom({ version: 1, status: "ok", total, ordered_ids } as unknown as LibrarySearchAnswer);
    expect(unread(2, { ids: [FIRST, SECOND], omitted: 0 })?.complete).toBe(true);
    for (const contradiction of [unread(3, { ids: [FIRST, SECOND], omitted: 0 }), unread(1, { ids: [FIRST, SECOND], omitted: 0 }), unread(2, { ids: [FIRST, SECOND], omitted: 1 })]) expect(contradiction?.complete).toBe(false);
    const holed = [FIRST, SECOND];
    delete holed[1];
    for (const malformed of [undefined, {}, { ids: [FIRST] }, { ids: [FIRST, FIRST], omitted: 0 }, { ids: ["x"], omitted: 0 }, { ids: holed, omitted: 0 }, { ids: [FIRST, SECOND], omitted: -1 }, { ids: "ab", omitted: 0 }, { ids: Array.from({ length: 501 }, (_, i) => id(i)), omitted: 0 }]) {
      expect(unread(Array.isArray((malformed as Json | undefined)?.ids) ? ((malformed as Json).ids as unknown[]).length : 2, malformed)).toBeNull();
    }
    expect(selectionFrom({ status: "ok" } as unknown as FoundPapers)).toBeNull();
    // A list under another status is no result of a search.
    expect(selectionFrom({ version: 1, status: "unsearchable_terms", total: 1, ordered_ids: { ids: [FIRST], omitted: 0 } } as unknown as LibrarySearchAnswer)).toBeNull();
  });
});

it("says nothing about an answer it refuses, which may hold private text", () => {
  expect(readSearchAnswer(changed("found", ["papers.0.title", { text: "patient 4711" }]))).toBeNull();
  const code = readFileSync("supabase/functions/_shared/librarySearch/answer.ts", "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  expect(code).not.toMatch(/\b(throw|console|Error|issues)\b/);
});
