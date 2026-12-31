import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isSearchableTerm,
  LIBRARY_SEARCH_LIMITS as L,
  parseLocalLimit,
  parseSearchEdit,
  termKey,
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
    expect(key("DNAse", "acronym")).not.toBe(key("DNASE", "acronym"));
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
    for (const [one, other] of [["AIDS", "aids"], ["MetS", "mets"], ["SSRIs", "ssris"], ["SSRIs", "SSRIS"], ["GLP-1s", "GLP-1S"], ["3×As", "3×as"]]) expect(key(one)).not.toBe(key(other));
    expect(key("AIDS patients")).toBe(key("aids patients"));
    // An s that stands apart from its number is a unit or a word, not a plural.
    for (const match of ["words", "acronym"] as const) {
      expect(key("10 X 30s", match)).not.toBe(key("10 X 30 s", match));
      expect(key("SGLT2is", match)).not.toBe(key("SGLT2 is", match));
      expect(key("SGLT2is", match)).not.toBe(key("SGLT2-is", match));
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
  });
});


describe("numbers and comparisons in a term", () => {
  const key = (text: string, match: "words" | "acronym" = "words") => termKey({ text, match, relation: "literal" });

  it.each([
    [["2.5 mg", "2-5 mg", "2:5 mg", "2/5 mg", "2,5 mg", "2, 5 mg", "2 5 mg", "25 mg", "5 mg"]],
    [["HbA1c > 7%", "HbA1c < 7%", "HbA1c \u2265 7%", "HbA1c \u2264 7%", "HbA1c = 7%", "HbA1c 7%", "HbA1c > 7", "HbA1c > 7.5%"]],
    [["\u22655 mg", "\u22645 mg", ">5 mg", "<5 mg", "= 5 mg", "~5 mg", "+5 mg", "-5 mg", ".5 mg", "5 mg"]],
    // Nobody can tell whether 1,500 is a decimal or a thousand and a half, so the spellings stay apart.
    [["1,500 kcal", "1.500 kcal", "1 500 kcal", "1500 kcal", "500 kcal", "1, 500 kcal"]],
    [["5 \u00b1 2 kg", "5 - 2 kg", "5 + 2 kg", "5 \u00d7 2 kg", "5.2 kg"]],
    [["10\u2076 cells", "10\u207b\u2076 cells", "10-6 cells", "106 cells", "\u00d710\u2076 cells"]],
    [["change of -5 kg", "change of 5 kg", "change of -.5 kg", "change of .5 kg", "change of ,5 kg", "change of, 5 kg", "change of +-5 kg", "change of +5 kg"]],
    [["change (-5 kg)", "change (5 kg)"]],
    [["4 x 5 mg", "4 x -5 mg"]],
    [["T-score \u2264 -2.5", "T-score \u2264 2.5", "T-score \u2265 -2.5"]],
    [["$500 cost", "\u20ac500 cost", "500 cost"]],
    [["30% protein", "30 protein", "30, protein"]],
    // As many other signs may stand behind the one that counts as the term has there, and none before a compared number.
    [["K+ 5 mM", "K+ ... 5 mM"]],
    [["HbA1c > 7%", "HbA1c >, 7%"]],
    [["CD4+ T cells", "CD4 T cells"]],
    [["K+, 5 mM", "K+, -5 mM", "K, 5 mM"]],
    // A lone x before a number is no word, so what follows in brackets is a power.
    [["5x10(6) cells", "5x10 - 6 cells", "5x10 6 cells"]],
    [["5X10(6) cells", "5X10 - 6 cells", "5X10 6 cells"]],
    [["GLP-1(7-36) amide", "GLP-1(7.36) amide", "GLP-1.7-36 amide", "GLP-1 (-7-36) amide"]],
    [["IL-6 -174G/C", "IL-6 174G/C", "IL-6-174G/C"]],
    // A bracket right behind a word holds no minus, one behind a blank does.
    [["10 mg kg(-1)", "10 mg kg (-1)", "10 mg kg-1"]],
    // Behind a Hebrew prefix, of one letter or two, a number is no name either.
    [["\u05d5\u05dc-5 - 10 \u05d9\u05de\u05d9\u05dd", "\u05d5\u05dc-5 10 \u05d9\u05de\u05d9\u05dd", "\u05d5\u05dc-5.10 \u05d9\u05de\u05d9\u05dd"]],
    // A comparison counts beside a word as well, and as an acronym.
    [["BMI > median", "BMI < median", "BMI median"]],
    // The last one accepts as many other signs before its arrow as it has itself.
    [["leptin \u2191", "leptin \u2193", "leptin", "leptin (%) \u2191"]],
    // Behind a name that holds a number, a minus or a plus says something of it. Such a hyphen in front of a word does not.
    [["HER2-", "HER2+", "HER2", "HER2-negative", "HER2+/-"]],
    [["HER2- breast cancer", "HER2+ breast cancer", "HER2 breast cancer"]],
    [["CD45RA- T cells", "CD45RA+ T cells", "CD45RA T cells", "CD45RA+/- T cells"]],
    [["CD4^- T cells", "CD4^+ T cells", "CD4 T cells"]],
    [["CD11b^+Gr-1^+ MDSC", "CD11b^-Gr-1^+ MDSC"]],
    [["CD4+CD25-", "CD4+CD25+", "CD4-CD25-", "CD4+CD25", "CD4 CD25"]],
    [["p53-/- mice", "p53+/+ mice", "p53+/- mice", "p53 mice", "p53- mice"]],
    [["CTLA-4(+49) A/G", "CTLA-4(-49) A/G", "CTLA-4(49) A/G"]],
    [["UGT1A1 *28", "UGT1A1 28"]],
    [["*04 allele", "04 allele"]],
    [["HLA-B*27", "HLA-B,27"]],
    [["HLA-B*27", "HLA-B * 27"]],
    [["-$500 saved", "$500 saved"]],
    [["Lep-/- mice", "Lep+/+ mice", "Lep mice"]],
    // An arrow made of a hyphen is no comparison, and != is not =.
    [["leptin -> insulin", "leptin > insulin", "leptin - insulin", "leptin insulin"]],
    [["dose != 5 mg", "dose = 5 mg", "dose 5 mg"]],
    [["BMI 30-<35", "BMI 30-35", "BMI 30 <35", "BMI 30->35"]],
    [["CYP2C19*2", "CYP2C19-2", "CYP2C19.2"]],
    [["log10^(5) CFU", "log10 (5) CFU", "log10,(5) CFU"]],
    // A minus that ends a term is not dropped, whatever it stands behind.
    [["BMI 30-", "BMI 30+", "BMI 30"]],
    [["2\u2033,6\u2033-diol", "2,6-diol", "2\u2033-6\u2033-diol"]],
    [["rest %,30 min", "rest,30 min", "rest %,-30 min"]],
    // Older abstracts put a power in brackets, right behind the 10. A name that ends in 10 has none, unless a blank stands before it.
    [["10(6) cells", "10 (6) cells", "10(-6) cells", "10(6.5) cells", "106 cells", "10 cells"]],
    [["IL-10", "IL 10", "IL-10(6)"]],
    [["36+6 weeks", "36-6 weeks", "36 6 weeks", "36(6) weeks", "366 weeks"]],
    // Behind a comma and a blank a bracket counts.
    [["OR 2, (5-9)", "OR 2,5-9", "OR 2, 5-9"]],
    // What may follow BA.4 is not what may follow BA, 4.
    [["BA.4", "BA,4"]],
    [["5xFAD mice", "5FAD mice"]],
    [["IL-10(-1082)", "IL-10(1082)", "IL-10"]],
    [["CD45RA + T cells", "CD45RA - T cells", "CD45RA T cells"]],
    [["CD3- CD56+ NK cells", "CD3+ CD56+ NK cells", "CD3 CD56+ NK cells"]],
    [["SpO2 <90%", "SpO2 >90%", "SpO2 90%"]],
    [["cost of -$500", "cost of $500", "cost of -500"]],
    // Behind a caret a sign belongs to the name, but not in front of a number, a bracket or, if it is a minus, a word.
    [["HER2^-(n = 12)", "HER2(n = 12)"]],
    [["CD4-28", "CD4^-28"]],
    [["CD3^-depleted cells", "CD3-depleted cells"]],
    [["Cl^- channels", "Cl-channels"]],
    // Only right behind a word does a dash before an amount just join the two.
    [["phase 2-$500 cost", "phase 2 $500 cost"]],
    [["Fig (A)-$500", "Fig (A) $500"]],
    // More than three other signs in a row are found only by a term that has them.
    [["food ;;; intake", "food; intake"]],
    [["Ca2+ --- dependent", "Ca2+ dependent"]],
    [["Ca2+ - dependent", "Ca2+ dependent"]],
    [["(A) ;;-6 kg", "(A) -6 kg"]],
    // The second of these also finds "HER2-; 14 patients".
    [["HER2- 14 patients", "HER2(-) 14 patients"]],
    [["rac (\u00b1)-3,4-MDMA", "rac \u00b1 -3,4-MDMA"]],
    [["10. (5 mg)", "10.5 mg"]],
    [["T-score < (- 2.5)", "T-score < (; 2.5)"]],
    [["SpO(2<90%)", "SpO-2<90%"]],
    // What ends a name or goes on is no power and no sum.
    [["IL-10(6) levels", "IL-10^6 levels"]],
    [["110(6) cells", "110^6 cells"]],
    [["10(6)5 mg", "10^(6)5 mg"]],
    [["36(+6)5 days", "36+65 days"]],
    [["C57BL/6", "C57BL-6"]],
    [["B.1.1.7", "B,1.1.7"]],
    // Rarer signs are not dropped either: marks that look like a comparison, infinity, the sexes, a division, currencies, a delta.
    [["HbA1c \u02c37%", "HbA1c \u02c27%", "HbA1c 7%"]],
    [["AUC(0-\u221e)", "AUC(0-t)", "AUC(0)"]],
    [["\u2640 mice", "\u2642 mice", "mice"]],
    [["2\u00f75 mg", "2-5 mg", "2 5 mg"]],
    // 17-30 is also found where a text has 17--30, as abstracts of the 1970s do. The term with two hyphens finds nothing else.
    [["17-30 days", "17--30 days", "17 30 days", "30 days"]],
    // Two dashes behind a word may be a dash and a minus. So "drug--5 mg" is also found in "drug-\u22125 mg", and the others are not.
    [["drug--5 mg", "drug-5 mg", "drug -5 mg"]],
    [["CI \u22128.3 kg-\u22122.1 kg", "CI \u22128.3 kg-2.1 kg"]],
    [["tax of 5\u00a2", "tax of $5", "tax of 5"]],
    [["\u2206BMI", "BMI"]],
    [["TNF\u22d8IL-6", "TNF\u22d9IL-6", "TNF<IL-6", "TNF IL-6"]],
    // A sign at the end of a name counts without a number in it too.
    [["ER+", "ER-", "ER", "ER+/-"]],
    [["HIV+", "HIV-", "HIV", "HIV-1"]],
    [["5-HT+", "5-HT-", "5-HT"]],
    [["ER(+)", "ER(-)", "ER"]],
    [["Rh(D)+", "Rh(D)-", "Rh(D)"]],
    [["ER+ breast cancer", "ER- breast cancer", "ER breast cancer", "ER-positive breast cancer"]],
    [["ER (+) breast cancer", "ER (\u2212) breast cancer", "ER breast cancer"]],
    [["HR+/HER2- tumours", "HR-/HER2- tumours", "HR/HER2- tumours"]],
    [["ER+PR- tumours", "ER+PR+ tumours", "ER/PR- tumours"]],
    [["HBeAg- and HBeAg+ patients", "HBeAg and HBeAg+ patients", "HBeAg+ and HBeAg- patients"]],
    [["HBsAg-/anti-HBc+ donors", "HBsAg+/anti-HBc+ donors", "HBsAg/anti-HBc+ donors"]],
    [["HBsAg-/HBeAg- donors", "HBsAg+/HBeAg- donors", "HBsAg/HBeAg- donors"]],
    [["A+T-(N)-", "A+T+(N)-", "A-T-(N)-", "A+T-(N)+", "A+T(N)-"]],
    // Before a number too, where the bracket or a comma shows that the hyphen does not join the two.
    [["ER(+) 5-year survival", "ER(-) 5-year survival", "ER 5-year survival"]],
    [["ER+, 5 years", "ER-, 5 years", "ER, 5 years"]],
  ])("tells apart %j", (terms) => {
    for (const match of ["words", "acronym"] as const) expect(new Set(terms.map((text) => key(text, match))).size).toBe(terms.length);
  });

  it.each([
    // The usual dashes, with blanks or without. The test of the SQL function goes through all of them.
    [["2-5 mg", "2 - 5 mg", "2 \u2013 5 mg", ...Array.from("\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u207b\u208b\ufe58\ufe63\uff0d\u05be", (dash) => `2${dash}5 mg`)]],
    [["2.5 mg", "2\u00b75 mg", "2\u22c55 mg", "2\u22195 mg", "2\uff0e5 mg", "2.5-mg", "2.5mg"]],
    [["\u22655 mg", "\u2265 5 mg", ">=5 mg", ">= 5 mg", "> or = 5 mg", "> OR = 5 mg", ">/=5 mg", "> / = 5 mg", "\u2a7e5 mg", "\u22675 mg"]],
    [["\u22645 mg", "\u2264 5 mg", "<=5 mg", "<= 5 mg", "< or = 5 mg", "</=5 mg", "< / = 5 mg", "\u2a7d5 mg", "\u22665 mg"]],
    [["HbA1c > 7%", "HbA1c >7%", "hba1c>7 %", "HbA1c\uff1e7\uff05"]],
    [["1:2 ratio", "1 : 2 ratio", "1\u22362 ratio"]],
    [["1/2 dose", "1 / 2 dose", "1\u22152 dose", "1\u20442 dose"]],
    [["1 500 kcal", "1\u00a0500 kcal", "1\u202f500 kcal", "1  500 kcal"]],
    [["10\u2076 cells", "10^6 cells", "10(6) cells", "10[6] cells"]],
    [["10\u207b\u2076 M", "10^-6 M", "10(-6) M", "10^(-6) M"]],
    [["10\u2075\u201310\u2076 CFU", "10(5)-10(6) CFU", "10^(5)-10^(6) CFU"]],
    [["10^4.5 TCID50", "10(4.5) TCID50"]],
    [["36+6 weeks", "36\u207a\u2076 weeks", "36(+6) weeks", "36 (+6) weeks", "36 +6 weeks", "36 + 6 weeks"]],
    [["Salmonella 4,[5],12:i:-", "Salmonella 4,5,12:i:-"]],
    [["5.2 \u00b1 1.3", "5.2 (\u00b11.3)", "5.2 (+/-1.3)"]],
    [["5xFAD mice", "5\u00d7FAD mice", "5XFAD mice"]],
    [["1,4xylanase", "1,4-xylanase"]],
    [["IL-10", "IL10", "IL\u201310"]],
    [["IL-10 (-1082)", "IL-10 (\u22121082)", "IL-10 [-1082]"]],
    [["SpO2 <90%", "SpO(2) <90%", "SpO\u2082 < 90%"]],
    [["I2=75%", "I2 = 75%", "I\u00b2 = 75%"]],
    [["log10\u2075 CFU", "log10^5 CFU"]],
    [["1'500 kcal", "1\u2019500 kcal"]],
    [["25 (10-50) years", "25 [10-50] years"]],
    [["CD4+ T cells", "CD4+T cells", "CD4+, T cells"]],
    // Between two words, and right behind one, these signs only separate.
    [["fat + sugar", "fat & sugar"]],
    [["K+-2Cl", "K+/2Cl", "K+ 2Cl"]],
    [["loss 5 kg", "loss - 5 kg", "loss-5 kg", "loss -- 5 kg"]],
    [["loss --5 kg", "loss--5 kg", "loss\u2013\u22125 kg", "loss \u2014-5 kg"]],
    [["-5 kg change", "--5 kg change"]],
    [["food-intake", "food--intake"]],
    [["GLP-1", "GLP\u200b-1", "GLP-\u200b1"]],
    [["Fig.5 legend", "Fig. 5 legend", "Fig, 5 legend"]],
    [["group (a).5 mg", "group (a), 5 mg"]],
    // Right behind a closing bracket a hyphen is no minus.
    [["[3H]-5-HT", "[3H]5-HT", "(3H)-5-HT"]],
    // Behind the number of a name, a blank or a bracket separates as it does behind a word.
    [["GLP-1(7-36) amide", "GLP-1-(7-36)-amide", "GLP-1[7\u201336]amide"]],
    [["GLP-1 7-36", "GLP-1 (7-36)"]],
    [["IL-6 -174G/C", "IL-6 (-174G/C)", "IL-6 (\u2212174 G/C)"]],
    [["PM2.5 10 \u00b5g", "PM2.5 (10 \u00b5g)"]],
    // A Hebrew prefix stands with a hyphen before every number, so that number is no name.
    [["\u05dc-5 - 10 \u05d9\u05de\u05d9\u05dd", "\u05dc-5-10 \u05d9\u05de\u05d9\u05dd"]],
    // Between two numbers, a bracket behind another sign says nothing.
    [["2-deoxy-2-[18F]fluoro-D-glucose", "2-deoxy-2-[(18)F]fluoro-D-glucose"]],
    [["[3-3H]glucose", "[3-(3)H]glucose"]],
    [["omega-3\u2122 1000 mg", "omega-3\u00ae 1000 mg"]],
    // The sign belongs to what stands before it.
    [["K+, 5 mM", "K+ 5 mM", "K+ (5 mM)"]],
    [["5 \u00b1 2 kg", "5\u00b12 kg", "5 +/- 2 kg"]],
    [["Mc4r+/- mice", "Mc4r\u00b1 mice", "Mc4r\u207a/\u207b mice", "Mc4r-/+ mice"]],
    [["Mc4r+/- mice", "Mc4r\u2213 mice"]],
    [["5 \u00b1 2 kg", "5 \u2213 2 kg", "5 -/+ 2 kg"]],
    [["US $500 cost", "US-$500 cost", "US\u2014$500 cost"]],
    // Of two dashes the second may be the minus of the amount.
    [["loss--$500 a year", "loss\u2013\u2212$500 a year", "loss -$500 a year"], ["loss-$500 a year", "loss $500 a year"]],
    [["(\u00b1)-3,4-MDMA", "(+/-)-3,4-MDMA"]],
    // The 4 ends a name, so this is no sum.
    [["CTLA-4(+49) A/G", "CTLA-4 (+49) A/G", "CTLA-4 +49 A/G"]],
    [["10 mg kg-1", "10 mg kg\u207b\u00b9", "10 mg kg1"]],
    // Signs that look alike: the ordinal sign and a ring for the degree sign, two other asterisks.
    [["37 \u00b0C", "37 \u00baC", "37 \u02daC"]],
    [["CYP2C19*2", "CYP2C19\u22172", "CYP2C19\u204e2"]],
    [["T-score \u2264 -2.5", "T-score <= \u22122.5", "T-score \u2264 - 2.5"]],
    [["HER2-", "HER2\u2212", "HER2\u207b", "HER2(-)", "HER2 (\u2212)", "HER2-,"]],
    [["BMI 30-", "(BMI 30-)", "\"BMI 30-\"", "\u201cBMI 30\u2212\u201d"]],
    [["CD45RA- T cells", "CD45RA(-) T cells", "CD45RA\u207b T cells", "CD45RA^- T cells"]],
    [["CD45RA+ T cells", "CD45RA + T cells", "CD45RA(+) T cells", "CD45RA\u207a T cells", "CD45RA^(+) T cells"]],
    [["p53-/- mice", "p53\u2212/\u2212 mice", "p53(-/-) mice", "p53 -/- mice"]],
    [["leptin -> insulin", "leptin --> insulin", "leptin \u2192 insulin", "leptin \u2013> insulin"]],
    [["BMI 30-<35", "BMI 30 \u2013 < 35"]],
    [["CYP2C19*2", "CYP2C19(*)2", "CYP2C19[*]2"]],
    [["2\u2033,6\u2033-diol", "2'',6''-diol", "2\",6\"-diol", "2\u2032\u2032,6\u2032\u2032-diol"]],
    // A comma behind one of these signs separates. It is no decimal sign.
    [["rest %,30 min", "rest %, 30 min"]],
    [["CD45RA-,30 min", "CD45RA-, 30 min"]],
    [["CD45RA+,30 min", "CD45RA+, 30 min"]],
    [["Lep-/-,30 min", "Lep-/-, 30 min"]],
    [["Lep+/+,30 min", "Lep+/+, 30 min"]],
    [["K+,30 min", "K+, 30 min"]],
    [["pre-,30 min", "pre-, 30 min"]],
    [["\"rest\",30 min", "\"rest\", 30 min"]],
    // The hyphen waits for its word.
    [["5- and 10-year survival", "5 and 10-year survival"]],
    // Between two words a star only separates.
    [["gene*diet interaction", "gene, diet interaction"]],
    [["CD8^+ CD28^- T cells", "CD8+ CD28- T cells"]],
    [["HER2^- 14 patients", "HER2- 14 patients"]],
    [["aged 65+", "aged 65^+"]],
    [["from US-$80 to US-$90", "from US $80 to US $90"]],
    // A bracket in front of other signs is not counted among them.
    [["(low fat)., exercise", "(low fat), exercise"]],
    [["p < (0.05)", "p < 0.05"]],
    [["T-score < - 2.5", "T-score < (-2.5)", "T-score < -2.5"]],
    [["T-score \u2264\u200b2.5", "T-score \u2264 2.5"]],
    [["T-score \u2264\u200b-2.5", "T-score \u2264 -2.5"]],
    [["5x10(6) cells", "5x10^6 cells", "5x10\u2076 cells"]],
    [["\u05d1-10(6) \u05ea\u05d0\u05d9\u05dd", "\u05d1-10\u2076 \u05ea\u05d0\u05d9\u05dd"]],
    [["log10^(-5)", "log10^-5"]],
    [["HbA1c > 7%", "HbA1c \u02c3 7%", "HbA1c \u3009 7%", "HbA1c \u232a 7%"]],
    [["\u0394BMI", "\u2206BMI", "\u25b3BMI"]],
    [["677C\u2192T", "677C\u27f6T", "677C\u2794T"]],
    [["2-5 mg", "2\u02d75 mg"]],
    [["17--30 days", "17 -- 30 days", "17\u2013\u201330 days"]],
    // Behind a name, two hyphens are a dash.
    [["CD4-CD8 ratio", "CD4--CD8 ratio"]],
    [["CD4 CD8 ratio", "CD4 -- CD8 ratio"]],
    [["HER2-positive", "HER2--positive"]],
    // The wide and the small forms that come with East Asian text.
    [["$500 cost", "\uff04500 cost", "\ufe69500 cost"]],
    [["\u00a3500 cost", "\uffe1500 cost"]],
    [["dose = 5 mg", "dose \uff1d 5 mg", "dose \ufe66 5 mg", "dose \u207c 5 mg", "dose \u208c 5 mg"]],
    [["dose != 5 mg", "dose !\uff1d 5 mg", "dose \u2260 5 mg"]],
    [["~5 mg", "\u02dc5 mg"]],
    [["CD4+ T cells", "CD4\u02d6 T cells", "CD4\u208a T cells"]],
    [["37 \u00b0C", "37 \u2218C", "37 \u25e6C"]],
    [["10^4.5 TCID50", "10^ 4.5 TCID50"]],
    [["dose; 5 mg", "dose \u27e85 mg\u27e9"]],
    [["ER-", "er-", "ER\u2212", "ER\u2011", "ER\u207b", "ER(-)", "ER (\u2212)", "ER^-", "\"ER-\""]],
    [["ER+", "er+", "ER\u207a", "ER(+)", "ER [+]", "ER +", "ER^+", "(ER +)"]],
    [["ER- breast cancer", "ER\u2212 breast cancer", "ER(-) breast cancer", "ER^- breast cancer"]],
    [["ER+PR+ tumours", "ER+ PR+ tumours", "ER(+)/PR(+) tumours"]],
  ])("reads as one term %j", (terms) => {
    expect(new Set(terms.map((text) => key(text))).size).toBe(1);
  });

  it("takes no hyphen that joins, and no plus between two words or in a compound, for the sign of a name", () => {
    const signs = (text: string) => key(text).match(/[\u2295\u229d]/gu)?.join("") ?? "";
    for (const text of [
      "ER-positive", "T-cell", "D(-)-lactate", "D(-)-3-hydroxybutyrate", "(-)-epicatechin", "poly-(ADP-ribose) polymerase", "omega- 3", "US-$500", "ER--a receptor", "ER - a receptor",
      // Each of these hyphens waits for its word, in a list as well.
      "short- and long-term", "SHORT- AND LONG-TERM", "pre- and postoperative care", "short-, mid- and long-term", "low- to high-risk", "low- or high-dose", "short- vs. long-term", "short- vs long-term", "short- versus long-term",
      "short- as well as long-term", "short- rather than long-term", "neither pre- nor postoperative", "T-/B-cell", "HIV- and/or HCV-infected", "HIV- & HCV-infected",
      "(ER)- and progesterone receptor (PR)-positive", "HIV- and hepatitis C virus-infected", "HIV- and HTLV-1-infected", "GIP- and GLP-1-based therapies", "(R)- and (S)-ketamine",
      "pre- but not postoperative", "peri-/postmenopausal", "T- and B lymphocytes", "ER- positive tumours",
      "\u05d0\u05d9- \u05e1\u05e4\u05d9\u05e7\u05d4",
      "TDF+FTC", "TDF+FTC+EFV", "fat + sugar", "IFN-\u03b3+IL-4", "K+-ATPase", "K(+)-dependent", "Na+/K+-ATPase", "Na+K+-ATPase", "Na+,K+-ATPase", "Na(+)/K(+)-ATPase", "(Na+ + K+)-ATPase", "Na+/Ca2+-exchanger", "Ca++-ATPase", "K+, 5 mM",
    ]) expect([text, signs(text)]).toEqual([text, ""]);
    for (const [text, expected] of [
      ["HIV- and healthy controls", "\u229d"], ["ER- versus normal tissue", "\u229d"], ["Cl^- and water", "\u229d"], ["Cl^- and K^+ channels", "\u229d\u2295"], ["ER- and PR- tumours", "\u229d\u229d"], ["ER-, PR- and HER2+ tumours", "\u229d\u229d"], ["ER- and PR + HER2", "\u229d"], ["ER- versus ER+", "\u229d\u2295"], ["ER-/PR+", "\u229d\u2295"], ["ER- and PD-L1+ tumours", "\u229d"], ["Lin-/c-Kit+ cells", "\u229d\u2295"], ["HBsAg-/anti-HBc+", "\u229d\u2295"], ["HBeAg- and HBeAg+", "\u229d\u2295"], ["HBsAg-/HBeAg- donors", "\u229d\u229d"], ["A+T-(N)-", "\u2295\u229d\u229d"], ["ER(-) 5-year survival", "\u229d"], ["ER- (5%)", "\u229d"], ["ER-,5 years", "\u229d"], ["ER- \u0663 cells", "\u229d"],
      ["ER+PR+HER2-", "\u2295\u2295"], ["ER+/PR+", "\u2295\u2295"], ["IFN-\u03b3+TNF-\u03b1+ T cells", "\u2295\u2295"], ["HLA-DR-", "\u229d"], ["ER+++", "\u2295"], ["K+ channel", "\u2295"], ["ER +, PR + tumours", "\u2295"],
    ]) expect([text, signs(text)]).toEqual([text, expected]);
  });

  it("reads an X behind a digit as the multiplication sign, and elsewhere as a letter whose case counts in an acronym", () => {
    expect(key("P2X receptor", "acronym")).toBe(key("P2x receptor", "acronym"));
    expect(key("LXR X", "acronym")).not.toBe(key("LXR x", "acronym"));
    // The same letters as ordinary words and as an acronym are two terms.
    expect(key("a-7")).not.toBe(key("aA-7", "acronym"));
  });

  it("keeps names that hold digits, a hyphen or a point as they are", () => {
    for (const spellings of [["GLP-1", "GLP 1", "GLP1", "GLP\u22121"], ["PM2.5", "PM\u2082.\u2085", "PM 2.5"], ["A\u03b21-42", "A\u03b21\u201342"], ["5-HT2C", "5HT2C"], ["vitamin B12", "vitamin B-12"]]) {
      expect(new Set(spellings.map((text) => key(text))).size).toBe(1);
      expect(spellings.every((text) => isSearchableTerm(text, "words"))).toBe(true);
    }
    // The angle brackets around a whole term are no comparison.
    expect(key("<GLP-1>")).toBe(key("GLP-1"));
  });

  it("refuses the notations that it could only misread, and no other number", () => {
    // Unicode writes 1\u00bd as 11/2, and the sign of an exponent would be a hyphen. A minus beside a blank could be a dash.
    for (const text of ["\u00bd dose", "1\u00bd dose", "\u2153 of patients", "p < 5e-8", "5E\u22128 threshold", "- 80 \u00b0C", "- $500 saved", "\u2212\u00a05 kg", " (\u2013 .5 kg)", "HER2 -", "(HER2 -)", "\"HER2 -\"", "ER -", "(HIV \u2212)", "5-HT -", "Lep -", "IL-6 (T cells -)", "ER ( - ) tumours", "ER- 5-year survival", "HIV\u2212 1", "Rh(D)- 5", "Cl^- 5 mM", "HIV+ve", "HIV -ve women", "ER (+ve)", "ER\u2212ve", "\u201c- 80 \u00b0C\u201d", "BMI 30 \u2013", "5\u202610 mg", "5 ... 10 mg", "zinc\u2026 5", "p = 0..05", "\u221210\u2026\u22125 \u00b0C", "5\u2026<10 mg", "5 ... \u00b110 mg", "from $5... ($10)"]) expect([text, isSearchableTerm(text, "words")]).toEqual([text, false]);
    for (const text of ["5 mg", "2.5 mg", "1/2 dose", "HbA1c > 7%", "1,500 kcal", "2.5e+6 cells", "p < 5 \u00d7 10\u207b\u2078", "CYP2E1", "25(OH)D", "4 \u00d7 4 min", "COVID-19", "-80 \u00b0C", "-$500 saved", "10(6) cells", "36(+6) weeks", "< - 5 kg", "GLP - 1", "HER2-", "HER2 (-)", "\"HER2-\"", "5-HT/NA-", "HER2\ufeff-", "ER-", "ER (-)", "ER +", "ER ( + )", "ER - a receptor", "ER(-) 5-year survival", "omega- 3", "5 mg- 10 mg", "HIV-vector", "GLP-1\u2026", "zinc \u2026 iron", "GLP-1\u2026 at -5 \u00b0C"]) expect([text, isSearchableTerm(text, "words")]).toEqual([text, true]);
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
    expect(codes(parseLocalLimit({ kind: "selection", paper_ids: [UUID_A, UUID_A.toUpperCase()], complete: true }))).toEqual(["limit.paper_ids duplicate_value"]);
    // Whether a list is whole has to be said, not guessed.
    for (const complete of [undefined, null, 1, "true"]) expect(codes(parseLocalLimit({ kind: "selection", paper_ids: [UUID_A], complete }))).toEqual(["limit.complete invalid_value"]);
    expect(codes(parseLocalLimit({ kind: "years", from: 2020, to: null }))).toEqual(["limit.kind invalid_value"]);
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
