import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isSearchableTerm,
  LIBRARY_SEARCH_LIMITS as L,
  parseLocalLimit,
  parseSearchEdit,
  readSearchAnswer,
  selectionFrom,
  termKey,
  type FoundPapers,
  type SearchIssue,
  type Validated,
} from "@/lib/librarySearch";

const term = (text: string, match = "words", relation = "literal") => ({ text, match, relation });
const concept = (...alternatives: unknown[]) => ({ role: "require", alternatives });
const edit = (operations: unknown, more: Record<string, unknown> = {}) => ({ version: 1, base_revision: 0, operations, unsupported: [], questions: [], ...more });
const addConcept = (c: unknown) => edit([{ op: "add_concept", concept: c }]);
const addLimit = (limit: unknown) => edit([{ op: "add_limit", limit }]);
const quoted = (kind: string, count: number, length: number) => Array.from({ length: count }, () => ({ kind, words: "x".repeat(length) }));
const codes = (result: Validated<unknown>) => (result.ok === true ? "accepted" : result.issues.map((issue: SearchIssue) => `${issue.path} ${issue.code}`));

const UUID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UUID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("parseSearchEdit", () => {
  it("accepts every operation and limit it documents, trimmed and frozen", () => {
    const result = parseSearchEdit({
      version: 1,
      base_revision: 4,
      operations: [
        { op: "reset" },
        { op: "add_concept", concept: concept(term("  semaglutide "), term("GLP-1RA", "acronym", "related")) },
        { op: "replace_concept", ref: "c1", concept: { role: "exclude", alternatives: [term("mice")] } },
        { op: "remove_concept", ref: "c2" },
        { op: "add_alternatives", ref: "c3", alternatives: [term("hunger", "words", "synonym")] },
        { op: "remove_alternatives", ref: "c4", alternatives: ["a5", "a6"] },
        { op: "add_limit", limit: { kind: "years", from: 2020, to: null } },
        { op: "replace_limit", limit: { kind: "study_design", designs: ["meta_analysis"], include_unconfirmed: true } },
        { op: "add_limit", limit: { kind: "authors", names: ["Cohen D"] } },
        { op: "remove_limit", kind: "projects" },
        { op: "dismiss_not_applied", ref: "n7" },
      ],
      unsupported: [{ kind: "sample_size", words: "more than 100 participants" }],
      questions: [{ kind: "tags", words: "my key papers" }],
    });
    if (result.ok === false) throw new Error(JSON.stringify(result.issues));
    const [, added] = result.value.operations;
    expect(added.op === "add_concept" && added.concept.alternatives[0].text).toBe("semaglutide");
    expect(Object.isFrozen(result.value.operations)).toBe(true);
    expect(added.op === "add_concept" && Object.isFrozen(added.concept.alternatives[0])).toBe(true);
  });

  it.each<[string, unknown, string[]]>([
    ["not an object", "DROP TABLE papers", ["edit not_an_object"]],
    ["a list", [], ["edit not_an_object"]],
    ["nothing at all", edit([]), ["edit.operations too_few"]],
    ["another version", edit([{ op: "reset" }], { version: 2 }), ["edit.version unsupported_version"]],
    ["an extra top-level field", edit([{ op: "reset" }], { sql: "select 1" }), ["edit unknown_field"]],
    ["a missing field", { version: 1, base_revision: 0, operations: [{ op: "reset" }], unsupported: [] }, ["edit.questions missing_field"]],
    ["a fractional revision", edit([{ op: "reset" }], { base_revision: 1.5 }), ["edit.base_revision invalid_value"]],
    ["an unknown operation", edit([{ op: "run_sql", sql: "x" }]), ["edit.operations[0].op invalid_value"]],
    ["an extra field in an operation", edit([{ op: "reset", force: true }]), ["edit.operations[0] unknown_field"]],
    ["an extra field in a term", addConcept(concept({ ...term("obesity"), column: "notes" })), ["edit.operations[0].concept.alternatives[0] unknown_field"]],
    ["a concept without terms", addConcept(concept()), ["edit.operations[0].concept.alternatives too_few"]],
    ["too many terms", addConcept(concept(...Array.from({ length: L.maxAlternatives + 1 }, (_, i) => term(`term ${i}`)))), ["edit.operations[0].concept.alternatives too_many"]],
    ["too many operations", edit(Array.from({ length: L.maxOperations + 1 }, () => ({ op: "reset" }))), ["edit.operations too_many"]],
    ["seven wishes it cannot search for", edit([], { unsupported: quoted("other", 7, 1) }), ["edit.unsupported too_many"]],
    ["four questions", edit([], { questions: quoted("dates", 4, 1) }), ["edit.questions too_many"]],
    ["a quoted wording of 201 characters", edit([], { unsupported: quoted("other", 1, 201) }), ["edit.unsupported[0].words too_long"]],
    ["an over-long term", addConcept(concept(term("x".repeat(L.maxTermLength + 1)))), ["edit.operations[0].concept.alternatives[0].text too_long"]],
    ["a control character", addConcept(concept(term("obe\u0000sity"))), ["edit.operations[0].concept.alternatives[0].text invalid_value"]],
    ["a term without letters or digits", addConcept(concept(term("%_*"))), ["edit.operations[0].concept.alternatives[0].text unsearchable_term"]],
    ["a reference of the wrong kind", edit([{ op: "remove_concept", ref: "a1" }]), ["edit.operations[0].ref invalid_value"]],
    ["a year as text", addLimit({ kind: "years", from: "2020", to: null }), ["edit.operations[0].limit.from invalid_year"]],
    ["a full date", addLimit({ kind: "years", from: "2020-01-01", to: null }), ["edit.operations[0].limit.from invalid_year"]],
    ["a year out of range", addLimit({ kind: "years", from: 20200, to: null }), ["edit.operations[0].limit.from invalid_year"]],
    ["reversed years", addLimit({ kind: "years", from: 2024, to: 2020 }), ["edit.operations[0].limit invalid_year"]],
    ["years without an end", addLimit({ kind: "years", from: null, to: null }), ["edit.operations[0].limit invalid_year"]],
    ["an unknown design", addLimit({ kind: "study_design", designs: ["cohort"], include_unconfirmed: false }), ["edit.operations[0].limit.designs[0] invalid_value"]],
    ["a repeated design", addLimit({ kind: "study_design", designs: ["review", "review"], include_unconfirmed: false }), ["edit.operations[0].limit.designs duplicate_value"]],
    ["library ids proposed by the model", addLimit({ kind: "projects", include: [UUID_A], match: "any", exclude: [] }), ["edit.operations[0].limit.kind invalid_value"]],
    ["a selection proposed by the model", addLimit({ kind: "selection", paper_ids: [UUID_A], complete: true }), ["edit.operations[0].limit.kind invalid_value"]],
    ["an edit that is too large", edit([{ op: "reset" }], { unsupported: [{ kind: "other", words: "x".repeat(L.maxEditBytes) }] }), ["edit too_large"]],
  ])("refuses %s", (_, input, expected) => {
    expect(codes(parseSearchEdit(input))).toEqual(expected);
  });

  it("accepts six wishes and three questions, each quoted in 200 characters", () => {
    expect(codes(parseSearchEdit(edit([], { unsupported: quoted("other", 6, 200), questions: quoted("dates", 3, 200) })))).toBe("accepted");
  });

  it("accepts an edit of the largest size and refuses one byte more", () => {
    // Inside every other bound: 11 concepts of 12 terms, each up to 80 characters.
    const sized = (bytes: number) => {
      const texts = Array.from({ length: 132 }, (_, i) => `t${i} `.padEnd(60, "x"));
      const build = () => edit(Array.from({ length: 11 }, (_, c) => ({ op: "add_concept", concept: concept(...texts.slice(c * 12, c * 12 + 12).map((text) => term(text))) })));
      let missing = bytes - JSON.stringify(build()).length;
      for (let i = 0; missing > 0; i++) {
        const more = Math.min(20, missing);
        texts[i] += "x".repeat(more);
        missing -= more;
      }
      return build();
    };
    expect(JSON.stringify(sized(L.maxEditBytes)).length).toBe(L.maxEditBytes);
    expect(codes(parseSearchEdit(sized(L.maxEditBytes)))).toBe("accepted");
    expect(codes(parseSearchEdit(sized(L.maxEditBytes + 1)))).toEqual(["edit too_large"]);
  });

  it("never repeats refused text, whether a value or a field name", () => {
    const secret = "patient 4711";
    for (const input of [edit([{ op: secret }]), edit([{ op: "reset", [secret]: 1 }]), addConcept(concept({ ...term("obesity"), match: secret })), edit([{ op: "reset" }], { version: secret })]) {
      const result = parseSearchEdit(input);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("4711");
    }
  });

  it("treats an own __proto__ key as an unknown field", () => {
    const input = JSON.parse('{"version":1,"base_revision":0,"operations":[{"op":"reset"}],"unsupported":[],"questions":[],"__proto__":{"op":"reset"}}');
    expect(codes(parseSearchEdit(input))).toEqual(["edit unknown_field"]);
  });

  it("refuses half a surrogate pair, which the database could not read", () => {
    expect(codes(parseSearchEdit(addConcept(concept(term("alpha\ud800")))))).toEqual(["edit.operations[0].concept.alternatives[0].text invalid_value"]);
    expect(parseSearchEdit(addConcept(concept(term("alpha \ud83d\ude00")))).ok).toBe(true);
  });

  it("refuses values that have no JSON form", () => {
    const loop: Record<string, unknown> = edit([{ op: "reset" }]);
    loop.self = loop;
    expect(codes(parseSearchEdit(loop))).toEqual(["edit too_large"]);
    expect(codes(parseSearchEdit(undefined))).toEqual(["edit too_large"]);
  });
});

describe("terms", () => {
  it.each<[string, "words" | "acronym", boolean]>([
    ["GLP-1RA", "words", true],
    ["\u05e1\u05de\u05d2\u05dc\u05d5\u05d8\u05d9\u05d3", "words", true],
    ["x", "words", false],
    ["--", "words", false],
    // Letters to Unicode, signs to the search.
    ["\u02bc\u02b9", "words", false],
    ["a b c d e f g h i j k", "words", false],
    ["AN", "acronym", true],
    ["T2D", "acronym", true],
    ["an", "acronym", false],
    ["An", "acronym", false],
    ["25", "acronym", false],
    ["Hb", "acronym", false],
    ["p53", "acronym", false],
    ["p53", "words", true],
    // One sign that stands for six letters: 78 and 84 of them.
    ["\u3316".repeat(13), "words", true],
    ["\u3316".repeat(14), "words", false],
  ])("%s as %s: searchable is %s", (text, match, expected) => {
    expect(isSearchableTerm(text, match)).toBe(expected);
  });

  it("gives spelling variants of one term the same key, and an acronym its own", () => {
    const key = (text: string, match: "words" | "acronym" = "words") => termKey({ text, match, relation: "literal" });
    expect(new Set(["GLP-1", "glp 1", "GLP1", "GLP\u20131"].map((text) => key(text))).size).toBe(1);
    expect(new Set(['"food" intake', "\u00abfood\u00bb intake", "\u201efood\u201f intake", "`food\u00b4 intake"].map((text) => key(text))).size).toBe(1);
    expect(key("GLP-1RA")).not.toBe(key("GLP-1"));
    expect(key("AN", "acronym")).not.toBe(key("AN"));
    expect(key("VO\u2082max")).toBe(key("VO2max"));
    expect(key("\u00b5-opioid")).toBe(key("\u03bc-opioid"));
    expect(key("Ozempic\u2122")).toBe(key("Ozempic"));
    // Each of these finds papers the other one does not, so neither repeats the other.
    expect(key("diabetes mellitus type 2")).not.toBe(key("Diabetes Mellitus, Type 2"));
    expect(key("meta analysis")).not.toBe(key("meta-analysis"));
    // Letters with an unusual counterpart: a final sigma, a sharp s.
    expect(key("\u03bf\u03b4\u03bf\u03c2")).toBe(key("\u039f\u0394\u039f\u03a3"));
    expect(key("stra\u00dfe")).toBe(key("STRA\u1e9eE"));
    expect(key("GEF\u00c4\u1e9e")).toBe(key("gef\u00e4\u00df"));
    // One apostrophe in four spellings and one prime in three; two of them are letters to Unicode.
    expect(new Set(["Crohn's disease", "Crohn\u2019s disease", "Crohn\u00b4s disease", "Crohn\u02bcs disease"].map((text) => key(text))).size).toBe(1);
    expect(new Set(["5\u2032-UTR", "5'-UTR", "5\u02b9-UTR"].map((text) => key(text))).size).toBe(1);
    // The case of a final s decides whether it is a plural.
    expect(key("DIET")).toBe(key("diet"));
    for (const [one, other] of [["AIDS", "aids"], ["MetS", "mets"], ["SSRIs", "ssris"], ["SSRIs", "SSRIS"], ["GLP-1s", "GLP-1S"]]) expect(key(one)).not.toBe(key(other));
    expect(key("AIDS patients")).toBe(key("aids patients"));
    // An s that stands apart from its number is a unit or a word, not a plural.
    for (const match of ["words", "acronym"] as const) {
      expect(key("10 X 30s", match)).not.toBe(key("10 X 30 s", match));
      expect(key("SGLT2is", match)).not.toBe(key("SGLT2 is", match));
    }
    expect(key("SGLT2i")).toBe(key("SGLT-2i"));
    // Brackets are blanks in a term with letters and digits, and signs in any other.
    expect(new Set(["5-HT2C receptor", "5-HT(2C) receptor", "5-HT[2C] receptor"].map((text) => key(text))).size).toBe(1);
    expect(key("PYY(3-36)")).toBe(key("PYY 3-36"));
    expect(key("food (intake)")).not.toBe(key("food intake"));
    // Only a term that has a bracket there, or goes on without a blank, finds one behind a blank. Only a term with more than three signs in a row finds as many.
    expect(key("vitamin D(3) status")).not.toBe(key("vitamin D3 status"));
    expect(key("PNPLA3 I148M")).not.toBe(key("PNPLA3 I 148 M"));
    expect(key("ILC3s")).not.toBe(key("ILC(3s)"));
    expect(key("T2D")).not.toBe(key("T(2D)"));
    expect(key("neuropeptide Y 3-36")).toBe(key("neuropeptide Y (3-36)"));
    expect(key("CD4(+) T cells")).toBe(key("CD4+ T cells"));
    expect(key("BMI >= 30")).not.toBe(key("BMI > 30"));
    // People type an x for the multiplication sign, which needs no blanks. At either end of a term it is a letter.
    for (const spellings of [["4x4 min", "4\u00d74 min"], ["4 x 4 min", "4 \u00d7 4 min"], ["G\u00d7E", "G \u00d7 E", "G x E", "G-x-E"], ["10 \u00d7 (3-5)", "10 x (3-5)"]]) {
      expect(new Set(spellings.map((text) => key(text))).size).toBe(1);
    }
    for (const [one, other] of [["Gen X", "Gen-X"], ["X chromosome", "X-chromosome"]]) expect(key(one)).not.toBe(key(other));
    expect(key("\u00d710\u2076 cells")).toBe(key("10\u2076 cells"));
  });
});

describe("parseLocalLimit", () => {
  const taxonomy = (include: unknown, exclude: unknown, match: unknown = "any") => parseLocalLimit({ kind: "projects", include, match, exclude });

  it("keeps a stored value exactly, blanks included, and trims what a person typed", () => {
    const keywords = parseLocalLimit({ kind: "keywords", include: ["Obesity "], match: "any", exclude: [] });
    expect(keywords.ok && keywords.value).toMatchObject({ include: ["Obesity "] });
    const types = parseLocalLimit({ kind: "assigned_study_types", group: "Trials", values: [" RCT"] });
    expect(types.ok && types.value).toMatchObject({ values: [" RCT"] });
    expect(codes(parseLocalLimit({ kind: "keywords", include: ["  "], match: "any", exclude: [] }))).toEqual(["limit.include[0] invalid_value"]);
  });

  it("accepts ids, normalizes their case and keeps an empty selection", () => {
    const ids = taxonomy([UUID_A.toUpperCase()], [UUID_B]);
    expect(ids.ok === true && ids.value).toEqual({ kind: "projects", include: [UUID_A], match: "any", exclude: [UUID_B] });
    expect(parseLocalLimit({ kind: "selection", paper_ids: [], complete: true }).ok).toBe(true);
  });

  it("refuses a choice of nothing, contradictions, repeats, non-ids and oversized lists", () => {
    expect(codes(taxonomy([], []))).toEqual(["limit.include too_few"]);
    expect(codes(taxonomy([UUID_A], [UUID_A]))).toEqual(["limit.exclude duplicate_value"]);
    expect(codes(taxonomy([UUID_A, UUID_A.toUpperCase()], []))).toEqual(["limit.include duplicate_value"]);
    expect(codes(taxonomy(["Appetite thesis"], []))).toEqual(["limit.include[0] invalid_value"]);
    expect(codes(taxonomy([UUID_A], [], "none"))).toEqual(["limit.match invalid_value"]);
    // Keywords are compared without letter case.
    expect(codes(parseLocalLimit({ kind: "keywords", include: ["Appetite"], match: "any", exclude: ["appetite"] }))).toEqual(["limit.exclude duplicate_value"]);
    // A hole in a list is no value.
    expect(codes(parseLocalLimit({ kind: "selection", paper_ids: new Array(2), complete: true }))).toEqual(["limit.paper_ids[0] invalid_value", "limit.paper_ids[1] invalid_value"]);
    expect(codes(parseLocalLimit({ kind: "selection", paper_ids: Array(L.maxSelectedPapers + 1).fill(UUID_A), complete: true }))).toEqual(["limit.paper_ids too_many"]);
    expect(codes(parseLocalLimit({ kind: "years", from: 2020, to: null }))).toEqual(["limit.kind invalid_value"]);
  });
});

describe("answers", () => {
  it("reads the version it knows and nothing else", () => {
    expect(readSearchAnswer({ version: 1, status: "unsearchable_terms", terms: ["a1"] })?.status).toBe("unsearchable_terms");
    for (const other of [null, "ok", {}, { version: 2, status: "ok" }, { version: 1, status: "partial" }]) expect(readSearchAnswer(other)).toBeNull();
  });

  it("marks a list that leaves papers out as an incomplete selection", () => {
    const answer = (ids: string[], omitted: number, total: number) => ({ total, ordered_ids: { ids, omitted } }) as unknown as FoundPapers;
    expect(selectionFrom(answer([UUID_A], 0, 1))?.complete).toBe(true);
    expect(selectionFrom(answer([UUID_A], 1, 2))?.complete).toBe(false);
    expect(selectionFrom(answer([UUID_A], 0, 2))?.complete).toBe(false);
    expect(selectionFrom({ total: 3, ordered_ids: null } as unknown as FoundPapers)).toBeNull();
  });
});

describe("the shared folder", () => {
  it.each(["contract.ts", "state.ts", "answer.ts"])("%s runs in Deno and in a browser: relative imports only, no runtime globals", (file) => {
    const source = readFileSync(`supabase/functions/_shared/librarySearch/${file}`, "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const [, from] of code.matchAll(/from "([^"]+)"/g)) expect(from).toMatch(/^\.\/[a-z]+\.ts$/);
    expect(code).not.toMatch(/\b(Deno|window|document|process|localStorage|fetch|import\.meta)\b/);
  });
});
